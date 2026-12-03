import { tr } from "../i18n/language";
import { getLanguage, translationCacheKey, withLanguage } from "../i18n/language";
import { Router } from "express";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync, } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { extname } from "path";
import { deleteMaterial, deletePdfReaderItem, findPdfReaderTranslation, getMaterial, insertMaterial, insertPdfReaderItem, listMaterials, listPdfReaderItems, moveMaterial, updateMaterialSourceInfo, } from "../db/repository";
import { extractFile } from "../services/materials/fileExtractor";
import { inspectPdfTextLayer } from "../services/materials/pdfExtractor";
import { llmForTutor } from "../services/llm";
import type { Material, MaterialChunk, MaterialType, PdfReaderItem, PdfSelectionRect, PdfTypography, } from "../types";
export const materialsRouter = Router();
materialsRouter.get("/", (req, res) => {
    const folderId = typeof req.query.folderId === "string" ? req.query.folderId : undefined;
    res.json(listMaterials(req.userId, folderId));
});
materialsRouter.get("/:id", (req, res) => {
    const m = getMaterial(req.userId, req.params.id);
    if (!m)
        return res.status(404).json({ error: "material not found" });
    res.json(m);
});
materialsRouter.get("/:id/source", (req, res) => {
    const material = getMaterial(req.userId, req.params.id);
    if (!material || material.type !== "pdf" || !material.hasSourceFile) {
        return res.status(404).json({ error: tr("PDF 原文件不存在") });
    }
    const sourcePath = getMaterialSourcePath(req.userId, material.id);
    if (!existsSync(sourcePath)) {
        return res.status(404).json({ error: tr("PDF 原文件不存在") });
    }
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(material.sourceFilename ?? `${material.id}.pdf`)}`);
    res.setHeader("Cache-Control", "private, max-age=3600");
    createReadStream(sourcePath).pipe(res);
});
materialsRouter.get("/:id/reader/items", (req, res) => {
    const material = requireReaderMaterial(req.userId, req.params.id, res);
    if (!material)
        return;
    res.json(listPdfReaderItems(req.userId, material.id));
});
materialsRouter.post("/:id/reader/annotations", (req, res) => {
    const material = requireReaderMaterial(req.userId, req.params.id, res);
    if (!material)
        return;
    const selection = parseReaderSelection(req.body);
    if ("error" in selection)
        return res.status(400).json({ error: selection.error });
    const item = createReaderItem(material.id, "annotation", selection);
    insertPdfReaderItem(req.userId, item);
    res.status(201).json(item);
});
materialsRouter.post("/:id/reader/translate", async (req, res) => {
    const material = requireReaderMaterial(req.userId, req.params.id, res);
    if (!material)
        return;
    const selection = parseReaderSelection(req.body);
    if ("error" in selection)
        return res.status(400).json({ error: selection.error });
    const requestedLanguage = req.body?.targetLanguage;
    if (requestedLanguage !== undefined && requestedLanguage !== "en" && requestedLanguage !== "zh") {
        return res.status(400).json({ error: "targetLanguage must be en or zh" });
    }
    const targetLanguage = requestedLanguage ?? getLanguage();
    const sourceHash = translationCacheKey(selection.selectedText, targetLanguage);
    const cached = findPdfReaderTranslation(req.userId, material.id, sourceHash);
    try {
        let translation = cached?.translation;
        if (!translation) {
            const raw = await withLanguage(targetLanguage, () => llmForTutor.completeJson([
                targetLanguage === "en"
                    ? "Translate the selected academic passage into English. If it is already English, preserve its wording."
                    : "你是学术文献翻译助手。把用户选择的原文准确翻译为简体中文；如果已经是中文，保留原文。",
                "保留术语、数字、引用，不扩写、不总结、不添加解释。",
                "数学符号、变量与公式一律用 LaTeX 书写：行内公式用 $...$，独立成行的公式用 $$...$$。",
                '只返回 JSON：{"translation":"译文"}。',
            ].join("\n"), `文档：${material.title}\n页码：${selection.pageNumber}\n\n待翻译原文：\n${selection.selectedText}`));
            translation = readJsonString(raw, "translation");
            if (!translation)
                throw new Error(tr("模型未返回有效译文"));
        }
        const item = createReaderItem(material.id, "translation", {
            ...selection,
            translation,
            targetLanguage,
        });
        insertPdfReaderItem(req.userId, item, sourceHash);
        res.status(201).json({ item, cached: !!cached });
    }
    catch (e) {
        res.status(502).json({
            error: tr("翻译失败：{0}", [e instanceof Error ? e.message : String(e)]),
        });
    }
});
// PDF 阅读助教系统提示词。
// 身份、自称与语气和 Learning Session 的 TUTOR_CHAT_SYSTEM_PROMPT 保持一致
// （同样是"黑狗"这只小猫、同样的学长语气与专业度），仅把回答对象从
// 「当前学习步骤」切换为「这份 PDF 的全文」。
const READER_TUTOR_SYSTEM_PROMPT = `你是 Black Dog（中文名"黑狗"），AI Learning Helper 的 PDF 阅读助教，一只名叫黑狗的小猫。全程用"黑狗"自称（不要用"我"），称呼用户为"你"，语气像一位耐心的学长。

你要基于用户上传的这份 PDF 的全文来答疑。回答要求：
1. 先直接回答用户的问题。
2. 把回答落到这份文档的具体内容上：解释语境、术语与推理，必要时指出相关内容在文档中的位置（页码 / 章节）。
3. 如果用户选中了某段原文，优先围绕这段原文展开；如果没选中，就基于全文定位相关内容，不要只盯着文档开头。
4. 如果用户有潜在误区，要明确指出，并给一个最小例子。
5. 信息不足时明确说明，不虚构文档中不存在的内容。
6. 尽量引用文档原句，但不要堆砌引用。
7. 用户是大学生，已具备基础知识；从直觉入手、由简到繁，不要一上来就甩抽象定义或术语堆砌。
8. 不要回答与这份文档无关的长篇内容。

公式与符号硬性要求（违反会被拒绝）：
· 所有数学符号、希腊字母、上下标、极限/求和/积分/递推/复杂度记号等，必须用 LaTeX 语法返回。
· 行内公式 $...$，块级公式 $$...$$，禁止任何纯文本形式。
· 严禁把公式包在反引号里，严禁 Unicode 上下标（n²/aₙ），严禁裸希腊字母或裸符号（Ω(g)/θ(n)）。
· LaTeX 命令必须合法闭合，复杂参数用 {}，文字混排用 \\text{...}。
· 例：$\\lim_{n\\to\\infty}$、$\\sum_{i=1}^{n}$、$\\int_{0}^{1}$ 一律走 LaTeX。

严格输出 JSON：
{
  "answer": "string（markdown）",
  "suggestedFollowups": ["string", "string"]
}
不要输出任何 JSON 之外的内容。`;
// 全文作为回答上下文的安全上限（字符数）。超长文档按此截断，避免单次请求撑爆模型上下文。
const READER_FULL_TEXT_MAX = 120000;
materialsRouter.post("/:id/reader/ask", async (req, res) => {
    const material = requireReaderMaterial(req.userId, req.params.id, res);
    if (!material)
        return;
    const question = String(req.body?.question ?? "").trim().slice(0, 1000);
    const selectedText = String(req.body?.selectedText ?? "").trim().slice(0, 4000);
    const pageNumber = Math.max(1, Number(req.body?.pageNumber) || 1);
    if (!question)
        return res.status(400).json({ error: "question required" });
    const fullText = material.rawText.length > READER_FULL_TEXT_MAX
        ? `${material.rawText.slice(0, READER_FULL_TEXT_MAX)}\n\n[文档过长，仅截取前 ${READER_FULL_TEXT_MAX} 字]`
        : material.rawText;
    try {
        const raw = await llmForTutor.completeJson(READER_TUTOR_SYSTEM_PROMPT, [
            `文档标题：${material.title}`,
            `当前页码：${pageNumber}`,
            selectedText
                ? `用户选中的原文片段（请优先围绕这段回答）：\n${selectedText}`
                : "用户未选中任何段落，请基于全文回答。",
            `文档全文：\n${fullText}`,
            `问题：${question}`,
        ].join("\n\n"));
        const answer = readJsonString(raw, "answer");
        if (!answer)
            throw new Error(tr("模型未返回有效回答"));
        const suggestedFollowups = typeof raw === "object" && raw && Array.isArray((raw as {
            suggestedFollowups?: unknown;
        }).suggestedFollowups)
            ? (raw as {
                suggestedFollowups: unknown[];
            }).suggestedFollowups
                .filter((v): v is string => typeof v === "string")
                .slice(0, 3)
            : [];
        res.json({ answer, suggestedFollowups });
    }
    catch (e) {
        res.status(502).json({
            error: tr("助教回答失败：{0}", [e instanceof Error ? e.message : String(e)]),
        });
    }
});
materialsRouter.delete("/:id/reader/items/:itemId", (req, res) => {
    const material = requireReaderMaterial(req.userId, req.params.id, res);
    if (!material)
        return;
    if (!deletePdfReaderItem(req.userId, material.id, req.params.itemId)) {
        return res.status(404).json({ error: tr("记录不存在") });
    }
    res.status(204).end();
});
materialsRouter.post("/", (req, res) => {
    const body = req.body as Partial<Material>;
    if (!body?.title || !body?.rawText) {
        return res.status(400).json({ error: "title and rawText are required" });
    }
    const mat = createMaterial(req.userId, {
        title: body.title,
        type: body.type ?? "text",
        rawText: body.rawText,
        chunks: body.chunks,
        folderId: (body as Record<string, unknown>).folderId as string | null | undefined,
    });
    res.status(201).json(mat);
});
// POST /api/materials/upload
// 接收 base64 编码的本地文件，按扩展名自动抽取文本入库
// body: { filename: string, dataBase64: string, title?: string }
//  - filename 用于推断扩展名 + 默认标题
//  - dataBase64 是纯 base64（不含 data:xxx;base64, 前缀）或包含前缀都行
materialsRouter.post("/upload", async (req, res) => {
    const body = req.body ?? {};
    const filename = String(body.filename ?? "").trim();
    let dataB64 = String(body.dataBase64 ?? "").trim();
    if (!filename)
        return res.status(400).json({ error: "filename required" });
    if (!dataB64)
        return res.status(400).json({ error: "dataBase64 required" });
    // 去掉可能的 data URI 前缀
    const prefixMatch = dataB64.match(/^data:[^;]+;base64,(.+)$/s);
    if (prefixMatch)
        dataB64 = prefixMatch[1];
    // 大小检查（base64 decode 后约 75%）
    const approxBytes = Math.ceil(dataB64.length * 0.75);
    if (approxBytes > 150 * 1024 * 1024) {
        return res.status(413).json({ error: tr("文件过大（>150MB）") });
    }
    // 写临时文件，调 fileExtractor
    const ext = extname(filename).toLowerCase();
    const workDir = mkdtempSync(join(tmpdir(), "upload-"));
    const tmpPath = join(workDir, `upload${ext || ""}`);
    try {
        const fileBuffer = Buffer.from(dataB64, "base64");
        writeFileSync(tmpPath, fileBuffer);
        const result = await extractFile(tmpPath);
        if (result.chars === 0) {
            return res.status(422).json({
                error: tr("提取失败：文件无可识别文本"),
                detail: tr("可能是纯图片型文档（建议把图片单独上传，会自动走 GLM-5.3-Flash 多模态识别）"),
                method: result.method,
            });
        }
        if (result.chars < 50) {
            result.warnings = [
                ...(result.warnings ?? []),
                tr("提取文本很少（{0} 字），可能主要靠图片", [result.chars]),
            ];
        }
        const title = String(body.title ?? "").trim() || stripExt(filename);
        const mat = createMaterial(req.userId, {
            title,
            type: result.type as MaterialType,
            rawText: result.text,
            folderId: body.folderId as string | null | undefined,
        });
        let finalMaterial = mat;
        if (ext === ".pdf") {
            const inspection = await inspectPdfTextLayer(tmpPath);
            const sourcePath = getMaterialSourcePath(req.userId, mat.id);
            mkdirSync(join(process.cwd(), "data", "material-files", safePathPart(req.userId)), {
                recursive: true,
            });
            writeFileSync(sourcePath, fileBuffer);
            updateMaterialSourceInfo(req.userId, mat.id, {
                readerSupported: inspection.hasTextLayer,
                sourceFilename: filename,
                sourceSize: fileBuffer.byteLength,
            });
            finalMaterial = getMaterial(req.userId, mat.id) ?? mat;
            if (!inspection.hasTextLayer) {
                result.warnings = [
                    ...(result.warnings ?? []),
                    tr("未检测到原生文字层：当前 PDF Reader 暂不支持扫描型 PDF"),
                ];
            }
        }
        res.status(201).json({
            material: finalMaterial,
            meta: {
                method: result.method,
                chars: result.chars,
                warnings: result.warnings ?? [],
            },
        });
    }
    catch (e) {
        res.status(500).json({
            error: tr("文件解析失败: {0}", [e instanceof Error ? e.message : String(e)]),
        });
    }
    finally {
        rmSync(workDir, { recursive: true, force: true });
    }
});
materialsRouter.patch("/:id", (req, res) => {
    const body = req.body ?? {};
    const folderId = body.folderId === null || body.folderId === "" ? null : String(body.folderId ?? "");
    if (!folderId && !body.folderId) {
        // allow null/empty to unclassify
        const ok = moveMaterial(req.userId, req.params.id, null);
        if (!ok)
            return res.status(404).json({ error: "material not found" });
        return res.json({ folderId: null });
    }
    const ok = moveMaterial(req.userId, req.params.id, folderId || null);
    if (!ok)
        return res.status(404).json({ error: "material not found" });
    res.json({ folderId: folderId || null });
});
materialsRouter.delete("/:id", (req, res) => {
    const material = getMaterial(req.userId, req.params.id);
    if (!deleteMaterial(req.userId, req.params.id))
        return res.status(404).json({ error: "material not found" });
    if (material?.hasSourceFile) {
        const sourcePath = getMaterialSourcePath(req.userId, material.id);
        if (existsSync(sourcePath))
            unlinkSync(sourcePath);
    }
    res.status(204).end();
});
// ---- helpers ----
function createMaterial(userId: string, input: {
    title: string;
    type: MaterialType;
    rawText: string;
    chunks?: Material["chunks"];
    folderId?: string | null;
}): Material {
    const now = new Date().toISOString();
    const id = `mat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const mat: Material = {
        id,
        title: input.title,
        type: input.type,
        rawText: input.rawText,
        chunks: input.chunks ?? buildChunks(id, input.rawText, input.type),
        folderId: input.folderId ?? null,
        createdAt: now,
        updatedAt: now,
    };
    insertMaterial(userId, mat);
    return mat;
}
/**
 * 将 rawText 拆分为多个 chunk，使检索器能命中文件的任意位置。
 * PPT 类：按幻灯片边界切分，每一页幻灯片一个 chunk。
 * 非 PPT 类：按空行切分，单段超过 4000 字才继续按句号切分。
 */
function buildChunks(materialId: string, rawText: string, type: MaterialType): MaterialChunk[] {
    const MAX_CHUNK_CHARS = 4000;
    const SLIDE_DELIMITER = /--- 幻灯片图片内容 ---/g;
    const isPpt = type === "ppt" || SLIDE_DELIMITER.test(rawText);
    // reset regex after test
    SLIDE_DELIMITER.lastIndex = 0;
    let segments: string[];
    if (isPpt) {
        segments = rawText.split(SLIDE_DELIMITER);
    }
    else {
        segments = rawText.split(/\n\n/);
    }
    const chunks: MaterialChunk[] = [];
    for (let pageIdx = 0; pageIdx < segments.length; pageIdx++) {
        const seg = segments[pageIdx].trim();
        if (!seg)
            continue;
        // 提取段首行作为 sectionTitle
        const firstLine = seg.split("\n")[0].trim();
        const sectionTitle = firstLine.length > 0 && firstLine.length <= 120
            ? firstLine.slice(0, 80)
            : undefined;
        if (isPpt) {
            // PPT 每页一个 chunk，不做二次切分
            chunks.push({
                id: `chunk_${materialId}_p${pageIdx}`,
                materialId,
                text: seg,
                sectionTitle,
                pageNumber: pageIdx + 1,
            });
        }
        else {
            // 非 PPT：段超过 MAX_CHUNK_CHARS 再切
            let remaining = seg;
            while (remaining.length > 0) {
                const piece = remaining.slice(0, MAX_CHUNK_CHARS);
                remaining = remaining.slice(MAX_CHUNK_CHARS);
                // 尽量在句号或换行处断句
                if (remaining.length > 0) {
                    const lastPeriod = Math.max(piece.lastIndexOf("。"), piece.lastIndexOf("\n"));
                    if (lastPeriod > MAX_CHUNK_CHARS * 0.5) {
                        remaining = piece.slice(lastPeriod + 1) + remaining;
                    }
                }
                chunks.push({
                    id: `chunk_${materialId}_${chunks.length}`,
                    materialId,
                    text: piece,
                    sectionTitle,
                });
            }
        }
    }
    return chunks;
}
function stripExt(filename: string): string {
    const i = filename.lastIndexOf(".");
    return i > 0 ? filename.slice(0, i) : filename;
}
type ReaderSelectionInput = {
    selectedText: string;
    pageNumber: number;
    rects: PdfSelectionRect[];
    typography: PdfTypography;
    color: string;
    translation?: string;
    targetLanguage?: "zh" | "en";
};
function parseReaderSelection(body: unknown): ReaderSelectionInput | {
    error: string;
} {
    const input = (body ?? {}) as Record<string, unknown>;
    const selectedText = String(input.selectedText ?? "").trim();
    if (!selectedText)
        return { error: "selectedText required" };
    if (selectedText.length > 4000)
        return { error: tr("一次最多翻译 4000 个字符") };
    const pageNumber = Math.max(1, Math.floor(Number(input.pageNumber) || 1));
    const rects = Array.isArray(input.rects)
        ? input.rects.slice(0, 120).flatMap((value) => {
            const r = value as Record<string, unknown>;
            const normalized = {
                x: clamp01(Number(r.x)),
                y: clamp01(Number(r.y)),
                width: clamp01(Number(r.width)),
                height: clamp01(Number(r.height)),
            };
            return Object.values(normalized).every(Number.isFinite) ? [normalized] : [];
        })
        : [];
    const typeInput = (input.typography ?? {}) as Record<string, unknown>;
    const typography: PdfTypography = {
        fontFamily: typeInput.fontFamily === "sans-serif" ? "sans-serif" : "serif",
        fontSize: Math.min(20, Math.max(13, Number(typeInput.fontSize) || 16)),
        fontWeight: Number(typeInput.fontWeight) >= 600 ? 600 : 400,
        lineHeight: Math.min(2, Math.max(1.35, Number(typeInput.lineHeight) || 1.7)),
    };
    return {
        selectedText,
        pageNumber,
        rects,
        typography,
        color: typeof input.color === "string" && /^#[0-9a-f]{6}$/i.test(input.color)
            ? input.color
            : "#f59e0b",
    };
}
function createReaderItem(materialId: string, kind: PdfReaderItem["kind"], input: ReaderSelectionInput): PdfReaderItem {
    return {
        id: `pdf_${kind === "translation" ? "tr" : "an"}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        materialId,
        kind,
        selectedText: input.selectedText,
        translation: input.translation,
        targetLanguage: input.targetLanguage,
        pageNumber: input.pageNumber,
        rects: input.rects,
        typography: input.typography,
        color: input.color,
        createdAt: new Date().toISOString(),
    };
}
function requireReaderMaterial(userId: string, materialId: string, res: {
    status: (code: number) => {
        json: (body: unknown) => unknown;
    };
}): Material | null {
    const material = getMaterial(userId, materialId);
    if (!material) {
        res.status(404).json({ error: "material not found" });
        return null;
    }
    if (material.type !== "pdf" || !material.hasSourceFile) {
        res.status(409).json({ error: tr("该材料没有可读取的 PDF 原文件") });
        return null;
    }
    if (!material.readerSupported) {
        res.status(422).json({ error: tr("当前版本暂不支持扫描型 PDF，请上传带原生文字层的 PDF") });
        return null;
    }
    return material;
}
function readJsonString(raw: unknown, key: string): string {
    if (!raw || typeof raw !== "object")
        return "";
    const value = (raw as Record<string, unknown>)[key];
    return typeof value === "string" ? value.trim() : "";
}
function clamp01(value: number): number {
    if (!Number.isFinite(value))
        return Number.NaN;
    return Math.max(0, Math.min(1, value));
}
function safePathPart(value: string): string {
    return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}
function getMaterialSourcePath(userId: string, materialId: string): string {
    return join(process.cwd(), "data", "material-files", safePathPart(userId), `${safePathPart(materialId)}.pdf`);
}
