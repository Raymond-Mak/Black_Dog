// =====================================================
// requireAuth 中间件：JWT 校验
//  - 读 Authorization: Bearer <token>
//  - jwt.verify → 解出 sub(userId) → 注入 req.userId
//  - 失败 → 401 { error: "unauthorized" }
// =====================================================
import type { RequestHandler } from "express";
import { verifyToken } from "../auth/crypto";

export const requireAuth: RequestHandler = (req, res, next) => {
  const header = req.header("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) return res.status(401).json({ error: "unauthorized" });

  const payload = verifyToken(match[1]);
  if (!payload) return res.status(401).json({ error: "unauthorized" });

  req.userId = payload.sub;
  next();
};
