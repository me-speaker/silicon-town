# 服务端语义模型代理 (`server-proxy/`)

本目录负责在服务端安全转发大模型请求，使浏览器端 `WebPlatformBridge` 无需持有或暴露任何 API Key，同时确保输出与 `MockPlatformBridge` 共用同一套 Zod 结构校验器与确定性裁决器。

## 冷热分层路由

| 路由层级 | 默认模型 | 环境变量覆盖 | 职责 |
| --- | --- | --- | --- |
| `STRONG_REASONING` | `gemini-4-hydrogen` | `GEMINI_STRONG_MODEL` | 轨一 `ActionIntent` 识别、二步澄清拆解、轨二 `LawTemplate` 编译 |
| `FAST_CHAT` | `gemini-3.1-flash-lite` | `GEMINI_FAST_MODEL` | NPC 情景自由对话（仅注入目标 NPC 的 `AgentBeliefSnapshot`，严禁注入全局客观事实） |

## API 端点（挂载于 `/api/semantic`）

- `GET /api/semantic/health` — 查询服务端密钥与路由就绪状态（不返回密钥内容）
- `POST /api/semantic/track-a` — Gemini Structured Outputs 解析轨一自由输入
- `POST /api/semantic/track-b` — Gemini Structured Outputs 编译轨二法则模板
- `POST /api/semantic/npc-chat` — 轻量模型基于私有认知生成 NPC 应答

## 环境变量

- `GEMINI_API_KEY`（必填，仅服务端读取，由 AI Studio Secrets 或本地 `.env` 注入）
- `GEMINI_STRONG_MODEL`（可选，默认 `gemini-4-hydrogen`）
- `GEMINI_FAST_MODEL`（可选，默认 `gemini-3.1-flash-lite`）
- `PORT`（可选，默认 `3000`）
