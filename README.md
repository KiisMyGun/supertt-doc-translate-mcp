# supertt-doc-translate-mcp

MCP Server（stdio）与通用 `SKILL.md`，用于将 **SUPERTT 原格式文档翻译**（https://fanyi.supertt.icu/）接入 Antigravity、Claude Code、Claude Desktop、Codex、Cursor 与 Cherry Studio（DeepSeek）。

- **12 种常见文档格式（单份最大 50 MB）**：`.docx` `.doc` `.xlsx` `.xls` `.pptx` `.ppt` `.pdf` `.txt` `.md` `.html` `.htm` `.xml`
- **16 种目标语言（17 个 API 代码）**：`zh-CN` `zh` `en` `ja` `ko` `fr` `de` `es` `it` `pt` `ru` `th` `nl` `pl` `tr` `id` `el`
- **透明按量计费**：每天送 1 次免费翻译（单篇约 4,800 字内免费）；网页版/MCP 邮箱账号新人送 ¥2 礼金（鸿蒙应用端新人送 ¥3 礼金）；超出按 ¥0.207/千字符计费，无最低消费，支持支付宝按量付费，无需包月。
- **零依赖**：基于 Node.js >= 20 原生 `fetch` / `FormData` / `Blob`，无第三方运行时依赖。

## 提供的 5 个工具

| 工具名 | 鉴权 | 说明 |
| --- | --- | --- |
| `get_pricing_and_formats` | 免登录 | 查询实时单价、每日免费额度、支付宝按量付费状态、12 种格式与 16 种目标语言 |
| `quote_document` | 免登录 | 上传本地文档精确统计字数与费用（游客报价不保存文件） |
| `translate_document` | `FANYI_TOKEN` | 上传、报价、优先抵扣每日免费额度、轮询进度并下载译文到本地 |
| `get_balance` | `FANYI_TOKEN` | 查询余额、剩余免费次数与支付宝充值链接 |
| `list_translation_tasks` | `FANYI_TOKEN` | 列出最近的翻译任务状态与时间 |

## 客户端配置示例

### Antigravity (`~/.gemini/config/mcp_config.json`)
```json
{
  "mcpServers": {
    "supertt-doc-translate": {
      "command": "node",
      "args": ["/path/to/mcp-server/bin/cli.mjs"],
      "env": {
        "FANYI_BASE_URL": "https://fanyi.supertt.icu"
      }
    }
  }
}
```
发布至 npm 后，也可直接使用 `command: "npx"`, `args: ["-y", "supertt-doc-translate-mcp"]`。

### Claude Code
```bash
claude mcp add supertt-doc-translate -- npx -y supertt-doc-translate-mcp
```

### Claude Desktop (`claude_desktop_config.json`) / Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "supertt-doc-translate": {
      "command": "npx",
      "args": ["-y", "supertt-doc-translate-mcp"],
      "env": {
        "FANYI_BASE_URL": "https://fanyi.supertt.icu"
      }
    }
  }
}
```

### Codex (`~/.codex/config.toml`)
```toml
[mcp_servers.supertt-doc-translate]
command = "npx"
args = ["-y", "supertt-doc-translate-mcp"]

[mcp_servers.supertt-doc-translate.env]
FANYI_BASE_URL = "https://fanyi.supertt.icu"
```

### Cherry Studio / DeepSeek
- 类型：`stdio`
- 命令：`npx`
- 参数：`-y supertt-doc-translate-mcp`
- 环境变量：`FANYI_BASE_URL=https://fanyi.supertt.icu`（可选 `FANYI_TOKEN=<JWT>`）

## 本地开发与联调测试

```bash
npm test
```

`npm test` 会通过 stdio 拉起 MCP Server，真实请求 `https://fanyi.supertt.icu/api/guest/info` 与 `POST /api/guest/quote` 进行端到端验证，并验证无 `FANYI_TOKEN` 调用 `get_balance` 时能返回清晰指引而非崩溃。

## 隐私与排版说明

- 原文件不保存在服务器，提交翻译后即删（游客报价不保存文件）。
- 翻译结果尽量保留原排版，标题、段落、表格和项目符号尽量保留原位；纯扫描图片 PDF 或复杂图纸可能存在差异。
- 译文由 AI 生成，正式文档请人工核对。

---

## English Quickstart

Zero-dependency stdio MCP server for [SUPERTT Original-Format Document Translation](https://fanyi.supertt.icu/mcp/). Works with Node.js >= 20. `get_pricing_and_formats` and `quote_document` require no authentication; set `FANYI_TOKEN` (from logging in at https://fanyi.supertt.icu/) to enable `translate_document`, `get_balance`, and `list_translation_tasks`.

See `SKILL.md` for universal Agent Skill instructions (Antigravity, Claude Code, Codex, Cursor, OpenClaw/ClawHub).
