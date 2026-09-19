<p align="center">
  <img src="frontend/public/black-dog.png" width="128" alt="Black Dog mascot" />
</p>

<h1 align="center">Black Dog · AI Learning Helper</h1>

<p align="center">
  把课程资料转换为可阅读、可学习、可测验、可诊断、可持续强化的 AI 学习闭环。
</p>

<p align="center">
  <img alt="Node.js 20+" src="https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white" />
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=111" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-Full--stack-3178C6?logo=typescript&logoColor=white" />
  <img alt="GLM 5.3 Flash" src="https://img.shields.io/badge/LLM-GLM--5.3--Flash-F59E0B" />
  <img alt="SQLite" src="https://img.shields.io/badge/Storage-SQLite-003B57?logo=sqlite&logoColor=white" />
</p>

<p align="center">
  <a href="docs/assets/black-dog-demo.mp4">15 秒演示视频</a>
  ·
  <a href="docs/GLM接入.md">GLM 接入说明</a>
  ·
  <a href="docs/学习闭环详解.md">学习闭环设计</a>
</p>

> README 截图与视频来自一个脱敏的只读展示构建：不包含 API Key，也不会产生新的 GLM 费用。演示内容来自一次真实的 `glm-5.3-flash` 受控调用，而不是手工编写的占位数据。

## 演示

[![Black Dog 功能演示](docs/assets/black-dog-demo.gif)](docs/assets/black-dog-demo.mp4)

点击上图或[这里](docs/assets/black-dog-demo.mp4)查看 MP4。演示依次展示 Materials、Thinking Map、Quiz、Result 与 History；PDF Reader 的三栏交互见下方截图，按需翻译不会把整份文献发送给模型。

## 项目简介

Black Dog 面向课程学习与知识复习，把传统的“看资料—做题—改错”流程组织成一个有状态的闭环：

1. 上传或粘贴课程资料；
2. 用 LLM 抽取 Thinking Map，并通过第二阶段批判过滤去重；
3. 选择 Map 分支，生成学习步骤或 Question Plan；
4. 按计划生成题目、校验题目结构并完成作答；
5. 后端评分、诊断错因并更新 `LearnerProfile`；
6. 下一轮根据薄弱知识点调整出题分布。

它不是一个单轮问答壳，而是围绕 `Material → Map → Branch → Plan → Quiz → Result → Profile` 建立的数据闭环。

PDF Reader 把“读论文”单独做成一个可验证的文本层工作区：左栏保留原始 PDF 的版面与可选择文字，中栏只展示主动请求的段落译文，右栏继续保留 Black Dog 阅读助教。选中同一页的一段文字后，浮层严格提供两个动作：`标注` 或 `翻译`。

## 核心功能

| 模块 | 能力 | 工程实现 |
|---|---|---|
| Materials | 粘贴文本或上传 TXT、MD、PPTX、DOCX、XLSX、PDF、图片 | 文件解析、文本切分、图片/扫描 PDF 多模态识别 |
| PDF Reader | 文本型 PDF 三栏阅读、段落选区、标注、按需中译、选区问答 | PDF.js Canvas + Text Layer、比例坐标高亮、GLM 翻译缓存、SQLite Reader 记录 |
| Thinking Map | 从资料中提炼思维模型、核心问题、前置知识、误区与题型策略 | GLM Stage 1 抽取 + Stage 2 批判过滤与去重 |
| Learning Session | 按分支生成分步学习内容，支持历史恢复和 AI Tutor | 学习路径编排、步骤状态、微型检查题、上下文答疑 |
| Quiz Plan | 根据题型、难度和薄弱点生成出题计划 | `focusWeakness` 调整概念覆盖比例 |
| Quiz Generation | 生成选择、简答、分析与计算题 | JSON 校验、失败重试、非法题目丢弃；数值答案由后端重算 |
| Result | 展示逐题评分、标准答案、解析与错因 | 规则评分 + LLM 辅助评分 |
| History | 保存作答记录并展示分支/概念掌握度 | SQLite 持久化、`LearnerProfile` 增量更新 |
| Auth | 注册、登录与接口保护 | JWT、bcryptjs、受保护的 `/api/*` 路由 |
| Fallback | 无 Key 时仍可体验完整流程 | 自动切换到 mock 生成器 |

## 界面截图

### 1. 课程资料管理

支持上传文件、粘贴资料、文件夹分类和资料预览。

![Materials 页面](docs/assets/black-dog-materials.jpg)

### 2. Thinking Map

真实 GLM 结果经过批判过滤后保留两个高质量分支；每个分支包含核心问题、模型解释、前置知识、常见误区、知识点和证据来源。

![Thinking Map 页面](docs/assets/black-dog-thinking-map.jpg)

### 3. Quiz 与评分

题目携带类型、难度、概念标签和分值。提交后展示逐题评分、标准答案、解析与错因。

| Quiz | Result |
|---|---|
| ![Quiz 页面](docs/assets/black-dog-quiz.jpg) | ![Result 页面](docs/assets/black-dog-result.jpg) |

### 4. History 与 LearnerProfile

系统按分支和知识点累计掌握度，并把近期薄弱点反馈到下一轮出题。

![History 页面](docs/assets/black-dog-history.jpg)

### 5. PDF Reader：原文 / 译文 / Black Dog

Reader 面向英文论文的局部理解，不做全文翻译：

- 左侧使用 PDF.js 渲染原始页面与原生文字层，选区不会破坏原排版；
- 中间仅追加用户点选的译文卡片，译文继承选区的衬线/无衬线、字号、粗细和行高；
- 右侧可以围绕当前选区解释术语、梳理论证或继续追问；
- 标注与译文都按页码和比例坐标保存，缩放后仍能对齐；相同选区命中缓存时不重复调用 GLM。

![PDF Reader 三栏页面](docs/assets/black-dog-reader.jpg)

当前版本明确只支持**带原生文字层的 PDF**。扫描型 PDF 即使 Materials 的抽取链路可以走视觉识别，也不会被 Reader 当作可选文字文档打开；上传后会显示能力提示。

## 学习闭环

```mermaid
flowchart TD
    A[课程资料] --> B[解析与分块]
    B --> C[Thinking Map 抽取]
    C --> D[批判过滤与分支]
    D --> E[学习步骤]
    D --> F[Question Plan]
    F --> G[题目生成与校验]
    G --> H[作答与评分]
    H --> I[(History)]
    I --> J[LearnerProfile]
    J -->|薄弱点反馈| F
```

关键设计：

- **证据驱动**：Map 分支保留资料来源，减少脱离课件的自由生成。
- **先计划、后出题**：先确定题型、概念覆盖和难度，再生成具体题目。
- **确定性兜底**：计算题的 `expectedResult` 由后端重新计算，避免直接信任模型算术结果。
- **结构化容错**：支持直接 JSON、Markdown 代码块以及 `answer/content/data/output/result` 单字段包装。
- **闭环个性化**：评分结果更新概念掌握度，后续 `focusWeakness` 优先覆盖近期薄弱点。

## 系统架构

| 层 | 技术 | 职责 |
|---|---|---|
| Frontend | React 19、TypeScript、Vite、React Router | 学习闭环 UI、KaTeX 公式渲染、JWT 状态管理 |
| Backend | Node.js、Express、TypeScript | Auth、Materials、Maps、Quiz、Scoring、History、Learning API |
| Storage | better-sqlite3 | 用户、资料、Map、Quiz、作答记录与学习画像 |
| LLM | 智谱开放平台 OpenAI 兼容 API | `glm-5.3-flash` 文本与原生多模态任务 |
| Extraction | PDF.js、pdftotext/pdftoppm、Office XML | 课件提取；Reader 额外要求原生文字层 |

前端开发服务器将 `/api/*` 代理到 `http://localhost:3001`。后端统一封装 LLM Provider，业务服务不直接拼接远程请求。

## 真实 GLM 验证

2026-09-18 完成了一次严格限额的真实闭环验证：

| 项目 | 结果 |
|---|---|
| API | `https://open.bigmodel.cn/api/paas/v4` |
| 模型 | `glm-5.3-flash` |
| 输入资料 | 566 字“动态规划 · 状态与转移” |
| 成功流程请求数 | 4 次 |
| Thinking Map | Stage 2 过滤后保留 2 个分支 |
| Quiz | 2 道真实生成的选择题 |
| 提交结果 | 10 / 20，得分率 50% |
| LearnerProfile | 分支掌握度 45%，识别 2 个薄弱概念 |
| 接入与诊断总成本 | 约 ¥0.06；以平台最终账单为准 |

本次验证同时暴露并修复了两个真实兼容问题：模型可能把 JSON 放入 `answer` 字符串包装中；短资料不一定能稳定产生 3 个以上高质量分支。当前解析器会自动解包，Map 校验也允许“少而可靠”的有效分支继续进入闭环。

## 快速开始

### 环境要求

- Node.js 20 LTS 或 22 LTS（64 位）
- npm 9+
- 端口 `5173`、`3001` 可用
- 可选：Poppler，用于 `pdftotext` / `pdftoppm`

### 1. 安装依赖

```bash
cd black-dog-release
npm ci --prefix backend
npm ci --prefix frontend
```

### 2. 配置环境变量

```bash
cp backend/.env.example backend/.env.local
```

编辑 `backend/.env.local`：

```dotenv
LLM_PROVIDER=glm
BIGMODEL_API_KEY=YOUR_BIGMODEL_API_KEY
BIGMODEL_BASE_URL=https://open.bigmodel.cn/api/paas/v4
BIGMODEL_CHAT_MODEL=glm-5.3-flash
BIGMODEL_VISION_MODEL=glm-5.3-flash

# 低余额调试建议
GLM_MAX_RETRIES=0
GLM_MAX_REQUESTS_PER_PROCESS=4
GLM_MAX_OUTPUT_TOKENS=4096
GLM_REASONING_EFFORT=low
```

环境变量优先级为：系统环境变量 > `backend/.env.local` > `backend/.env`。`.env*` 已被 Git 忽略，禁止把真实 Key 写进 README、截图或提交记录。

不配置 `BIGMODEL_API_KEY` 时，LLM 路径自动降级到 mock，仍可跑通 UI 和数据闭环。

### 3. 启动

macOS / Linux：

```bash
chmod +x start.sh
./start.sh
```

Windows：

```bat
start.bat
```

也可以分别启动：

```bash
cd backend && npm run dev
cd frontend && npm run dev
```

启动后访问：

- Web：`http://localhost:5173`
- Health Check：`http://localhost:3001/api/health`

Windows 的原生依赖与 Poppler 配置见 [Windows 安装指南](docs/WINDOWS_SETUP.md)。

## GLM 配置与成本保护

产品运行时使用智谱开放平台通用端点：

```text
https://open.bigmodel.cn/api/paas/v4
```

`https://api.z.ai/api/coding/paas/v4` 面向 GLM Coding Plan，不应替代本项目的通用产品 API。

| 变量 | 示例值 | 说明 |
|---|---|---|
| `BIGMODEL_CHAT_MODEL` | `glm-5.3-flash` | 文本任务默认模型 |
| `BIGMODEL_VISION_MODEL` | `glm-5.3-flash` | 图片与扫描资料识别 |
| `BIGMODEL_MAP_MODEL` | `glm-5.3-flash` | Map 抽取与过滤 |
| `BIGMODEL_QUIZ_MODEL` | `glm-5.3-flash` | Plan、出题与辅助评分 |
| `BIGMODEL_LEARNING_MODEL` | `glm-5.3-flash` | 学习步骤与路径编排 |
| `BIGMODEL_TUTOR_MODEL` | `glm-5.3-flash` | AI Tutor |
| `GLM_MAX_RETRIES` | `0` 或 `1` | 首次失败后的最大重试次数 |
| `GLM_MAX_REQUESTS_PER_PROCESS` | `4` | 当前进程的真实请求硬上限；`0` 表示禁止调用 |
| `GLM_MAX_OUTPUT_TOKENS` | `4096` | 单次最大输出，限制最坏成本 |
| `GLM_REASONING_EFFORT` | `low` | 思考档位：`low` / `high` / `max` |

请求预算是**进程级保护**，后端重启后会重新计数；多实例生产环境需要使用共享配额、网关或计费告警，不能只依赖这一层。

官方参考：

- [GLM-5.3-Flash 模型说明](https://docs.bigmodel.cn/cn/guide/models/vlm/glm-5.3-flash)
- [智谱模型价格](https://docs.bigmodel.cn/cn/guide/start/pricing)
- [API 错误码](https://docs.bigmodel.cn/cn/api/api-code)

## 支持的资料格式

| 类型 | 提取方式 |
|---|---|
| TXT / MD | 直接读取文本 |
| PPTX / DOCX / XLSX | 解压 Office XML 并提取文本；PPTX 可对内嵌图片补充视觉识别 |
| PDF | Materials 仍可用 `pdftotext` / `pdfjs`，必要时转图交给 GLM；PDF Reader 仅接受可选择的原生文字层 |
| PNG / JPG / JPEG / GIF / WEBP / BMP / TIFF | `glm-5.3-flash` 原生多模态识别 |
| DOC | macOS 可用 `textutil`；其他平台建议先转 DOCX |

## API 模块

除 `/api/auth/*` 与 `/api/health` 外，其余接口默认需要 JWT：

| 前缀 | 职责 |
|---|---|
| `/api/auth` | 注册、登录、当前用户 |
| `/api/materials` | 资料创建、上传、移动、删除与查询 |
| `/api/materials/:id/source` | 按用户权限流式读取已保存的原始 PDF |
| `/api/materials/:id/reader/*` | Reader 标注、选区翻译、翻译缓存、选区问答与记录删除 |
| `/api/folders` | 学科文件夹与学习路径 |
| `/api/maps` | Map 生成任务、查询、更新与删除 |
| `/api/learning` | Learning Session、微型检查题与 Tutor |
| `/api/quiz` | Plan、题目生成、Session、提交与结果 |
| `/api/history` | 作答历史与 LearnerProfile |

## 项目结构

```text
black-dog-release/
├── frontend/
│   ├── src/
│   │   ├── api/                 # API 与只读展示适配层
│   │   ├── auth/                # JWT 登录状态
│   │   ├── components/          # 通用 UI
│   │   ├── pages/               # Materials / Map / Learn / Quiz / Result / History
│   │   ├── store/               # 应用状态与闭环动作
│   │   └── types/
│   └── public/                  # Black Dog 品牌资源
├── backend/
│   ├── src/
│   │   ├── auth/                # JWT 与密码哈希
│   │   ├── db/                  # SQLite 与 Repository
│   │   ├── routes/              # Express 路由
│   │   └── services/
│   │       ├── llm/             # GLM / DeepSeek Provider 与成本保护
│   │       ├── materials/       # 多格式资料提取与 PDF 原生文字层检查
│   │       ├── maps/            # Map 抽取、过滤与批处理
│   │       ├── learning/        # 学习路径、步骤与 Tutor
│   │       ├── quiz/            # Plan、出题、验证
│   │       ├── scoring/         # 评分
│   │       └── history/         # 学习画像更新
│   ├── scripts/                 # ingest 与自测脚本
│   └── data/                    # SQLite 运行数据
├── docs/
│   ├── assets/                  # README 截图与演示视频
│   ├── GLM接入.md
│   ├── WINDOWS_SETUP.md
│   └── 学习闭环详解.md
├── start.sh
└── start.bat
```

## 构建验证

```bash
cd backend
npm run typecheck
npm run build

cd ../frontend
npm run build
```

当前展示版本已通过：

- Backend TypeScript typecheck；
- Backend production build；
- Frontend production build；
- `glm-5.3-flash` 真实 Map → Plan → Quiz → Submit → Profile 闭环；
- 文本型 PDF 上传 → 原件流式读取 → Reader 标注持久化 API；
- 浏览器桌面端三栏 Reader 的真实文字选择与按需翻译交互；
- 桌面端真实页面交互与截图验收。

## 技术评审注意事项

- SQLite 适合本地和单实例部署；水平扩展前应迁移到服务型数据库。
- `GLM_MAX_REQUESTS_PER_PROCESS` 只保护单进程，不是账号级预算系统。
- 当前前端主包压缩前约 651 KB；生产发布前可按页面做动态导入与代码分包。
- PDF Reader 暂不支持扫描型 PDF；扫描 PDF 和大量图片会显著增加视觉模型调用量，建议先用本地 OCR / `pdftotext` 过滤后再进入阅读器。
- LLM 输出虽经过结构校验和业务规则兜底，仍需在高风险教育评测场景加入人工抽检。
- 在线展示版用于项目演示，不包含真实后端写入能力；完整能力请按快速开始在本地运行。

## 进一步阅读

- [GLM 接入、错误处理与成本控制](docs/GLM接入.md)
- [完整学习闭环与数据结构](docs/学习闭环详解.md)
- [Windows 环境复现](docs/WINDOWS_SETUP.md)
- [设计系统](docs/design-system.md)
