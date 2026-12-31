import readline from "node:readline";
import {
  getPricingAndFormats,
  quoteDocument,
  translateDocument,
  getBalance,
  listTranslationTasks,
  SUPPORTED_LANGUAGES,
  ALLOWED_EXTENSIONS,
} from "./client.mjs";

const SERVER_NAME = "supertt-doc-translate-mcp";
const SERVER_VERSION = "0.1.0";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"];

const TOOLS = [
  {
    name: "get_pricing_and_formats",
    description:
      "Query live pricing, daily free quota (1 free translation/day within ~4,800 chars), Alipay pay-as-you-go status, supported 12 document formats (up to 50 MB), and 16 target languages. No login required.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "quote_document",
    description:
      "Count characters and estimate translation cost for a local document (.docx/.doc/.xlsx/.xls/.pptx/.ppt/.pdf/.txt/.md/.html/.htm/.xml, max 50 MB) without login. The file is NOT saved on the server.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          description: "Absolute or relative path to the local document file.",
        },
      },
      required: ["file_path"],
      additionalProperties: false,
    },
  },
  {
    name: "translate_document",
    description:
      "Translate a local document while keeping titles, paragraphs, tables, and bullets close to their original positions. Uses FANYI_TOKEN from environment, prefers the daily free credit when eligible, polls until finished, and downloads the translated file locally.",
    inputSchema: {
      type: "object",
      properties: {
        file_path: {
          type: "string",
          description: `Path to the source document. Supported: ${ALLOWED_EXTENSIONS.join(", ")} (max 50 MB).`,
        },
        target_language: {
          type: "string",
          description: `Target language code. Supported: ${SUPPORTED_LANGUAGES.map((l) => l.code).join(", ")}.`,
        },
        output_path: {
          type: "string",
          description: "Optional path to save the translated document. Defaults to <dir>/<stem>.<target_language><ext>.",
        },
        prefer_free_credit: {
          type: "boolean",
          default: true,
          description: "Try applying the daily free translation credit first when the document is eligible.",
        },
      },
      required: ["file_path", "target_language"],
      additionalProperties: false,
    },
  },
  {
    name: "get_balance",
    description:
      "Query the current SUPERTT account balance, remaining daily free translation credits, and Alipay top-up link. Requires FANYI_TOKEN.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "list_translation_tasks",
    description:
      "List recent document translation tasks with status and timestamps. Requires FANYI_TOKEN.",
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          default: 20,
          description: "Maximum number of tasks to return (1-100, default 20).",
        },
      },
      additionalProperties: false,
    },
  },
];

function sendMessage(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id, result) {
  sendMessage({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  sendMessage({ jsonrpc: "2.0", id, error: err });
}

function textContent(payload) {
  return {
    content: [
      {
        type: "text",
        text: typeof payload === "string" ? payload : JSON.stringify(payload, null, 2),
      },
    ],
  };
}

async function handleToolCall(name, args = {}) {
  switch (name) {
    case "get_pricing_and_formats":
      return textContent(await getPricingAndFormats());
    case "quote_document":
      return textContent(await quoteDocument(args.file_path));
    case "translate_document":
      return textContent(
        await translateDocument({
          filePath: args.file_path,
          targetLanguage: args.target_language,
          outputPath: args.output_path,
          preferFreeCredit: args.prefer_free_credit !== false,
        })
      );
    case "get_balance":
      return textContent(await getBalance());
    case "list_translation_tasks":
      return textContent(await listTranslationTasks(args.limit));
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function handleRequest(msg) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") {
    if (msg && "id" in msg) {
      sendError(msg.id, -32600, "Invalid Request");
    }
    return;
  }

  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return;
  }

  if (method === "initialize") {
    const requested = params?.protocolVersion;
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
      ? requested
      : SUPPORTED_PROTOCOL_VERSIONS[0];
    sendResult(id, {
      protocolVersion,
      capabilities: {
        tools: {},
      },
      serverInfo: {
        name: SERVER_NAME,
        version: SERVER_VERSION,
      },
    });
    return;
  }

  if (method === "ping") {
    if (!isNotification) sendResult(id, {});
    return;
  }

  if (method === "tools/list") {
    sendResult(id, { tools: TOOLS });
    return;
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    if (!toolName || typeof toolName !== "string") {
      sendError(id, -32602, "Invalid params: missing tool name");
      return;
    }
    try {
      const result = await handleToolCall(toolName, toolArgs);
      sendResult(id, result);
    } catch (err) {
      const message = err?.message || String(err);
      sendResult(id, {
        isError: true,
        content: [{ type: "text", text: message }],
      });
    }
    return;
  }

  if (!isNotification) {
    sendError(id, -32601, `Method not found: ${method}`);
  }
}

export function startServer() {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      sendError(null, -32700, "Parse error");
      return;
    }
    handleRequest(parsed).catch((err) => {
      process.stderr.write(`[${SERVER_NAME}] unexpected error: ${err?.message || err}\n`);
    });
  });

  rl.on("close", () => {
    process.exit(0);
  });
}
