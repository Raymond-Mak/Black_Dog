# GLM 接入说明

黑狗项目默认使用智谱开放平台的 `glm-5.3-flash`。该模型原生支持文本、图片、视频和文件输入，因此文本生成与图片 OCR 共用同一模型。

官方资料：

- [GLM-5.3-Flash / FlashX 模型说明](https://docs.bigmodel.cn/cn/guide/models/vlm/glm-5.3-flash)
- [Chat Completion API](https://docs.bigmodel.cn/api-reference/%E6%A8%A1%E5%9E%8B-api/%E5%AF%B9%E8%AF%9D%E8%A1%A5%E5%85%A8)
- [API 使用概述](https://docs.bigmodel.cn/cn/api/introduction)

## 端点与模型

产品后端应使用智谱开放平台通用端点：

```text
https://open.bigmodel.cn/api/paas/v4
```

模型代码：

```text
glm-5.3-flash
```

`https://api.z.ai/api/coding/paas/v4` 是 GLM Coding Plan 场景的专用地址，不应作为本项目产品运行时的通用 API 地址。

## 配置

复制环境变量模板：

```bash
cd backend
cp .env.example .env
```

然后只在本机 `backend/.env` 中填写 Key：

```dotenv
LLM_PROVIDER=glm

BIGMODEL_API_KEY=your_api_key
BIGMODEL_BASE_URL=https://open.bigmodel.cn/api/paas/v4
BIGMODEL_CHAT_MODEL=glm-5.3-flash
BIGMODEL_VISION_MODEL=glm-5.3-flash

BIGMODEL_MAP_MODEL=glm-5.3-flash
BIGMODEL_QUIZ_MODEL=glm-5.3-flash
BIGMODEL_LEARNING_MODEL=glm-5.3-flash
BIGMODEL_TUTOR_MODEL=glm-5.3-flash
```

`.env` 已被 Git 忽略。不要把 API Key 写入 README、截图、终端录屏或提交记录。

## 成本保护

项目提供四个保护开关：

| 变量 | 默认值 | 作用 |
|---|---:|---|
| `GLM_MAX_RETRIES` | `1` | 首次失败后的最大重试次数；余额敏感时设为 `0` |
| `GLM_MAX_REQUESTS_PER_PROCESS` | 未限制 | 当前后端进程允许发出的真实请求总数；`0` 表示完全禁止 |
| `GLM_MAX_OUTPUT_TOKENS` | `4096` | 限制单次输出长度和最坏成本 |
| `GLM_REASONING_EFFORT` | `low` | 可设为 `low`、`high` 或 `max` |

余额较少时建议：

```dotenv
GLM_MAX_RETRIES=0
GLM_MAX_REQUESTS_PER_PROCESS=4
GLM_MAX_OUTPUT_TOKENS=4096
GLM_REASONING_EFFORT=low
```

`glm-5.3-flash` 的思考模式不能关闭，所以这里使用 `low` 档控制消耗。复杂的 Map 生成如果被截断，可先把 `GLM_MAX_OUTPUT_TOKENS` 提高到 `8192`，不要直接取消上限。

## 请求约定

文本结构化任务使用：

- `POST /chat/completions`
- `response_format: { "type": "json_object" }`
- `thinking.type: "enabled"`
- 非流式响应

视觉任务在 `messages[].content[]` 中加入：

```json
{
  "type": "image_url",
  "image_url": {
    "url": "data:image/png;base64,..."
  }
}
```

项目会在服务端日志中输出每次响应的 token 用量，但不会输出 API Key。

## 验证

先做编译验证：

```bash
cd backend
npm run typecheck
npm run build
```

启动服务后，再用一个小材料生成 Thinking Map。遇到错误时：

- `401`：Key 无效或未加载；
- `400`：模型名或请求参数不匹配；
- `429` 且错误码 `1113`：账号余额不足或没有可用资源包；
- `GLM request budget exhausted`：触发了本项目的进程级请求硬上限。

不要对 `401`、`400`、`429` 自动重试；这些错误不会因立即重试而恢复，只会增加风险。
