# GPT / OpenRouter 接入

在 `backend/.env` 填写 OpenRouter key，重启后端即可使用，无需 OpenAI 直连 key。

```dotenv
LLM_PROVIDER=openrouter
OPENROUTER_API_KEY=你的_OpenRouter_API_key
OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
OPENROUTER_PROXY_URL=
OPENROUTER_CHAT_MODEL=openai/gpt-6.1-sol
OPENROUTER_LIGHT_MODEL=openai/gpt-6-luna
OPENROUTER_REASONING_EFFORT=medium
OPENROUTER_MAX_OUTPUT_TOKENS=16384
OPENROUTER_MAX_RETRIES=1
```

实际模型 ID 已通过 OpenRouter 公开模型目录核对。Luna 使用 `openai/gpt-6-luna`；`medium` 是推理强度参数，不是模型 ID 的一部分。

Node 后端不会自动使用 Windows 系统代理。如需通过本机代理请求 OpenRouter，填写 `OPENROUTER_PROXY_URL=http://127.0.0.1:7890`（以实际代理端口为准），然后重启后端。留空时直连；文本与图片请求共用此配置。

| 用途 | 默认模型 | 可选覆盖变量 |
| --- | --- | --- |
| 思维导图、考点抽取、过滤去重 | Luna | OPENROUTER_MAP_MODEL |
| 出题、题目规划、评分、微检查 | GPT-6.1 Sol | OPENROUTER_QUIZ_MODEL |
| 学习步骤与学习路径 | GPT-6.1 Sol | OPENROUTER_LEARNING_MODEL |
| AI 导师对话与结果引导 | GPT-6.1 Sol | OPENROUTER_TUTOR_MODEL |
| 图片、扫描 PDF、课件图片转录 | GPT-6.1 Sol | OPENROUTER_VISION_MODEL |

覆盖变量留空时使用上表默认规则。修改 `OPENROUTER_LIGHT_MODEL` 会影响未单独指定模型的 Map 轻量任务；修改 `OPENROUTER_CHAT_MODEL` 会影响默认客户端、学习、图片识别、出题和导师任务。学习和图片默认使用 Sol，也可通过用途变量单独指定。

环境变量优先级：启动进程已有变量 > `backend/.env.local` > `backend/.env`。真实 key 只保存在后端；这两个本地配置文件已被 Git 忽略，不要写入前端或提交到仓库。

客户端沿用现有 `completeJson` 接口和 JSON 容错解析；请求使用 OpenRouter 的 `reasoning: { effort: "medium", exclude: true }`，不传 GLM 专用的 thinking、temperature 或 top_p 参数。图片转录保持 Markdown 输出和每批最多五张图片的行为。

`OPENROUTER_MAX_OUTPUT_TOKENS` 同时覆盖推理与正文的输出预算（至少 1024，默认 16384），可按成本和任务复杂度调整。复杂 Map 触及输出上限时可提高到 32768；`OPENROUTER_TIMEOUT_MS` 设置单次请求总超时（毫秒，默认 300000），长生成可提高到 900000。截断响应会明确报错，避免同一预算下重复付费请求。网络错误、服务端错误、限流和空响应/JSON 解析错误默认最多重试一次；鉴权失败、余额不足及模型配置错误不会自动改用其他付费模型。

选择 `LLM_PROVIDER=auto` 时，沿用 DeepSeek → GLM 的优先级，并在二者均未配置时选择 OpenRouter。显式指定 OpenRouter 且缺少 key 时沿用项目原有的自动选择机制；全部未配置时走现有 mock 路径。此处是启动时选择 provider，不是请求失败后的跨供应商重试。

验证（不需要真实 key，不产生 API 费用）：

```bash
cd backend
npm run typecheck
npm run test:openrouter
npm run build
```

测试使用本地 HTTP 服务验证请求参数、各用途模型、视觉输入、超时与重试，并检查原有 provider 路由。真实付费调用需填写 key 后再验证。
