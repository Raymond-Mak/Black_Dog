// =====================================================
// .pdf 文本提取（多路径，按可用性自动降级）
//
//  路径 A (最佳): pdftotext (poppler)
//    - 文字版 PDF 直接抽全文，秒级、零 LLM 成本
//
//  路径 B (跨平台兜底): pdfjs-dist (Mozilla)
//    - 纯 JS，Windows/macOS/Linux 均可用，无需安装系统工具
//    - 作为 pdftotext 不可用时的文本提取回退
//
//  路径 C (扫描版兜底): pdftoppm (poppler) → GLM-5.3-Flash
//    - 扫描版 PDF pdftotext/pdfjs 会返回空 → 渲染所有页为 PNG → 分批送 GLM 视觉模型
//    - 用 pdfinfo 先看页数，超过 maxVisionPages 只取前 N 页
//
//  路径 D (macOS 单页兜底): sips (macOS) → GLM-5.3-Flash
//    - sips 只能转第 1 页，仅作最后兜底
// =====================================================
import { execFileSync } from "child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { visionClient } from "../llm/visionClient";

export interface PdfExtractOptions {
  /** 走多模态时最多渲染多少页（默认 8，平衡速度与成本） */
  maxVisionPages?: number;
  /** 强制走多模态（跳过 pdftotext 和 pdfjs） */
  forceVision?: boolean;
}

export interface PdfTextLayerInspection {
  hasTextLayer: boolean;
  pages: number;
  textChars: number;
}

/**
 * 只检查 PDF 自带文字层，不触发 OCR / GLM。
 * Reader 依赖浏览器可选择的文字层，因此扫描件即使 OCR 成功也仍应返回 false。
 */
export async function inspectPdfTextLayer(
  filePath: string,
): Promise<PdfTextLayerInspection> {
  try {
    const pdfjsLib = await importPdfJs();
    const data = new Uint8Array(readFileSync(filePath));
    const doc = await pdfjsLib.getDocument({ data, useWorkerFetch: false }).promise;
    let textChars = 0;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (typeof item === "object" && item !== null && "str" in item) {
          textChars += String((item as { str: string }).str).trim().length;
        }
      }
      // 50 个字符足以确认不是偶然的页码或水印，无需继续遍历大文档。
      if (textChars >= 50) break;
    }
    return { hasTextLayer: textChars >= 50, pages: doc.numPages, textChars };
  } catch {
    return { hasTextLayer: false, pages: 0, textChars: 0 };
  }
}

// ---- 主入口 ----
export function extractPdfText(
  filePath: string,
  opts: PdfExtractOptions = {},
): Promise<string> {
  if (!existsSync(filePath))
    return Promise.reject(new Error(`PDF 文件不存在: ${filePath}`));
  if (opts.forceVision) return extractViaVision(filePath, opts);
  return extractViaPdftotext(filePath).catch((e1) => {
    console.warn(
      `[pdfExtractor] pdftotext 不可用（${e1.message}），尝试 pdfjs`,
    );
    return extractViaPdfjs(filePath).catch((e2) => {
      console.warn(
        `[pdfExtractor] pdfjs 也失败（${e2.message}），降级到多模态`,
      );
      return extractViaVision(filePath, opts).catch((e3) => {
        throw new Error(
          `PDF 抽取失败。三条路径都不可用：\n` +
            `  pdftotext: ${e1.message}\n` +
            `  pdfjs: ${e2.message}\n` +
            `  vision: ${e3.message}`,
        );
      });
    });
  });
}

// ---- 路径 A: pdftotext (poppler) ----
async function extractViaPdftotext(filePath: string): Promise<string> {
  if (!hasBin("pdftotext")) {
    const hint = process.platform === "win32"
      ? "请安装 poppler：choco install poppler 或从 https://github.com/oschwartz10612/poppler-windows/releases 下载"
      : "brew install poppler";
    throw new Error(`pdftotext 未安装（${hint}）`);
  }
  const out = execFileSync("pdftotext", ["-layout", "-q", filePath, "-"], {
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 100 * 1024 * 1024,
  });
  const text = (out ?? "").trim();
  if (!text) {
    throw new Error("pdftotext 返回空（可能是扫描版 PDF，需走多模态）");
  }
  return text;
}

// ---- 路径 B: pdfjs-dist (跨平台纯 JS) ----
async function extractViaPdfjs(filePath: string): Promise<string> {
  try {
    // pdfjs-dist 4.x 是 ESM-only (.mjs)，CJS 项目必须用动态 import()
    const pdfjsLib = await importPdfJs();

    // 设置 worker 路径：Windows 需要使用 file:// URL
    try {
      const url = await import("url");
      // 用 require.resolve 定位 pdfjs-dist，再拼接 worker 路径
      const pdfjsDir = require.resolve("pdfjs-dist/package.json");
      const workerPath = join(pdfjsDir, "..", "legacy", "build", "pdf.worker.mjs");
      pdfjsLib.GlobalWorkerOptions.workerSrc = url.pathToFileURL(workerPath).href;
    } catch {
      // worker 解析失败时继续，text extraction 不强制需要 worker
    }

    // 读取 PDF 为 Uint8Array，兼容 node 端的文件加载
    const data = new Uint8Array(readFileSync(filePath));
    const loadingTask = pdfjsLib.getDocument({ data });
    const doc = await loadingTask.promise;

    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((item: unknown) =>
          typeof item === "object" && item !== null && "str" in item
            ? (item as { str: string }).str
            : "",
        )
        .filter(Boolean)
        .join(" ");
      if (pageText.trim()) pages.push(pageText.trim());
    }

    const text = pages.join("\n\n").trim();
    if (!text) {
      throw new Error("pdfjs 返回空（可能是扫描版 PDF，需走多模态）");
    }
    console.log(
      `[pdfExtractor] pdfjs 成功提取 ${doc.numPages} 页（${Math.round(text.length / 1024)} KB）`,
    );
    return text;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`pdfjs-dist 提取失败: ${msg}`);
  }
}

// ---- 路径 C/D: 多模态（pdftoppm 多页优先，sips 单页兜底） ----
async function extractViaVision(
  filePath: string,
  opts: PdfExtractOptions,
): Promise<string> {
  if (!visionClient.isAvailable()) {
    throw new Error("视觉模型不可用（请配置 OPENROUTER_API_KEY 或 BIGMODEL_API_KEY）");
  }
  const maxPages = opts.maxVisionPages ?? 8;

  // pdftoppm 一次性渲染多页
  if (hasBin("pdftoppm")) {
    return extractViaPdftoppm(filePath, maxPages);
  }
  // macOS 自带 sips 单页兜底
  if (hasBin("sips")) {
    return extractViaSipsSinglePage(filePath);
  }

  const platformHint = process.platform === "win32"
    ? "请安装 poppler：choco install poppler 或从 https://github.com/oschwartz10612/poppler-windows/releases 下载"
    : "brew install poppler 可解决 pdftoppm；macOS 自带 sips 但未被检测到";
  throw new Error(
    `需要 pdftoppm 或 sips 之一来把 PDF 转图（${platformHint}）`,
  );
}

// ---- pdftoppm 多页渲染 → GLM 视觉模型 ----
async function extractViaPdftoppm(
  filePath: string,
  maxPages: number,
): Promise<string> {
  const workDir = mkdtempSync(join(tmpdir(), "pdf-ppm-"));
  try {
    // 先查页数
    let totalPages = 999;
    if (hasBin("pdfinfo")) {
      try {
        const info = execFileSync(
          "pdfinfo",
          [filePath],
          { encoding: "utf8", timeout: 15_000 },
        );
        const m = info.match(/^Pages:\s+(\d+)/m);
        if (m) totalPages = parseInt(m[1], 10);
      } catch {
        /* ignore */
      }
    }
    const renderPages = Math.min(maxPages, totalPages);
    console.log(
      `[pdfExtractor] PDF 共 ${totalPages} 页，渲染前 ${renderPages} 页 → GLM-5.3-Flash`,
    );

    execFileSync(
      "pdftoppm",
      ["-r", "150", "-png", "-l", String(renderPages), filePath, join(workDir, "page")],
      { stdio: ["ignore", "ignore", "ignore"], timeout: 120_000 },
    );

    const pngs = readdirSync(workDir)
      .filter((f) => /^page[-.]\d+\.png$/.test(f))
      .sort()
      .map((f) => join(workDir, f));

    if (pngs.length === 0) {
      throw new Error("pdftoppm 未产出任何 PNG");
    }

    const dataUris = pngs.map((p) => pngToDataUri(p));
    const text = await visionClient.extract({
      images: dataUris,
      prompt: `请提取这 ${pngs.length} 张 PDF 页面里的全部文字、公式、表格为 Markdown。每页之间用 "---" 分隔。`,
    });

    const skipped =
      totalPages > renderPages ? `\n\n<!-- 共 ${totalPages} 页，仅提取前 ${renderPages} 页 -->` : "";
    return text + skipped;
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

// ---- sips 单页兜底（macOS 自带） ----
async function extractViaSipsSinglePage(filePath: string): Promise<string> {
  const workDir = mkdtempSync(join(tmpdir(), "pdf-sips-"));
  try {
    const page1 = join(workDir, "page_1.png");
    execFileSync(
      "sips",
      ["-s", "format", "png", filePath, "--out", page1],
      { stdio: ["ignore", "ignore", "ignore"], timeout: 30_000 },
    );
    if (!existsSync(page1))
      throw new Error("sips 输出不存在（PDF 可能加密或损坏）");

    const dataUri = pngToDataUri(page1);
    console.warn(
      `[pdfExtractor] 系统未装 poppler，仅用 sips 提取第 1 页。建议 brew install poppler 以提取全文`,
    );
    const text = await visionClient.extract({
      images: [dataUri],
      prompt: "提取这张 PDF 页面里的全部文字、公式、表格为 Markdown。",
    });
    return (
      text +
      `\n\n<!-- 注：未装 poppler，仅提取第 1 页。brew install poppler 后可提取全文 -->`
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

// ---- helpers ----
function pngToDataUri(pngPath: string): string {
  const buf = readFileSync(pngPath);
  return "data:image/png;base64," + buf.toString("base64");
}

function hasBin(name: string): boolean {
  try {
    if (process.platform === "win32") {
      // Windows: `where` 查找可执行文件
      execFileSync("where", [name], { stdio: "ignore" });
    } else {
      // Unix/macOS: `which` 查找
      execFileSync("which", [name], { stdio: "ignore" });
    }
    return true;
  } catch {
    return false;
  }
}

/** TypeScript 的 CommonJS 输出会把 import() 降级成 require()，无法加载 pdfjs 的 ESM。 */
function importPdfJs(): Promise<typeof import("pdfjs-dist/legacy/build/pdf.mjs")> {
  const nativeImport = new Function(
    "modulePath",
    "return import(modulePath)",
  ) as (modulePath: string) => Promise<typeof import("pdfjs-dist/legacy/build/pdf.mjs")>;
  return nativeImport("pdfjs-dist/legacy/build/pdf.mjs");
}

export function isPdftotextAvailable(): boolean {
  return hasBin("pdftotext");
}
