---
name: doc-translate
description: >-
  Use this skill when the user asks to translate Word, PDF, PPT, Excel, Markdown,
  HTML, XML, or TXT documents while preserving original layout, estimate document
  word count or translation cost, or check SUPERTT (原格式文档翻译) balance and tasks.
---

# SUPERTT 原格式文档翻译 (Original-Format Document Translation)

Use the `supertt-doc-translate` MCP server (`https://fanyi.supertt.icu/mcp/`) to quote and translate documents across **12 formats** (`.docx`, `.doc`, `.xlsx`, `.xls`, `.pptx`, `.ppt`, `.pdf`, `.txt`, `.md`, `.html`, `.htm`, `.xml`, max 50 MB) and **16 target languages** (`zh-CN`, `zh`, `en`, `ja`, `ko`, `fr`, `de`, `es`, `it`, `pt`, `ru`, `th`, `nl`, `pl`, `tr`, `id`, `el`).

## Workflow Rules

1. **Always quote first before translating**:
   - Call `quote_document` with the local `file_path` (no login required, file is not saved on server).
   - Report the exact character count (`wordCount`), estimated cost (`estimatedYuan`), and whether it falls within today's free quota (`eligibleForDailyFree`, up to ¥1.00 / ~4,800 chars).
2. **Translating a document**:
   - If the user confirms and asks to translate, call `translate_document` with `file_path`, `target_language`, optional `output_path`, and `prefer_free_credit: true`.
   - If `FANYI_TOKEN` is missing, explain cleanly that the user can:
     - Log in at `https://fanyi.supertt.icu/` with email (new web/MCP email accounts get ¥2 welcome credit; daily 1 free translation within ~4,800 chars), then set `FANYI_TOKEN` in the MCP config; **or**
     - Upload directly on `https://fanyi.supertt.icu/` (supports Alipay pay-as-you-go at ¥0.207/1,000 chars, no subscription).
   - If the order fails with `insufficient-balance`, report the exact shortfall and direct the user to `https://fanyi.supertt.icu/` to top up via Alipay.
3. **Pricing & Account Queries**:
   - Use `get_pricing_and_formats` (no login required) for live pricing, supported formats, and target languages.
   - Use `get_balance` and `list_translation_tasks` (requires `FANYI_TOKEN`) to check remaining balance, free credits, and recent jobs.
4. **Honesty, Layout & Privacy Boundaries**:
   - Describe layout preservation honestly: titles, paragraphs, tables, and bullet points are kept close to their original positions (`尽量保留原排版`). Mention that scanned image-only PDFs or complex diagrams may need manual adjustment.
   - Never claim guaranteed perfection or zero layout shifts.
   - Always note when delivering a translation: 原文件不保存在服务器，提交翻译后即删；译文由 AI 生成，正式文档请人工核对。

## Fallback Without MCP

If the `supertt-doc-translate` MCP server is not enabled in the current environment, you can still query live pricing via `GET https://fanyi.supertt.icu/api/guest/info` or direct the user to `https://fanyi.supertt.icu/mcp/` and `https://fanyi.supertt.icu/tools/cost-estimator/`.
