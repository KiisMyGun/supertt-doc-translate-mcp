import { readFile, writeFile, stat, mkdir } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

export const DEFAULT_BASE_URL = "https://fanyi.supertt.icu";
export const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB

export const ALLOWED_EXTENSIONS = [
  ".docx",
  ".doc",
  ".xlsx",
  ".xls",
  ".pptx",
  ".ppt",
  ".pdf",
  ".txt",
  ".md",
  ".html",
  ".htm",
  ".xml",
];

export const SUPPORTED_LANGUAGES = [
  { code: "zh-CN", name: "简体中文 (Simplified Chinese)" },
  { code: "zh", name: "中文 (Chinese)" },
  { code: "en", name: "英语 (English)" },
  { code: "ja", name: "日语 (Japanese)" },
  { code: "ko", name: "韩语 (Korean)" },
  { code: "fr", name: "法语 (French)" },
  { code: "de", name: "德语 (German)" },
  { code: "es", name: "西班牙语 (Spanish)" },
  { code: "it", name: "意大利语 (Italian)" },
  { code: "pt", name: "葡萄牙语 (Portuguese)" },
  { code: "ru", name: "俄语 (Russian)" },
  { code: "th", name: "泰语 (Thai)" },
  { code: "nl", name: "荷兰语 (Dutch)" },
  { code: "pl", name: "波兰语 (Polish)" },
  { code: "tr", name: "土耳其语 (Turkish)" },
  { code: "id", name: "印尼语 (Indonesian)" },
  { code: "el", name: "希腊语 (Greek)" },
];

const LANGUAGE_CODE_SET = new Set(SUPPORTED_LANGUAGES.map((l) => l.code.toLowerCase()));
const EXTENSION_SET = new Set(ALLOWED_EXTENSIONS);

const TERMINAL_STATUSES = new Set(["succeeded", "failed", "cancelled", "refunded"]);

export class FanyiApiError extends Error {
  constructor(message, { status = 0, code = null, details = null } = {}) {
    super(message);
    this.name = "FanyiApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getConfig() {
  const baseUrl = (process.env.FANYI_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const token = (process.env.FANYI_TOKEN || "").trim();
  return { baseUrl, token };
}

function formatYuan(cents) {
  return `¥${(Number(cents || 0) / 100).toFixed(2)}`;
}

function requireToken(token, actionName) {
  if (!token) {
    throw new FanyiApiError(
      `「${actionName}」需要登录令牌 FANYI_TOKEN。\n` +
        `1. 请打开 https://fanyi.supertt.icu/ 使用邮箱登录（网页版/MCP 邮箱账号新人送 ¥2 礼金，每天送 1 次免费翻译，单篇约 4,800 字内免费）。\n` +
        `2. 登录后从浏览器存储复制会话 JWT，配置环境变量 FANYI_TOKEN 后重试。\n` +
        `提示：无需登录也可以先调用 get_pricing_and_formats 或 quote_document 查看单价、字数和报价。`,
      { status: 401, code: "missing-token" }
    );
  }
}

async function parseErrorResponse(res) {
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  const detail = json?.detail || json?.title || text || `HTTP ${res.status}`;
  return {
    message: detail,
    code: json?.code || null,
    details: json,
  };
}

async function validateLocalFile(filePath) {
  if (!filePath || typeof filePath !== "string") {
    throw new FanyiApiError("缺少有效的 file_path 参数。", { status: 400, code: "invalid-path" });
  }
  const resolved = path.resolve(filePath);
  let info;
  try {
    info = await stat(resolved);
  } catch {
    throw new FanyiApiError(`找不到本地文件：${resolved}`, { status: 404, code: "file-not-found" });
  }
  if (!info.isFile()) {
    throw new FanyiApiError(`路径不是普通文件：${resolved}`, { status: 400, code: "not-a-file" });
  }
  if (info.size === 0) {
    throw new FanyiApiError(`文件为空：${resolved}`, { status: 400, code: "file-empty" });
  }
  if (info.size > MAX_FILE_BYTES) {
    throw new FanyiApiError(
      `文件大小 ${(info.size / 1024 / 1024).toFixed(2)} MB，超过单份 50 MB 上限。`,
      { status: 413, code: "file-too-large" }
    );
  }
  const ext = path.extname(resolved).toLowerCase();
  if (!EXTENSION_SET.has(ext)) {
    throw new FanyiApiError(
      `暂不支持的文件格式「${ext || "(无扩展名)"}」。支持 12 种格式：${ALLOWED_EXTENSIONS.join("、")}`,
      { status: 400, code: "unsupported-format" }
    );
  }
  return { resolved, ext, fileName: path.basename(resolved), sizeBytes: info.size };
}

function guessMime(ext) {
  const map = {
    ".pdf": "application/pdf",
    ".doc": "application/msword",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xls": "application/vnd.ms-excel",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".ppt": "application/vnd.ms-powerpoint",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".xml": "application/xml; charset=utf-8",
  };
  return map[ext] || "application/octet-stream";
}

function normalizeLanguage(code) {
  if (!code || typeof code !== "string") {
    throw new FanyiApiError(
      `缺少有效的 target_language。可选：${SUPPORTED_LANGUAGES.map((l) => l.code).join(", ")}`,
      { status: 400, code: "invalid-language" }
    );
  }
  const trimmed = code.trim();
  if (!LANGUAGE_CODE_SET.has(trimmed.toLowerCase())) {
    throw new FanyiApiError(
      `暂不支持目标语言「${trimmed}」。可选：${SUPPORTED_LANGUAGES.map((l) => l.code).join(", ")}`,
      { status: 400, code: "unsupported-language" }
    );
  }
  const canonical = SUPPORTED_LANGUAGES.find((l) => l.code.toLowerCase() === trimmed.toLowerCase());
  return canonical ? canonical.code : trimmed;
}

function buildDefaultOutputPath(inputResolved, targetLanguage) {
  const parsed = path.parse(inputResolved);
  return path.join(parsed.dir, `${parsed.name}.${targetLanguage}${parsed.ext}`);
}

export async function getPricingAndFormats() {
  const { baseUrl } = getConfig();
  const res = await fetch(`${baseUrl}/api/guest/info`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    const err = await parseErrorResponse(res);
    throw new FanyiApiError(`查询价格失败：${err.message}`, { status: res.status, code: err.code, details: err.details });
  }
  const info = await res.json();
  const pricePerThousandYuan = Number(info.pricePerMillionCents || 0) / 100 / 1000;
  return {
    serviceUrl: baseUrl,
    pricing: {
      ...info,
      pricePerThousandChars: `¥${pricePerThousandYuan.toFixed(3)}/千字符`,
      dailyFreeDescription: `每天送 ${info.dailyFreeCredits ?? 1} 次免费翻译（单次上限 ${formatYuan(info.freeCreditMaxCents ?? 100)}，约 4,800 字内免费）`,
      welcomeDescription: `网页版/MCP 邮箱账号新人送 ${formatYuan(info.welcomeBalanceCents ?? 200)} 礼金；鸿蒙应用端新人送 ¥3.00 礼金`,
      billingNote: "无最低消费，无需包月，网页端支持支付宝按量付费。",
    },
    supportedFormats: ALLOWED_EXTENSIONS,
    maxFileSizeMB: 50,
    supportedTargetLanguages: SUPPORTED_LANGUAGES,
    layoutNote: "翻译后标题、段落、表格和项目符号尽量保留原位；纯扫描图片 PDF 或复杂图纸可能需人工微调。",
    privacyNote: "原文件不保存在服务器，提交翻译后即删（游客报价不保存文件）。译文由 AI 生成，正式文档请人工核对。",
  };
}

export async function quoteDocument(filePath) {
  const { baseUrl } = getConfig();
  const { resolved, ext, fileName } = await validateLocalFile(filePath);
  const bytes = await readFile(resolved);

  const form = new FormData();
  form.append("file", new Blob([bytes], { type: guessMime(ext) }), fileName);

  const [quoteRes, infoRes] = await Promise.all([
    fetch(`${baseUrl}/api/guest/quote`, {
      method: "POST",
      body: form,
      headers: { Accept: "application/json" },
    }),
    fetch(`${baseUrl}/api/guest/info`, {
      headers: { Accept: "application/json" },
    }).catch(() => null),
  ]);

  if (!quoteRes.ok) {
    const err = await parseErrorResponse(quoteRes);
    throw new FanyiApiError(`文档报价失败：${err.message}`, { status: quoteRes.status, code: err.code, details: err.details });
  }

  const quote = await quoteRes.json();
  let freeCreditMaxCents = 100;
  let dailyFreeCredits = 1;
  let alipayPayEnabled = true;
  if (infoRes && infoRes.ok) {
    const info = await infoRes.json().catch(() => null);
    if (info) {
      freeCreditMaxCents = Number(info.freeCreditMaxCents ?? freeCreditMaxCents);
      dailyFreeCredits = Number(info.dailyFreeCredits ?? dailyFreeCredits);
      if (typeof info.alipayPayEnabled === "boolean") alipayPayEnabled = info.alipayPayEnabled;
    }
  }

  const amountCents = Number(quote.amountCents ?? 0);
  const eligibleForDailyFree = dailyFreeCredits > 0 && amountCents <= freeCreditMaxCents;

  return {
    fileName: quote.fileName ?? fileName,
    sizeBytes: quote.sizeBytes ?? bytes.length,
    wordCount: Number(quote.wordCount ?? 0),
    amountCents,
    estimatedYuan: formatYuan(amountCents),
    detectedLanguage: quote.detectedLanguage ?? null,
    eligibleForDailyFree,
    freeCreditMaxCents,
    dailyFreeCredits,
    alipayPayEnabled,
    payAsYouGoUrl: `${baseUrl}/`,
    note: eligibleForDailyFree
      ? `该文档在每日免费额度内（上限 ${formatYuan(freeCreditMaxCents)}，约 4,800 字），如今日仍有免费次数可直接免费翻译。`
      : `该文档超出单次免费抵扣上限（${formatYuan(freeCreditMaxCents)}），预计费用 ${formatYuan(amountCents)}，支持支付宝按量付费，无需包月。`,
    privacyNote: "本次游客报价不保存原文件。",
  };
}

export async function getBalance() {
  const { baseUrl, token } = getConfig();
  requireToken(token, "get_balance");

  const res = await fetch(`${baseUrl}/api/balance`, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    const err = await parseErrorResponse(res);
    throw new FanyiApiError(`查询余额失败：${err.message}`, { status: res.status, code: err.code, details: err.details });
  }
  const data = await res.json();
  return {
    ...data,
    balanceYuan: formatYuan(data.balanceCents),
    freeCreditMaxYuan: formatYuan(data.freeCreditMaxCents),
    topUpUrl: `${baseUrl}/`,
  };
}

export async function listTranslationTasks(limit = 20) {
  const { baseUrl, token } = getConfig();
  requireToken(token, "list_translation_tasks");

  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
  const res = await fetch(`${baseUrl}/api/tasks`, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    const err = await parseErrorResponse(res);
    throw new FanyiApiError(`查询翻译任务失败：${err.message}`, { status: res.status, code: err.code, details: err.details });
  }
  const tasks = await res.json();
  const list = Array.isArray(tasks) ? tasks : [];
  return {
    total: list.length,
    returned: Math.min(list.length, safeLimit),
    tasks: list.slice(0, safeLimit),
  };
}

async function confirmOrder({ baseUrl, token, quoteId, useAdCredit }) {
  const res = await fetch(`${baseUrl}/api/orders/confirm`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      quoteId,
      idempotencyKey: crypto.randomUUID(),
      useAdCredit: Boolean(useAdCredit),
    }),
  });
  if (res.ok) {
    return { ok: true, data: await res.json() };
  }
  const err = await parseErrorResponse(res);
  return { ok: false, status: res.status, ...err };
}

export async function translateDocument({
  filePath,
  targetLanguage,
  outputPath,
  preferFreeCredit = true,
  pollIntervalMs = 3000,
  timeoutMs = 300000,
}) {
  const { baseUrl, token } = getConfig();
  requireToken(token, "translate_document");

  const { resolved, ext, fileName } = await validateLocalFile(filePath);
  const lang = normalizeLanguage(targetLanguage);
  const finalOutputPath = outputPath ? path.resolve(outputPath) : buildDefaultOutputPath(resolved, lang);
  const bytes = await readFile(resolved);

  // 1. Upload document
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: guessMime(ext) }), fileName);
  form.append("targetLanguage", lang);

  const uploadRes = await fetch(`${baseUrl}/api/uploads`, {
    method: "POST",
    body: form,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
  });
  if (!uploadRes.ok) {
    const err = await parseErrorResponse(uploadRes);
    throw new FanyiApiError(`上传文档失败：${err.message}`, { status: uploadRes.status, code: err.code, details: err.details });
  }
  const upload = await uploadRes.json();

  // 2. Create quote
  const quoteRes = await fetch(`${baseUrl}/api/quotes`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ fileId: upload.id }),
  });
  if (!quoteRes.ok) {
    const err = await parseErrorResponse(quoteRes);
    throw new FanyiApiError(`获取报价失败：${err.message}`, { status: quoteRes.status, code: err.code, details: err.details });
  }
  const quote = await quoteRes.json();

  // 3. Confirm order (try daily free credit first when eligible & preferred)
  const tryFreeFirst = Boolean(preferFreeCredit && quote.adCreditEligible);
  let confirm = await confirmOrder({ baseUrl, token, quoteId: quote.id, useAdCredit: tryFreeFirst });
  if (
    !confirm.ok &&
    tryFreeFirst &&
    (confirm.code === "no-ad-credit" || confirm.code === "ad-credit-not-eligible")
  ) {
    confirm = await confirmOrder({ baseUrl, token, quoteId: quote.id, useAdCredit: false });
  }

  if (!confirm.ok) {
    if (confirm.code === "insufficient-balance") {
      const amountCents = Number(confirm.details?.amountCents ?? quote.amountCents ?? 0);
      const balanceCents = Number(confirm.details?.balanceCents ?? 0);
      const shortfallCents = Number(confirm.details?.shortfallCents ?? Math.max(0, amountCents - balanceCents));
      throw new FanyiApiError(
        `账户余额不足：本单 ${formatYuan(amountCents)}，当前余额 ${formatYuan(balanceCents)}，还差 ${formatYuan(shortfallCents)}。\n` +
          `请前往 ${baseUrl}/ 使用支付宝按量充值（无需包月，无最低消费）后重试。`,
        {
          status: confirm.status,
          code: "insufficient-balance",
          details: { amountCents, balanceCents, shortfallCents, topUpUrl: `${baseUrl}/` },
        }
      );
    }
    throw new FanyiApiError(`确认下单失败：${confirm.message}`, {
      status: confirm.status,
      code: confirm.code,
      details: confirm.details,
    });
  }

  const order = confirm.data?.order || {};
  const task = confirm.data?.task || {};
  const taskId = task.id || order.taskId;
  if (!taskId) {
    throw new FanyiApiError("下单成功但未返回任务 ID，请调用 list_translation_tasks 查看。", {
      status: 500,
      code: "missing-task-id",
    });
  }

  // 4. Poll task status
  const deadline = Date.now() + timeoutMs;
  let currentTask = task;
  while (Date.now() < deadline) {
    const statusLower = String(currentTask.status || "").toLowerCase();
    if (TERMINAL_STATUSES.has(statusLower)) break;

    await new Promise((r) => setTimeout(r, pollIntervalMs));
    const pollRes = await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(taskId)}`, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
    });
    if (!pollRes.ok) {
      const err = await parseErrorResponse(pollRes);
      throw new FanyiApiError(`查询任务状态失败（taskId=${taskId}）：${err.message}`, {
        status: pollRes.status,
        code: err.code,
      });
    }
    currentTask = await pollRes.json();
  }

  const finalStatus = String(currentTask.status || "");
  if (finalStatus.toLowerCase() !== "succeeded") {
    if (!TERMINAL_STATUSES.has(finalStatus.toLowerCase())) {
      throw new FanyiApiError(
        `翻译任务尚未完成（当前状态：${finalStatus}，taskId=${taskId}）。请稍后调用 list_translation_tasks 查看进度。`,
        { status: 504, code: "poll-timeout", details: { taskId, status: finalStatus } }
      );
    }
    throw new FanyiApiError(
      `翻译任务未成功（状态：${finalStatus}，taskId=${taskId}）：${currentTask.failureReason || "未知原因"}`,
      { status: 502, code: "task-failed", details: { taskId, status: finalStatus, failureReason: currentTask.failureReason } }
    );
  }

  // 5. Fetch download URL & save translated document
  const dlMetaRes = await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(taskId)}/download`, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
  });
  if (!dlMetaRes.ok) {
    const err = await parseErrorResponse(dlMetaRes);
    throw new FanyiApiError(`获取译文下载链接失败（taskId=${taskId}）：${err.message}`, {
      status: dlMetaRes.status,
      code: err.code,
    });
  }
  const dlMeta = await dlMetaRes.json();
  if (!dlMeta.downloadUrl) {
    throw new FanyiApiError(`任务已完成但未返回下载链接（taskId=${taskId}）。`, {
      status: 502,
      code: "missing-download-url",
    });
  }

  const fileRes = await fetch(dlMeta.downloadUrl);
  if (!fileRes.ok) {
    throw new FanyiApiError(`下载译文失败：HTTP ${fileRes.status}`, { status: fileRes.status, code: "download-failed" });
  }
  const buffer = Buffer.from(await fileRes.arrayBuffer());
  await mkdir(path.dirname(finalOutputPath), { recursive: true });
  await writeFile(finalOutputPath, buffer);

  return {
    taskId,
    orderId: order.id ?? null,
    status: finalStatus,
    outputPath: finalOutputPath,
    outputSizeBytes: buffer.length,
    wordCount: Number(quote.wordCount ?? upload.wordCount ?? 0),
    amountCents: Number(quote.amountCents ?? 0),
    amountYuan: formatYuan(quote.amountCents ?? 0),
    paymentMethod: order.paymentMethod ?? null,
    detectedLanguage: upload.detectedLanguage ?? null,
    targetLanguage: lang,
    disclaimer: "原文件不保存在服务器，提交翻译后即删。译文由 AI 生成，标题、段落和表格尽量保留原位，正式文档请人工核对。",
  };
}
