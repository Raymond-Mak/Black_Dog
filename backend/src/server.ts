// 必须放在所有其他 import 之前：把 backend/.env 注入 process.env
// 这样 glmClient / visionClient 等才能读到 BIGMODEL_* 配置
import "dotenv/config";
import cors from "cors";
import { requestLanguage, withLanguage } from "./i18n/language";
import express from "express";
import { authRouter } from "./routes/auth";
import { foldersRouter } from "./routes/folders";
import { historyRouter } from "./routes/history";
import { learningRouter } from "./routes/learning";
import { materialsRouter } from "./routes/materials";
import { mapsRouter } from "./routes/maps";
import { quizRouter } from "./routes/quiz";
import { requireAuth } from "./middleware/auth";
import { initDatabase } from "./db/database";
import { getProfile } from "./db/repository";
import { createEmptyProfile } from "./services/history/profileUpdater";

// 启动时打开/初始化 SQLite
initDatabase();

const app = express();
app.use(cors());
app.use((req, _res, next) => withLanguage(requestLanguage(req.get("X-App-Language"), req.get("Accept-Language")), next));
app.use(express.json({ limit: "200mb" })); // 允许大 PDF 上传（150MB × 1.33 base64 膨胀 ≈ 200MB）

app.get("/api/health", (_req, res) =>
  res.json({ ok: true, phase: 2, ts: Date.now() }),
);

// 认证路由（公开）
app.use("/api/auth", authRouter);

// 以下接口需 JWT
app.use("/api", requireAuth);

app.use("/api/materials", materialsRouter);
app.use("/api/maps", mapsRouter);
app.use("/api/folders", foldersRouter);
app.use("/api/quiz", quizRouter);
app.use("/api/history", historyRouter);
app.use("/api/learning", learningRouter);
// /api/profile 等价于 history 的 /profile（plan §5.4 复用）
app.get("/api/profile", (req, res) =>
  res.json(getProfile(req.userId) ?? createEmptyProfile(req.userId)),
);

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use(
  (
    err: { status?: number; message?: string },
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    res
      .status(err.status ?? 500)
      .json({ error: err.message ?? "internal error" });
  },
);

const PORT = Number(process.env.PORT ?? 3001);
app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`[ai-learning-helper] backend listening on :${PORT}`);
});
