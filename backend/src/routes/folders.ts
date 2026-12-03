import { tr } from "../i18n/language";
import { Router } from "express";
import { createFolder, deleteFolder, getFolder, getFolderLearningPath, listFolders, renameFolder, reorderFolder, } from "../db/repository";
import { buildFolderLearningPath } from "../services/maps/learningPathBuilder";
export const foldersRouter = Router();
/**
 * ensureFolderName: 校验文件夹名（1-40 字，非空）
 * 返回错误字符串或 null
 */
function validateName(name: unknown): string | null {
    if (typeof name !== "string")
        return tr("name 必须是字符串");
    const trimmed = name.trim();
    if (!trimmed)
        return tr("name 不能为空");
    if (trimmed.length > 40)
        return tr("name 不超过 40 字");
    return null;
}
// GET /api/folders — 列出当前用户所有文件夹（按 sort_order）
foldersRouter.get("/", (req, res) => {
    res.json(listFolders(req.userId));
});
// POST /api/folders — 新建文件夹 { name, subjectArea? }
foldersRouter.post("/", (req, res) => {
    const err = validateName(req.body?.name);
    if (err)
        return res.status(400).json({ error: err });
    const name = String(req.body.name).trim();
    const subjectArea = typeof req.body?.subjectArea === "string" ? req.body.subjectArea : "general";
    const folder = createFolder(req.userId, {
        id: `fld_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        name,
        subjectArea,
    });
    res.status(201).json(folder);
});
// PATCH /api/folders/:id — 改名 / 排序 { name?, sortOrder? }
foldersRouter.patch("/:id", (req, res) => {
    const existing = getFolder(req.userId, req.params.id);
    if (!existing)
        return res.status(404).json({ error: "folder not found" });
    const body = req.body ?? {};
    if (body.name !== undefined) {
        const err = validateName(body.name);
        if (err)
            return res.status(400).json({ error: err });
        renameFolder(req.userId, req.params.id, String(body.name).trim());
    }
    if (typeof body.sortOrder === "number") {
        reorderFolder(req.userId, req.params.id, body.sortOrder);
    }
    res.json(getFolder(req.userId, req.params.id));
});
// DELETE /api/folders/:id — 删除文件夹；内部 maps 的 folder_id 置空（移到未分类）
// 返回 { movedToUncategorized: number }
foldersRouter.delete("/:id", (req, res) => {
    const existing = getFolder(req.userId, req.params.id);
    if (!existing)
        return res.status(404).json({ error: "folder not found" });
    const moved = deleteFolder(req.userId, req.params.id);
    res.json({ movedToUncategorized: moved });
});
// GET /api/folders/:id/learning-path — 取该文件夹的学习顺序（可能为 null）
foldersRouter.get("/:id/learning-path", (req, res) => {
    const existing = getFolder(req.userId, req.params.id);
    if (!existing)
        return res.status(404).json({ error: "folder not found" });
    res.json({ path: getFolderLearningPath(req.userId, req.params.id) });
});
// POST /api/folders/:id/learning-path — 生成或刷新学习顺序
foldersRouter.post("/:id/learning-path", async (req, res) => {
    const existing = getFolder(req.userId, req.params.id);
    if (!existing)
        return res.status(404).json({ error: "folder not found" });
    try {
        const result = await buildFolderLearningPath(req.userId, req.params.id);
        res.json(result);
    }
    catch (e) {
        res.status(500).json({
            error: e instanceof Error ? e.message : String(e),
        });
    }
});
