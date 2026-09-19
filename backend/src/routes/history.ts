import { Router } from "express";
import {
  getProfile,
  listRecordsByBranch,
  listRecordsEnriched,
} from "../db/repository";
import { createEmptyProfile } from "../services/history/profileUpdater";

export const historyRouter = Router();

/**
 * GET /api/history?folderId=&mapId=&branchId=
 *  - 默认返回所有 records（带 mapTitle / folderName）
 *  - folderId="__none__" 表示未分类；其它值精确匹配
 *  - branchId 优先（向后兼容老前端）
 */
historyRouter.get("/", (req, res) => {
  const userId = req.userId;
  const q = req.query;
  if (typeof q.branchId === "string") {
    // 老的按 branch 精确筛选（保留原语义，不带 meta）
    return res.json(listRecordsByBranch(userId, q.branchId));
  }
  const filter: { folderId?: string; mapId?: string } = {};
  if (typeof q.folderId === "string") filter.folderId = q.folderId;
  if (typeof q.mapId === "string") filter.mapId = q.mapId;
  res.json(listRecordsEnriched(userId, Object.keys(filter).length ? filter : undefined));
});

historyRouter.get("/branches/:branchId", (req, res) => {
  res.json(listRecordsByBranch(req.userId, req.params.branchId));
});

historyRouter.get("/profile", (req, res) => {
  // 新用户尚无 profile 时返回空 profile，避免前端拿到 null
  res.json(getProfile(req.userId) ?? createEmptyProfile(req.userId));
});

historyRouter.get("/profile/branches/:branchId", (req, res) => {
  const profile = getProfile(req.userId);
  const b = profile?.branchStats.find(
    (x) => x.branchId === req.params.branchId,
  );
  if (!b) return res.status(404).json({ error: "branch stat not found" });
  res.json(b);
});
