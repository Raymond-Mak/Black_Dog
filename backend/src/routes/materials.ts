import { Router } from "express";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { createHash } from "crypto";
import { tmpdir } from "os";
import { join } from "path";
import { extname } from "path";
import {
  deleteMaterial,
  deletePdfReaderItem,
  findPdfReaderTranslation,
  getMaterial,
  insertMaterial,
  insertPdfReaderItem,
  listMaterials,
  listPdfReaderItems,
  moveMaterial,
  updateMaterialSourceInfo,
} from "../db/repository";
import { extractFile } from "../services/materials/fileExtractor";
import { inspectPdfTextLayer } from "../services/materials/pdfExtractor";
import { llmForTutor } from "../services/llm";
import type {
  Material,
  MaterialChunk,
  MaterialType,
  PdfReaderItem,
  PdfSelectionRect,
  PdfTypography,
} from "../types";

export const materialsRouter = Router();

materialsRouter.get("/", (req, res) => {
  const folderId = typeof req.query.folderId === "string" ? req.query.folderId : undefined;
  res.json(listMaterials(req.userId, folderId));
});

materialsRouter.get("/:id", (req, res) => {
  const m = getMaterial(req.userId, req.params.id);
  if (!m) return res.status(404).json({ error: "material not found" });
  res.json(m);
});

materialsRouter.get("/:id/source", (req, res) => {
  const material = getMaterial(req.userId, req.params.id);
  if (!material || material.type !== "pdf" || !material.hasSourceFile) {
    return res.status(404).json({ error: "PDF 原文件不存在" });
  }
  const sourcePath = getMaterialSourcePath(req.userId, material.id);
  if (!existsSync(sourcePath)) {
    return res.status(404).json({ error: "PDF 原文件不存在" });
  }
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `inline; filename*=UTF-8''${encodeURIComponent(material.sourceFilename ?? `${material.id}.pdf`)}`,
  );
  res.setHeader("Cache-Control", "private, max-age=3600");
  createReadStream(sourcePath).pipe(res);
});

materialsRouter.get("/:id/reader/items", (req, res) => {
  const material = requireReaderMaterial(req.userId, req.params.id, res);
  if (!material) return;
  res.json(listPdfReaderItems(req.userId, material.id));
});

materialsRouter.post("/:id/reader/annotations", (req, res) => {
  const material = requireReaderMaterial(req.userId, req.params.id, res);
  if (!material) return;
  const selection = parseReaderSelection(req.body);
  if ("error" in selection) return res.status(400).json({ error: selection.error });

  const item = createReaderItem(material.id, "annotation", selection);
  insertPdfReaderItem(req.userId, item);
  res.status(201).json(item);
});

materialsRouter.post("/:id/reader/translate", async (req, res) => {
  const material = requireReaderMaterial(req.userId, req.params.id, res);
  if (!material) return;
  const selection = parseReaderSelection(req.body);
  if ("error" in selection) return res.status(400).json({ error: selection.error });

  const sourceHash = createHash("sha256")
    .update(selection.selectedText.trim())
    .digest("hex");
  const cached = findPdfReaderTranslation(req.userId, material.id, sourceHash);

  try {
    let translation = cached?.translation;
    if (!translation) {
      const raw = await llmForTutor.completeJson(
        [
          "你是学术文献翻译助手。把用户选择的英文原文准确翻译为简体中文。",
          "保留术语、数字、公式和引用，不扩写、不总结、不添加解释。",
          '只返回 JSON：{"translation":"译文"}。',
        ].join("\n"),
        `文档：${material.title}\n页码：${selection.pageNumber}\n\n待翻译原文：\n${selection.selectedText}`,
      );
      translation = readJsonString(raw, "translation");
      if (!translation) throw new Error("模型未返回有效译文");
    }

    const item = createReaderItem(material.id, "translation", {
      ...selection,
      translation,
    });
    insertPdfReaderItem(req.userId, item, sourceHash);
    res.status(201).json({ item, cached: !!cached });
  } catch (e) {
    res.status(502).json({
      error: `翻译失败：${e instanceof Error ? e.message : String(e)}`,
    });
  }
});

materialsRouter.post("/:id/reader/ask", async (req, res) => {
  const material = requireReaderMaterial(req.userId, req.params.id, res);
  if (!material) return;
  const question = String(req.body?.question ?? "").trim().slice(0, 1000);
  const selectedText = String(req.body?.selectedText ?? "").trim().slice(0, 4000);
  const pageNumber = Math.max(1, Number(req.body?.pageNumber) || 1);
  if (!question) return res.status(400).json({ error: "question required" });

  try {
    const raw = await llmForTutor.completeJson(
      [
        "你是 Black Dog 学术阅读助教。用简体中文回答，重点解释论文语境、术语与推理。",
        "只依据给出的原文片段；信息不足时明确说明，不虚构论文内容。",
        '只返回 JSON：{"answer":"回答","suggestedFollowups":["追问1","追问2"]}。',
      ].join("\n"),
      `文档：${material.title}\n页码：${pageNumber}\n原文片段：\n${selectedText || material.rawText.slice(0, 3000)}\n\n问题：${question}`,
    );
    const answer = readJsonString(raw, "answer");
    if (!answer) throw new Error("模型未返回有效回答");
    const suggestedFollowups =
      typeof raw === "object" && raw && Array.isArray((raw as { suggestedFollowups?: unknown }).suggestedFollowups)
        ? (raw as { suggestedFollowups: unknown[] }).suggestedFollowups
            .filter((v): v is string => typeof v === "string")
            .slice(0, 3)
        : [];
    res.json({ answer, suggestedFollowups });
  } catch (e) {
    res.status(502).json({
      error: `助教回答失败：${e instanceof Error ? e.message : String(e)}`,
    });
  }
});

materialsRouter.delete("/:id/reader/items/:itemId", (req, res) => {
  const material = requireReaderMaterial(req.userId, req.params.id, res);
  if (!material) return;
  if (!deletePdfReaderItem(req.userId, material.id, req.params.itemId)) {
    return res.status(404).json({ error: "记录不存在" });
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
  if (prefixMatch) dataB64 = prefixMatch[1];

  // 大小检查（base64 decode 后约 75%）
  const approxBytes = Math.ceil(dataB64.length * 0.75);
  if (approxBytes > 150 * 1024 * 1024) {
    return res.status(413).json({ error: "文件过大（>150MB）" });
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
        error: "提取失败：文件无可识别文本",
        detail: `可能是纯图片型文档（建议把图片单独上传，会自动走 GLM-5.3-Flash 多模态识别）`,
        method: result.method,
      });
    }
    if (result.chars < 50) {
      result.warnings = [
        ...(result.warnings ?? []),
        `提取文本很少（${result.chars} 字），可能主要靠图片`,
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
          "未检测到原生文字层：当前 PDF Reader 暂不支持扫描型 PDF",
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
  } catch (e) {
    res.status(500).json({
      error: `文件解析失败: ${e instanceof Error ? e.message : String(e)}`,
    });
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

materialsRouter.patch("/:id", (req, res) => {
  const body = req.body ?? {};
  const folderId = body.folderId === null || body.folderId === "" ? null : String(body.folderId ?? "");
  if (!folderId && !body.folderId) {
    // allow null/empty to unclassify
    const ok = moveMaterial(req.userId, req.params.id, null);
    if (!ok) return res.status(404).json({ error: "material not found" });
    return res.json({ folderId: null });
  }
  const ok = moveMaterial(req.userId, req.params.id, folderId || null);
  if (!ok) return res.status(404).json({ error: "material not found" });
  res.json({ folderId: folderId || null });
});

materialsRouter.delete("/:id", (req, res) => {
  const material = getMaterial(req.userId, req.params.id);
  if (!deleteMaterial(req.userId, req.params.id))
    return res.status(404).json({ error: "material not found" });
  if (material?.hasSourceFile) {
    const sourcePath = getMaterialSourcePath(req.userId, material.id);
    if (existsSync(sourcePath)) unlinkSync(sourcePath);
  }
  res.status(204).end();
});

// ---- helpers ----
function createMaterial(
  userId: string,
  input: {
    title: string;
    type: MaterialType;
    rawText: string;
    chunks?: Material["chunks"];
    folderId?: string | null;
  },
): Material {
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
function buildChunks(
  materialId: string,
  rawText: string,
  type: MaterialType,
): MaterialChunk[] {
  const MAX_CHUNK_CHARS = 4000;
  const SLIDE_DELIMITER = /--- 幻灯片图片内容 ---/g;
  const isPpt = type === "ppt" || SLIDE_DELIMITER.test(rawText);
  // reset regex after test
  SLIDE_DELIMITER.lastIndex = 0;

  let segments: string[];
  if (isPpt) {
    segments = rawText.split(SLIDE_DELIMITER);
  } else {
    segments = rawText.split(/\n\n/);
  }

  const chunks: MaterialChunk[] = [];

  for (let pageIdx = 0; pageIdx < segments.length; pageIdx++) {
    const seg = segments[pageIdx].trim();
    if (!seg) continue;

    // 提取段首行作为 sectionTitle
    const firstLine = seg.split("\n")[0].trim();
    const sectionTitle =
      firstLine.length > 0 && firstLine.length <= 120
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
    } else {
      // 非 PPT：段超过 MAX_CHUNK_CHARS 再切
      let remaining = seg;
      while (remaining.length > 0) {
        const piece = remaining.slice(0, MAX_CHUNK_CHARS);
        remaining = remaining.slice(MAX_CHUNK_CHARS);

        // 尽量在句号或换行处断句
        if (remaining.length > 0) {
          const lastPeriod = Math.max(
            piece.lastIndexOf("。"),
            piece.lastIndexOf("\n"),
          );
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
};

function parseReaderSelection(body: unknown): ReaderSelectionInput | { error: string } {
  const input = (body ?? {}) as Record<string, unknown>;
  const selectedText = String(input.selectedText ?? "").trim();
  if (!selectedText) return { error: "selectedText required" };
  if (selectedText.length > 4000) return { error: "一次最多翻译 4000 个字符" };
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

function createReaderItem(
  materialId: string,
  kind: PdfReaderItem["kind"],
  input: ReaderSelectionInput,
): PdfReaderItem {
  return {
    id: `pdf_${kind === "translation" ? "tr" : "an"}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    materialId,
    kind,
    selectedText: input.selectedText,
    translation: input.translation,
    pageNumber: input.pageNumber,
    rects: input.rects,
    typography: input.typography,
    color: input.color,
    createdAt: new Date().toISOString(),
  };
}

function requireReaderMaterial(
  userId: string,
  materialId: string,
  res: { status: (code: number) => { json: (body: unknown) => unknown } },
): Material | null {
  const material = getMaterial(userId, materialId);
  if (!material) {
    res.status(404).json({ error: "material not found" });
    return null;
  }
  if (material.type !== "pdf" || !material.hasSourceFile) {
    res.status(409).json({ error: "该材料没有可读取的 PDF 原文件" });
    return null;
  }
  if (!material.readerSupported) {
    res.status(422).json({ error: "当前版本暂不支持扫描型 PDF，请上传带原生文字层的 PDF" });
    return null;
  }
  return material;
}

function readJsonString(raw: unknown, key: string): string {
  if (!raw || typeof raw !== "object") return "";
  const value = (raw as Record<string, unknown>)[key];
  return typeof value === "string" ? value.trim() : "";
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return Number.NaN;
  return Math.max(0, Math.min(1, value));
}

function safePathPart(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function getMaterialSourcePath(userId: string, materialId: string): string {
  return join(
    process.cwd(),
    "data",
    "material-files",
    safePathPart(userId),
    `${safePathPart(materialId)}.pdf`,
  );
}
