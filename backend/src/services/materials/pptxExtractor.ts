// =====================================================
// PPTX 文本提取（零依赖）
//  - PPTX 本质是 zip，含 ppt/slides/slideN.xml
//  - 用跨平台 unzipFile 解压，正则提取 <a:t>...</a:t> 文本
//  - 按幻灯片拼接，过滤明显噪声（占位符 ID 等）
//  - Windows 上自动回退到 PowerShell System.IO.Compression
// =====================================================
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { extname, join } from "path";
import { visionClient } from "../llm/visionClient";
import { extractImageText } from "./imageExtractor";
import { unzipFile } from "./unzip";

export interface ExtractedSlide {
  index: number;
  text: string;
}

export interface PptxExtractResult {
  /** 全文（按 slide 分段，slide 间用空行分隔） */
  text: string;
  /** 每张幻灯片的文本 */
  slides: ExtractedSlide[];
  /** 幻灯片数量 */
  slideCount: number;
}

/**
 * 从 PPTX 文件提取文本。
 * 失败抛错；调用方负责 try/catch + 用户提示。
 */
export function extractPptxText(filePath: string): PptxExtractResult {
  if (!existsSync(filePath)) {
    throw new Error(`PPTX 文件不存在: ${filePath}`);
  }
  const workDir = mkdtempSync(join(tmpdir(), "pptx-"));
  try {
    // 跨平台解压：优先用 glob 仅提取 slide XML；若失败则全量解压
    try {
      unzipFile(filePath, workDir, { glob: "ppt/slides/*.xml" });
    } catch {
      unzipFile(filePath, workDir);
    }

    const slidesDir = join(workDir, "ppt", "slides");
    if (!existsSync(slidesDir)) {
      throw new Error("PPTX 内无 ppt/slides 目录，可能不是合法的 PowerPoint 文件");
    }

    const slideFiles = readdirSync(slidesDir)
      .filter((f) => /^slide\d+\.xml$/.test(f))
      .sort((a, b) => {
        const na = parseInt(a.replace(/\D/g, ""), 10);
        const nb = parseInt(b.replace(/\D/g, ""), 10);
        return na - nb;
      });

    const slides: ExtractedSlide[] = slideFiles.map((f, i) => {
      const xml = readFileSync(join(slidesDir, f), "utf8");
      return { index: i + 1, text: extractTextFromSlideXml(xml) };
    });

    return {
      text: slides.map((s) => s.text).join("\n\n"),
      slides,
      slideCount: slides.length,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

/** 从单张幻灯片 XML 提取所有 <a:t> 文本，按段落（<a:p>）分组 */
function extractTextFromSlideXml(xml: string): string {
  // 按段落 <a:p>...</a:p> 切分
  const paragraphs = xml.match(/<a:p\b[\s\S]*?<\/a:p>/g) ?? [xml];
  const lines: string[] = [];
  for (const p of paragraphs) {
    // 提取段落内所有 <a:t>...</a:t>
    const ts = p.match(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g) ?? [];
    const line = ts
      .map((t) => t.replace(/<a:t\b[^>]*>/, "").replace(/<\/a:t>/, ""))
      .map(decodeXmlEntities)
      .join("")
      .trim();
    if (line) lines.push(line);
  }
  return lines.join("\n");
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

// =====================================================
// 图片型 PPT OCR（方案 A）
//  - 纯贴图课件：XML 无文字 → 解出 ppt/media 图片 → 逐张 GLM-5.3-Flash 多模态识别
//  - 通过 ppt/slides/_rels/slideN.xml.rels 把图片按 slide 排序合并
//  - 同一张图被多页引用只 OCR 一次，附在首个引用页
// =====================================================
const SUPPORTED_MEDIA_EXT = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tiff", ".tif",
]);

export interface PptxOcrResult {
  text: string;
  slides: ExtractedSlide[];
  slideCount: number;
  /** 实际 OCR 的不同图片数 */
  ocrImageCount: number;
  /** true = GLM 多模态不可用，已跳过 OCR，只返回 XML 文本 */
  ocrSkipped: boolean;
}

/**
 * 提取 PPTX 全部文字：XML 文本 + 内嵌图片 OCR（GLM-5.3-Flash）。
 * GLM 多模态不可用时降级为仅 XML 文本（ocrSkipped=true）。
 */
export async function extractPptxWithOcr(filePath: string): Promise<PptxOcrResult> {
  if (!existsSync(filePath)) {
    throw new Error(`PPTX 文件不存在: ${filePath}`);
  }
  const workDir = mkdtempSync(join(tmpdir(), "pptx-"));
  try {
    // 解压整个包（slides + rels + media）
    unzipFile(filePath, workDir);

    const slidesDir = join(workDir, "ppt", "slides");
    const relsDir = join(slidesDir, "_rels");
    const mediaDir = join(workDir, "ppt", "media");
    if (!existsSync(slidesDir)) {
      throw new Error("PPTX 内无 ppt/slides 目录，可能不是合法的 PowerPoint 文件");
    }
    const hasMedia = existsSync(mediaDir);

    const slideFiles = readdirSync(slidesDir)
      .filter((f) => /^slide\d+\.xml$/.test(f))
      .sort((a, b) => parseInt(a.replace(/\D/g, ""), 10) - parseInt(b.replace(/\D/g, ""), 10));

    // 1. 每页：XML 文本 + 该页引用的图片（按 slide 顺序）
    const slideXmlTexts: string[] = [];
    const slideImageAbs: string[][] = [];
    for (const f of slideFiles) {
      const xml = readFileSync(join(slidesDir, f), "utf8");
      slideXmlTexts.push(extractTextFromSlideXml(xml));
      slideImageAbs.push(
        hasMedia && existsSync(relsDir)
          ? imagesForSlide(join(slidesDir, f), join(relsDir, `${f}.rels`), workDir)
          : [],
      );
    }

    // 2. 去重：全包唯一图片（首次出现顺序）
    const uniqueImages: string[] = [];
    const seen = new Set<string>();
    for (const imgs of slideImageAbs)
      for (const p of imgs) if (!seen.has(p)) { seen.add(p); uniqueImages.push(p); }

    // 3. OCR（并发 4）；GLM 多模态不可用则跳过
    const ocrByPath = new Map<string, string>();
    let ocrSkipped = false;
    if (!visionClient.isAvailable()) {
      ocrSkipped = true;
    } else if (uniqueImages.length > 0) {
      const texts = await mapLimit(uniqueImages, 4, async (p) => {
        try {
          return await extractImageText(p);
        } catch (e) {
          return `[图片 OCR 失败: ${e instanceof Error ? e.message : String(e)}]`;
        }
      });
      uniqueImages.forEach((p, i) => ocrByPath.set(p, texts[i] ?? ""));
    }

    // 4. 按 slide 装配：XML 文本 + 每页图片 OCR（每张图仅附在首次引用页）
    const usedGlobal = new Set<string>();
    const slides: ExtractedSlide[] = slideXmlTexts.map((xmlText, i) => {
      const parts: string[] = [];
      if (xmlText.trim()) parts.push(xmlText.trim());
      for (const p of slideImageAbs[i]) {
        if (usedGlobal.has(p)) continue;
        usedGlobal.add(p);
        const t = ocrByPath.get(p);
        if (t && t.trim()) parts.push(`--- 幻灯片图片内容 ---\n${t.trim()}`);
      }
      return { index: i + 1, text: parts.join("\n\n") };
    });

    return {
      text: slides.map((s) => s.text).join("\n\n"),
      slides,
      slideCount: slides.length,
      ocrImageCount: uniqueImages.length,
      ocrSkipped,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

/** 解析单页 slide 引用的图片（返回 workDir 内的绝对路径，去重，跳过不支持格式） */
function imagesForSlide(
  slideXmlPath: string,
  relsPath: string,
  workDir: string,
): string[] {
  if (!existsSync(relsPath) || !existsSync(slideXmlPath)) return [];
  const relMap = parseSlideRels(readFileSync(relsPath, "utf8")); // rId -> "ppt/media/x.png"
  const rIds = extractImageRIds(readFileSync(slideXmlPath, "utf8"));
  const out: string[] = [];
  const localSeen = new Set<string>();
  for (const id of rIds) {
    const zipPath = relMap.get(id);
    if (!zipPath) continue;
    const abs = join(workDir, zipPath);
    if (!existsSync(abs) || !isSupportedMediaExt(abs) || localSeen.has(abs)) continue;
    localSeen.add(abs);
    out.push(abs);
  }
  return out;
}

/** 解析 .rels：rId → 归一化 zip 内路径（如 ppt/media/image3.png） */
function parseSlideRels(relsXml: string): Map<string, string> {
  const map = new Map<string, string>();
  const rels = relsXml.match(/<Relationship\b[^>]*?\/>/g) ?? [];
  for (const rel of rels) {
    const idM = rel.match(/Id="([^"]+)"/);
    const tgtM = rel.match(/Target="([^"]+)"/);
    if (!idM || !tgtM) continue;
    // Target 形如 "../media/image3.png"（相对 slides 目录）→ 归一化到 "ppt/media/image3.png"
    const normalized = tgtM[1]
      .replace(/\\/g, "/")
      .replace(/^(\.\.\/)+/, ""); // media/image3.png
    map.set(idM[1], `ppt/${normalized}`);
  }
  return map;
}

/** 从 slide XML 提取所有图片关系 id（r:embed / r:link） */
function extractImageRIds(slideXml: string): string[] {
  const ids = new Set<string>();
  const re = /r:(?:embed|link)="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(slideXml)) !== null) ids.add(m[1]);
  return [...ids];
}

function isSupportedMediaExt(p: string): boolean {
  return SUPPORTED_MEDIA_EXT.has(extname(p).toLowerCase());
}

/** 并发限制执行 */
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );
  return results;
}
