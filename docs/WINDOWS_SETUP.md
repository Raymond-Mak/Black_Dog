# Black Dog (AI Learning Helper) — Windows 部署指南

本指南分两部分：

1. **第一部分 · 在 Mac 上打包**：把核心代码 + 用户数据打成 `.zip`（不含依赖包，不含 `.git`）。
2. **第二部分 · 在 Windows 上复现**：解压、装依赖、配置、启动 —— 完全还原 Mac 上运行 Black Dog 的体验。

---

## 第一部分 · 在 Mac 上打包成 zip

### ⚠ 重要安全提醒（务必先读）

`backend/.env` 里包含**真实的智谱 API Key**（明文）。打包时**必须排除**这个文件，只打包 `backend/.env.example` 模板。Windows 端需要自行填入自己的 Key（同一个账号可以共用同一个 Key，但不要把 Key 通过 zip 文件散播出去）。

用户数据指 **`backend/data/app.db*`**（SQLite 数据库，跨平台兼容），需要包含。

### 一行打包命令（在项目根目录运行）

```bash
cd /Users/raymondmak/Documents/AI_Learning_Helper

zip -r black-dog-release.zip . \
  -x "node_modules/*" \
  -x "**/node_modules/*" \
  -x "*/node_modules/*" \
  -x "dist/*" \
  -x "**/dist/*" \
  -x "*/dist/*" \
  -x ".git/*" \
  -x ".claude/*" \
  -x ".serena/*" \
  -x ".skills/*" \
  -x ".run/*" \
  -x "logs/*" \
  -x "**/logs/*" \
  -x "**/.env" \
  -x "**/.env.local" \
  -x "**/.env.bak" \
  -x "**/.DS_Store" \
  -x "**/*.log" \
  -x "**/*.pid" \
  -x "**/*.tsbuildinfo" \
  -x "**/*.bak" \
  -x "**/*.tmp"
```

### 打包后清单（zip 里会包含什么）

| 包含 | 排除 |
|------|------|
| `backend/src/`、`backend/scripts/`（源码） | 所有 `node_modules/` |
| `backend/data/app.db`、`app.db-shm`、`app.db-wal`（**用户数据**） | 所有 `dist/`（构建产物，Win端重新 build） |
| `backend/package.json`、`backend/package-lock.json`、`backend/tsconfig.json` | `.git/`（版本库元数据，超大） |
| `backend/.env.example`（配置模板） | **`backend/.env`（含真实密钥，禁止打包）** |
| `frontend/src/`、`frontend/public/`（源码 + Black Dog 图标资源） | `logs/`、`.run/`（运行时产物） |
| `frontend/package.json`、`frontend/package-lock.json`、`frontend/vite.config.ts`、`tsconfig*.json` | `.DS_Store`、`*.log`、`*.pid`、`*.tsbuildinfo` |
| `start.sh`（Mac 端启动脚本，Win 端可选用 Git Bash 跑） | `.claude/`、`.serena/`、`.skills/`（个人开发工具配置） |
| `README.md`、`GLM接入.md`、`plan.md`、`接入模型学习PLAN.md`、`docs/`（文档） | `icon/Black_Dog.png`、`icon/Black_Dog2.png`（源图，已压缩到 `frontend/public/`，可选保留） |
| 根目录 `package.json`、`package-lock.json` | |

打完后大小预估：约 10–15 MB（大头是 `backend/data/app.db` 约 9 MB）。

### 验证打包内容（可选）

```bash
# 确认 zip 里没有 node_modules 和 .env
unzip -l black-dog-release.zip | grep -E "node_modules|\.env$" 
# 上面这行应该没有输出（有输出就说明没排除干净）

# 确认用户数据在
unzip -l black-dog-release.zip | grep "data/app.db"
```

### 想保留 Black Dog 源图？加上去

```bash
zip black-dog-release.zip icon/Black_Dog.png icon/Black_Dog2.png
```

---

## 第二部分 · Windows 上完全复现

### 1. 必装依赖（一次性）

| 软件 | 版本 | 用途 | 下载 |
|------|------|------|------|
| **Node.js (LTS)** | 20.x 或 22.x | 跑后端 + 前端构建 | <https://nodejs.org> （选 "LTS Recommended for Most Users"） |
| **npm** | 随 Node 自带 | 包管理 | — |
| **Git for Windows**（可选） | 最新版 | 提供 Git Bash，用来跑 `start.sh` | <https://git-scm.com/download/win> |

> 不需要装 Python、Visual Studio Build Tools：后端唯一的原生模块是 `better-sqlite3`，它**自带 Windows 预编译二进制**（prebuilt binaries），`npm install` 时会自动拉对应 Node 版本的 `.node` 文件，无需本地编译。

**验证 Node 装好了**：打开 PowerShell（Win+R 输入 `powershell`），执行：

```powershell
node -v   # 应显示 v20.x.x 或 v22.x.x
npm -v    # 应显示 10.x.x 或更高
```

### 2. 解压 zip

把 `black-dog-release.zip` 放到比如 `D:\black-dog\`，**右键 → "解压到当前文件夹"**（Windows 11 自带支持 zip，无需 7-Zip）。

解压后目录结构应该是：

```
D:\black-dog\
├── backend\
│   ├── src\
│   ├── scripts\
│   ├── data\
│   │   ├── app.db          ← 用户数据（学习记录都在这）
│   │   ├── app.db-shm
│   │   └── app.db-wal
│   ├── package.json
│   ├── package-lock.json
│   ├── tsconfig.json
│   └── .env.example
├── frontend\
│   ├── src\
│   ├── public\
│   ├── package.json
│   ├── vite.config.ts
│   └── tsconfig*.json
├── docs\
├── start.sh
├── README.md
└── GLM接入.md
```

### 3. 配置 LLM 密钥

在 PowerShell 里：

```powershell
cd D:\black-dog\backend
Copy-Item .env.example .env
notepad .env        # 或用 VSCode 打开编辑
```

把 `.env` 里的字段填好（参考 `GLM接入.md` 选端点）：

```dotenv
BIGMODEL_API_KEY=你的智谱API Key
# 产品运行时使用智谱开放平台通用端点
BIGMODEL_BASE_URL=https://open.bigmodel.cn/api/paas/v4
BIGMODEL_CHAT_MODEL=glm-5.3-flash
BIGMODEL_VISION_MODEL=glm-5.3-flash
GLM_MAX_OUTPUT_TOKENS=4096
GLM_REASONING_EFFORT=low
```

> `https://api.z.ai/api/coding/paas/v4` 是 GLM Coding Plan 专用地址；本项目后端应使用上面的通用 API 地址。

### 4. 安装依赖（两个目录各装一次）

```powershell
# 后端
cd D:\black-dog\backend
npm ci                  # ci 比 install 更严格，按 lock 文件装，速度更快

# 前端
cd D:\black-dog\frontend
npm ci
```

> 如果没装上 lock 文件对应的包，或者出问题，退回用 `npm install`。
> `npm ci` 一般 1–3 分钟，主要看网络。国内网慢可临时换源：`npm config set registry https://registry.npmmirror.com`，装完换回 `npm config set registry https://registry.npmjs.org`。

### 5. 启动（两种方式选一）

#### 方式 A · 用 Git Bash 跑 `start.sh`（最接近 Mac 体验）

如果第 1 步装了 Git for Windows：

```bash
# 在 Git Bash 里
cd /d/black-dog
./start.sh            # 启动 dev 模式：backend :3001 + frontend :5173
./start.sh build      # 先 build 再以 prod 模式跑
./start.sh stop       # 停掉
./start.sh logs       # 看 backend 日志
```

> 注意：`start.sh` 用 `nc` 探测端口。Git Bash **不带** `nc`，所以端口探测那段会失败，但脚本会继续往下跑（探测失败只是少打一个 ✓ 而已，不影响实际启动）。如果想完美复刻，可以装一个 Git Bash 用的 netcat，或者用下面的方式 B。

#### 方式 B · 两个 PowerShell 窗口分别启动（推荐，纯 Windows）

**第一个窗口 · 启动后端（端口 3001）**：

```powershell
cd D:\black-dog\backend
npm run dev           # dev 模式：tsx watch src/server.ts
# 或生产模式：
# npm run build
# npm start
```

**第二个窗口 · 启动前端（端口 5173）**：

```powershell
cd D:\black-dog\frontend
npm run dev           # dev 模式：vite dev server
# 或生产模式：
# npm run build
# npm run preview
```

两个都起来后，浏览器打开 <http://localhost:5173>，前端会通过 Vite 代理把 `/api/*` 转发到后端的 3001 端口（见 `frontend/vite.config.ts`）。

### 6. 验证运行成功

| 检查项 | 命令 / URL | 预期 |
|--------|-----------|------|
| 后端起来了 | 浏览器访问 <http://localhost:3001/api/health>（或任一后端路由） | 返回 JSON，不是 "Connection refused" |
| 前端起来了 | 浏览器访问 <http://localhost:5173> | 看到 Black Dog 界面 |
| 用户数据带过来了 | 登录你之前 Mac 上的账号 | 学习记录、知识库都在 |

### 7. 如果遇到问题

| 现象 | 原因 | 解决 |
|------|------|------|
| `better-sqlite3` 报 "Module did not self-register" / "Could not locate the bindings file" | Node 版本和预编译二进制不匹配 | 确认 Node 是 LTS 版本（20 或 22）。32 位 Node 不行，必须 64 位 |
| 前端能开但 API 全 401 | `.env` 没配或 Key 错 | 检查 `backend/.env` 的 `BIGMODEL_API_KEY` 是否填了 |
| 前端能开但 API 报 502 / ECONNREFUSED | 后端没起，或后端端口不是 3001 | 先把 backend 起来，再看 `frontend/vite.config.ts` 里 proxy target 是不是 `localhost:3001` |
| 公司代理拦截 localhost | `HTTP_PROXY` 环境变量把 localhost 也代理了 | PowerShell 里：`$env:HTTP_PROXY=""; $env:HTTPS_PROXY=""` 然后重启 npm |
| `npm ci` 报 "sha512 mismatch" | lock 文件和 package.json 不同步 | 改用 `npm install`，会重新生成 lock |
| 中文路径乱码 | Windows 控制台默认 GBK | 路径用纯英文（如 `D:\black-dog\`），不要放中文目录 |
| 端口被占 | 3001 / 5173 被其他程序占 | 后端改端口：`backend/src/server.ts`；前端：`npm run dev -- --port 5174` |

### 8. 停止

PowerShell 方式：两个窗口各自 `Ctrl+C` 即可。

### 9. 升级 / 更新代码

未来代码有更新，把新版 zip 解压覆盖，**别覆盖 `backend/data/app.db*`**（那是你的学习数据）和 `backend/.env`（你的密钥）。

---

## 附 · 完整一键启动（可选）

把下面的内容存成 `D:\black-dog\start.ps1`，以后双击或 `powershell -File start.ps1` 一键起：

```powershell
# start.ps1 — Black Dog Windows 一键启动
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

# 启动 backend
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\backend'; npm run dev"

# 启动 frontend
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\frontend'; npm run dev"

Write-Host "Black Dog 启动中..." -ForegroundColor Green
Write-Host "  Backend  : http://localhost:3001"
Write-Host "  Frontend : http://localhost:5173"
Start-Process "http://localhost:5173"
```

---

## 附 · 端口与端口转发速查

| 服务 | 端口 | 启动命令 |
|------|------|----------|
| Backend API (Express) | 3001 | `cd backend; npm run dev` |
| Frontend (Vite dev) | 5173 | `cd frontend; npm run dev` |
| Frontend → Backend 代理 | `/api/*` → `:3001` | `frontend/vite.config.ts` 里已配好 |

喵
