import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFile, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(__dirname, "../bin/cli.mjs");

function createMcpClient() {
  const env = { ...process.env };
  delete env.FANYI_TOKEN;
  env.FANYI_BASE_URL = env.FANYI_BASE_URL || "https://fanyi.supertt.icu";

  const child = spawn(process.execPath, [cliPath], {
    stdio: ["pipe", "pipe", "pipe"],
    env,
  });

  const pending = new Map();
  let nextId = 1;
  let stderr = "";

  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  const rl = readline.createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const msg = JSON.parse(trimmed);
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`RPC error: ${JSON.stringify(msg.error)}`));
      else resolve(msg.result);
    }
  });

  function request(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout waiting for ${method} (stderr: ${stderr})`));
      }, 20000);
      pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  function notify(method, params = {}) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  function close() {
    rl.close();
    child.stdin.end();
    child.kill();
  }

  return { request, notify, close };
}

const sampleFile = path.join(os.tmpdir(), `supertt-mcp-smoke-${Date.now()}.md`);
const client = createMcpClient();

try {
  // 1. Initialize
  const initRes = await client.request("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "smoke-test", version: "1.0.0" },
  });
  assert.equal(initRes.serverInfo?.name, "supertt-doc-translate-mcp");
  client.notify("notifications/initialized");
  console.log("[1/5] initialize OK:", initRes.serverInfo);

  // 2. tools/list
  const listRes = await client.request("tools/list");
  const names = (listRes.tools || []).map((t) => t.name);
  for (const expected of [
    "get_pricing_and_formats",
    "quote_document",
    "translate_document",
    "get_balance",
    "list_translation_tasks",
  ]) {
    assert.ok(names.includes(expected), `Missing tool: ${expected}`);
  }
  assert.equal(names.length, 5);
  console.log("[2/5] tools/list OK:", names.join(", "));

  // 3. Live get_pricing_and_formats
  const infoRes = await client.request("tools/call", {
    name: "get_pricing_and_formats",
    arguments: {},
  });
  assert.ok(!infoRes.isError, `get_pricing_and_formats failed: ${infoRes.content?.[0]?.text}`);
  const info = JSON.parse(infoRes.content[0].text);
  console.log("[3/5] get_pricing_and_formats live response:", JSON.stringify(info.pricing));
  assert.ok(info.pricing.pricePerMillionCents > 0, "Expected pricePerMillionCents > 0");
  assert.ok(info.pricing.dailyFreeCredits >= 1, "Expected dailyFreeCredits >= 1");
  if ("alipayPayEnabled" in info.pricing) {
    assert.equal(info.pricing.alipayPayEnabled, true, "Expected alipayPayEnabled === true");
  } else {
    console.log("  NOTE: alipayPayEnabled field not returned by live /api/guest/info");
  }

  // 4. Live quote_document on a temp Markdown file
  await writeFile(
    sampleFile,
    "# Quarterly Engineering Summary\n\nThis is a smoke test document for SUPERTT Original-Format Document Translation MCP server.\n\n- Preserves titles, paragraphs, tables, and bullets.\n- Supports 12 common formats up to 50 MB.\n",
    "utf8"
  );
  const quoteRes = await client.request("tools/call", {
    name: "quote_document",
    arguments: { file_path: sampleFile },
  });
  assert.ok(!quoteRes.isError, `quote_document failed: ${quoteRes.content?.[0]?.text}`);
  const quote = JSON.parse(quoteRes.content[0].text);
  console.log("[4/5] quote_document live response:", JSON.stringify({
    fileName: quote.fileName,
    wordCount: quote.wordCount,
    amountCents: quote.amountCents,
    estimatedYuan: quote.estimatedYuan,
    eligibleForDailyFree: quote.eligibleForDailyFree,
    detectedLanguage: quote.detectedLanguage,
  }));
  assert.ok(quote.wordCount > 0, "Expected wordCount > 0");
  assert.ok(quote.amountCents >= 0, "Expected amountCents >= 0");

  // 5. get_balance without FANYI_TOKEN returns actionable non-crashing error
  const balRes = await client.request("tools/call", {
    name: "get_balance",
    arguments: {},
  });
  assert.equal(balRes.isError, true, "Expected get_balance without token to set isError=true");
  const balText = balRes.content?.[0]?.text || "";
  assert.ok(balText.includes("FANYI_TOKEN"), "Expected error message to mention FANYI_TOKEN");
  assert.ok(!balText.includes("at "), "Error message should not expose raw stack trace");
  console.log("[5/5] get_balance (no token) OK: clean guidance returned");

  console.log("\nALL_SMOKE_TESTS_PASSED");
} finally {
  client.close();
  await unlink(sampleFile).catch(() => {});
}
