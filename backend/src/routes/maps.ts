import { tr, getLanguage } from "../i18n/language";
import { Router } from "express";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, extname } from "path";
import { getMap, getThinkingMap, insertMaterial, listMaps, listMaterials, moveMap, renameMap, deleteMap, saveThinkingMap, updateBranch, } from "../db/repository";
import { extractThinkingMap } from "../services/maps/mapExtractor";
import { extractThinkingMapBatched } from "../services/maps/batchMapExtractor";
import { filterAndMergeCandidates } from "../services/maps/mapFilter";
import { isLlmAvailable, llmForMaps as llmClient } from "../services/llm";
import { buildExamFocusExtractUserPrompt, EXAM_FOCUS_EXTRACT_PROMPT, } from "../services/llm/prompts";
import { extractFile } from "../services/materials/fileExtractor";
import { createMapJob, getMapJob, updateMapJobProgress, } from "../services/maps/mapJobStore";
import type { ExamFocus, ExamFocusSuggestion, MapMode, Material, MaterialType, QuestionType } from "../types";
export const mapsRouter = Router();
const VALID_QTYPES: QuestionType[] = [
    "choice",
    "short_answer",
    "analysis",
    "calculation",
];
// ---- exam-focus 解析辅助 ----
function parseExamFocus(raw: unknown): ExamFocus | null {
    if (!raw || typeof raw !== "object")
        return null;
    const o = raw as Record<string, unknown>;
    const outline = typeof o.outline === "string" ? o.outline.trim() : "";
    if (!outline)
        return null;
    const typesRaw = Array.isArray(o.questionTypes) ? o.questionTypes : [];
    const questionTypes: {
        type: QuestionType;
        count: number;
    }[] = [];
    for (const t of typesRaw) {
        if (!t || typeof t !== "object")
            continue;
        const tt = t as Record<string, unknown>;
        const type = tt.type as QuestionType;
        if (!VALID_QTYPES.includes(type))
            continue;
        const count = typeof tt.count === "number" && tt.count >= 0 ? Math.floor(tt.count) : 0;
        questionTypes.push({ type, count });
    }
    const notes = typeof o.notes === "string" && o.notes.trim()
        ? o.notes.trim()
        : undefined;
    return { outline, questionTypes, notes };
}
function parseMode(raw: unknown): MapMode {
    return raw === "exam" ? "exam" : "thinking";
}
function stripExt(filename: string): string {
    const i = filename.lastIndexOf(".");
    return i > 0 ? filename.slice(0, i) : filename;
}
// GET /api/maps?folderId=  — 列出用户所有 map（可按文件夹筛选）
// folderId 特殊值 "__none__" = 未分类（folder_id IS NULL）
mapsRouter.get("/", (req, res) => {
    const folderId = typeof req.query.folderId === "string" ? req.query.folderId : undefined;
    res.json(listMaps(req.userId, folderId));
});
// GET /api/maps/:id — 单 map 详情
mapsRouter.get("/:id", (req, res) => {
    const map = getMap(req.userId, req.params.id);
    if (!map)
        return res.status(404).json({ error: "map not found" });
    res.json(map);
});
// POST /api/maps/generate (Phase 4，异步化)
// 输入: { materialIds: string[], targetBranchCount?: number, folderId?: string,
//        mode?: "thinking" | "exam", examFocus?: ExamFocus }
// 立即创建 job 并返回 { jobId, status: "pending" }，LLM 抽取在后台进行；
// 通过 GET /api/maps/jobs/:jobId 轮询结果。
mapsRouter.post("/generate", (req, res) => {
    const userId = req.userId;
    const body = req.body ?? {};
    const materialIds: string[] = Array.isArray(body.materialIds)
        ? body.materialIds
        : [];
    const targetBranchCount = typeof body.targetBranchCount === "number" && body.targetBranchCount > 0
        ? body.targetBranchCount
        : 10;
    const folderId = typeof body.folderId === "string" && body.folderId.length > 0
        ? body.folderId
        : undefined;
    const mode = parseMode(body.mode);
    const examFocus = mode === "exam" ? parseExamFocus(body.examFocus) ?? undefined : undefined;
    if (mode === "exam" && !examFocus) {
        return res.status(400).json({
            error: tr("期末考试模式必须提供有效的 examFocus（非空 outline 考点大纲）。"),
        });
    }
    const all = listMaterials(userId);
    const selected = all.filter((m) => materialIds.includes(m.id));
    const mats = selected.length > 0 ? selected : all;
    if (mats.length === 0) {
        return res.status(400).json({
            error: tr("Materials 不足，请先上传至少 1 份课程资料。"),
        });
    }
    const job = createMapJob(userId);
    const matPayload = mats.map((m) => ({
        id: m.id,
        title: m.title,
        rawText: m.rawText,
    }));
    // 后台执行，不阻塞响应
    void runMapJob(userId, job.id, matPayload, targetBranchCount, folderId, mode, examFocus);
    return res.status(202).json({ jobId: job.id, status: job.status });
});
// POST /api/maps/generate/pre-extract — exam 模式专用：AI 综合多来源识别考点
// 输入（三选一或多选）:
//   - materialIds?: string[]            复用已上传的 Materials
//   - files?: { filename, dataBase64 }[]  临时上传的考点文件（不入库 Materials）
//   - prompt?: string                   用户文字 Prompt（最高优先级）
// 输出: { suggestedKeyPoints, suggestedTypes, rationale }
mapsRouter.post("/generate/pre-extract", async (req, res) => {
    const userId = req.userId;
    const body = req.body ?? {};
    const materialIds: string[] = Array.isArray(body.materialIds)
        ? body.materialIds
        : [];
    const filesRaw = Array.isArray(body.files) ? body.files : [];
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const folderId = typeof body.folderId === "string" && body.folderId.trim()
        ? body.folderId.trim()
        : null;
    if (!isLlmAvailable()) {
        return res.status(503).json({
            error: tr("生成考点大纲需要配置可用的模型服务和 API Key。"),
        });
    }
    // 来源 1：已有 Materials（限定文件夹，若指定）
    const all = listMaterials(userId, folderId ?? undefined);
    const mats = all.filter((m) => materialIds.includes(m.id));
    // 来源 2：临时上传文件（写 tmp → extractFile → 清理）
    const uploadedFiles: {
        filename: string;
        text: string;
        warnings: string[];
    }[] = [];
    const fileErrors: {
        filename: string;
        error: string;
    }[] = [];
    for (const f of filesRaw) {
        if (!f || typeof f !== "object")
            continue;
        const filename = String(f.filename ?? "").trim();
        let dataB64 = String(f.dataBase64 ?? "").trim();
        if (!filename || !dataB64)
            continue;
        const prefixMatch = dataB64.match(/^data:[^;]+;base64,(.+)$/s);
        if (prefixMatch)
            dataB64 = prefixMatch[1];
        const approxBytes = Math.ceil(dataB64.length * 0.75);
        if (approxBytes > 50 * 1024 * 1024) {
            fileErrors.push({ filename, error: tr("文件过大（>50MB）") });
            continue;
        }
        const ext = extname(filename).toLowerCase();
        const workDir = mkdtempSync(join(tmpdir(), "exam-focus-"));
        const tmpPath = join(workDir, `upload${ext || ""}`);
        try {
            writeFileSync(tmpPath, Buffer.from(dataB64, "base64"));
            const result = await extractFile(tmpPath);
            if (result.chars === 0) {
                fileErrors.push({
                    filename,
                    error: tr("文件无可识别文本（可能是纯图片文档且 GLM-5.3-Flash 多模态不可用）"),
                });
            }
            else {
                uploadedFiles.push({
                    filename,
                    text: result.text,
                    warnings: result.warnings ?? [],
                });
                // 考点文件存入 DB（归到目标文件夹）
                if (folderId) {
                    const now = new Date().toISOString();
                    const mat: Material = {
                        id: `mat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        title: stripExt(filename),
                        type: result.type as MaterialType,
                        rawText: result.text,
                        chunks: [{ id: `chk_${Date.now()}`, materialId: "", text: result.text.slice(0, 4000) }],
                        folderId,
                        createdAt: now,
                        updatedAt: now,
                    };
                    mat.chunks[0].materialId = mat.id;
                    insertMaterial(userId, mat);
                }
            }
        }
        catch (e) {
            fileErrors.push({
                filename,
                error: e instanceof Error ? e.message : String(e),
            });
        }
        finally {
            rmSync(workDir, { recursive: true, force: true });
        }
    }
    // 至少需要一种来源
    if (mats.length === 0 &&
        uploadedFiles.length === 0 &&
        !prompt) {
        return res.status(400).json({
            error: tr("请至少提供一种来源：用户 Prompt、上传考点文件，或选择已有 Materials。"),
        });
    }
    try {
        const raw = await llmClient.completeJson(EXAM_FOCUS_EXTRACT_PROMPT, buildExamFocusExtractUserPrompt({
            prompt: prompt || undefined,
            uploadedFiles: uploadedFiles.map((f) => ({
                filename: f.filename,
                text: f.text,
            })),
            materials: mats.map((m) => ({ title: m.title, rawText: m.rawText })),
        }));
        if (!raw || typeof raw !== "object") {
            return res.status(502).json({ error: tr("LLM 返回非法。") });
        }
        const o = raw as Record<string, unknown>;
        const suggestedOutline = typeof o.suggestedOutline === "string" ? o.suggestedOutline.trim() : "";
        const typesRaw = Array.isArray(o.suggestedTypes) ? o.suggestedTypes : [];
        const suggestedTypes: {
            type: QuestionType;
            count: number;
        }[] = [];
        for (const t of typesRaw) {
            if (!t || typeof t !== "object")
                continue;
            const tt = t as Record<string, unknown>;
            const type = tt.type as QuestionType;
            if (!VALID_QTYPES.includes(type))
                continue;
            const count = typeof tt.count === "number" && tt.count > 0 ? Math.floor(tt.count) : 0;
            if (count > 0)
                suggestedTypes.push({ type, count });
        }
        const rationale = typeof o.rationale === "string" ? o.rationale.trim() : undefined;
        // 保存考点大纲为 Material（归到目标文件夹）
        if (folderId && suggestedOutline) {
            const now = new Date().toISOString();
            const outlineId = `mat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            const outlineMat: Material = {
                id: outlineId,
                title: tr("考点大纲 · {0}", [suggestedOutline.slice(0, 40)]),
                type: "markdown",
                rawText: [
                    tr("# 考点大纲"),
                    ``,
                    suggestedOutline,
                    ``,
                    tr("# 题型建议"),
                    ...suggestedTypes.map((t) => tr("- {0}: {1} 道", [t.type, t.count])),
                    ``,
                    rationale ? tr("# 分析理由\n\n{0}", [rationale]) : "",
                ].join("\n"),
                chunks: [{ id: `chk_${outlineId}`, materialId: outlineId, text: suggestedOutline.slice(0, 4000) }],
                folderId,
                createdAt: now,
                updatedAt: now,
            };
            insertMaterial(userId, outlineMat);
        }
        const suggestion: ExamFocusSuggestion = {
            suggestedOutline,
            suggestedTypes,
            rationale,
        };
        return res.json({
            ...suggestion,
            // 附带提取元信息（前端可展示文件处理警告）
            meta: {
                filesProcessed: uploadedFiles.length,
                filesFailed: fileErrors.length,
                fileErrors,
                fileWarnings: uploadedFiles.flatMap((f) => f.warnings.map((w) => `${f.filename}: ${w}`)),
                materialsUsed: mats.length,
                promptProvided: !!prompt,
            },
        });
    }
    catch (e) {
        return res.status(502).json({
            error: tr("LLM 调用失败：{0}", [e instanceof Error ? e.message : String(e)]),
        });
    }
});
// GET /api/maps/jobs/:jobId — 轮询任务状态
mapsRouter.get("/jobs/:jobId", (req, res) => {
    const job = getMapJob(req.userId, req.params.jobId);
    if (!job)
        return res.status(404).json({ error: "job not found" });
    res.json(job);
});
// 后台执行 LLM 抽取，完成后写入 job + 持久化（绑定到 folderId）
async function runMapJob(userId: string, jobId: string, materials: {
    id: string;
    title: string;
    rawText: string;
}[], targetBranchCount: number, folderId: string | undefined, mode: MapMode, examFocus: ExamFocus | undefined): Promise<void> {
    const job = getMapJob(userId, jobId);
    if (!job)
        return;
    try {
        if (!isLlmAvailable()) {
            // exam 模式无 mock 降级路径
            if (mode === "exam" || getLanguage() === "en") {
                job.status = "error";
                job.error = tr("生成学习地图需要配置可用的模型服务和 API Key。");
                job.updatedAt = new Date().toISOString();
                return;
            }
            job.status = "done";
            job.map = getThinkingMap(userId) ?? undefined;
            job.note = tr("BIGMODEL_API_KEY 未配置，未调用 LLM，返回最近一份 Thinking Map。");
            job.updatedAt = new Date().toISOString();
            return;
        }
        updateMapJobProgress(userId, jobId, {
            stage: tr("阶段 1/2 · 读取 {0} 份课程资料{1}", [materials.length, mode === "exam" ? tr("（期末模式）") : ""]),
        });
        // ===== Stage 1：候选生成 =====
        const candidateMap = materials.length > 5
            ? await extractThinkingMapBatched(materials, {
                targetBranchCount,
                batchSize: 5,
                mode,
                examFocus,
                onBatchProgress: (cur, totalBatches, titles) => {
                    updateMapJobProgress(userId, jobId, {
                        stage: tr("阶段 1/2 · 生成候选（批 {0}/{1}：{2}{3}）", [cur, totalBatches, titles[0] ?? "", titles.length > 1 ? tr(" 等") : ""]),
                        current: cur,
                        total: totalBatches,
                    });
                },
            })
            : await extractThinkingMap(materials, targetBranchCount, {
                mode,
                examFocus,
            });
        updateMapJobProgress(userId, jobId, {
            stage: tr("阶段 1/2 · 候选生成完成（{0} 个候选）", [candidateMap.branches.length]),
            current: 1,
            total: 1,
        });
        // ===== Stage 2：批判过滤与去重 =====
        updateMapJobProgress(userId, jobId, {
            stage: tr("阶段 2/2 · 批判筛选 {0} 个候选中…", [candidateMap.branches.length]),
            current: 0,
            total: 1,
        });
        const map = await filterAndMergeCandidates(candidateMap.branches, { title: candidateMap.title, description: candidateMap.description }, materials, {
            mode,
            outline: mode === "exam" ? examFocus?.outline : undefined,
            onProgress: () => {
                updateMapJobProgress(userId, jobId, {
                    stage: tr("阶段 2/2 · Black Dog 正在审视每个候选的必要性与重叠度{0}…", [mode === "exam" ? tr("（含考点对齐度）") : ""]),
                    current: 0,
                    total: 1,
                });
            },
        });
        updateMapJobProgress(userId, jobId, {
            stage: tr("阶段 2/2 · 筛选完成，保留 {0} 个核心模型", [map.branches.length]),
            current: 1,
            total: 1,
        });
        // 绑定到目标文件夹（若指定）+ 模式 + 考点（exam 模式）
        if (folderId)
            map.folderId = folderId;
        if (mode === "exam") {
            map.mode = "exam";
            map.examFocus = examFocus;
        }
        saveThinkingMap(userId, map);
        job.status = "done";
        job.map = map;
        job.progress = { stage: tr("完成"), current: 1, total: 1 };
        job.updatedAt = new Date().toISOString();
    }
    catch (e) {
        // plan §13.1: LLM 失败 → 降级返回最近一份 map（exam 模式直接报错）
        if (mode === "exam" || getLanguage() === "en") {
            job.status = "error";
            job.error = tr("地图生成失败：{0}", [e instanceof Error ? e.message : String(e)]);
            job.updatedAt = new Date().toISOString();
            return;
        }
        job.status = "done";
        job.map = getThinkingMap(userId) ?? undefined;
        job.note = tr("LLM 抽取失败：{0}。返回最近一份 Thinking Map。", [e instanceof Error ? e.message : String(e)]);
        job.updatedAt = new Date().toISOString();
    }
}
// DELETE /api/maps/:id — 删除一份 map（同时丢失其分支历史追溯）
mapsRouter.delete("/:id", (req, res) => {
    const map = getMap(req.userId, req.params.id);
    if (!map)
        return res.status(404).json({ error: "map not found" });
    deleteMap(req.userId, req.params.id);
    res.status(204).end();
});
// PATCH /api/maps/:id — 改名 / 移动到文件夹
// body: { title?: string, folderId?: string | null }
mapsRouter.patch("/:id", (req, res) => {
    const map = getMap(req.userId, req.params.id);
    if (!map)
        return res.status(404).json({ error: "map not found" });
    const body = req.body ?? {};
    if (typeof body.title === "string" && body.title.trim()) {
        renameMap(req.userId, req.params.id, body.title.trim());
    }
    if (body.folderId !== undefined) {
        // null / "" = 移到未分类
        const fid = body.folderId === null || body.folderId === "" ? null : String(body.folderId);
        moveMap(req.userId, req.params.id, fid);
    }
    res.json(getMap(req.userId, req.params.id));
});
mapsRouter.put("/:mapId/branches/:branchId", (req, res) => {
    const userId = req.userId;
    const { mapId, branchId } = req.params;
    const map = getMap(userId, mapId);
    if (!map)
        return res.status(404).json({ error: "map not found" });
    const branch = map.branches.find((b) => b.id === branchId);
    if (!branch)
        return res.status(404).json({ error: "branch not found" });
    updateBranch(userId, branchId, req.body);
    const updated = { ...branch, ...req.body, id: branchId } as typeof branch;
    res.json(updated);
});
