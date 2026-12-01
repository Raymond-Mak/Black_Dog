// =====================================================
// 统一文件提取入口 — 按扩展名分发到具体 extractor
//  支持: txt/md/markdown, pptx, docx, doc, xlsx, pdf
//        png/jpg/jpeg/gif/webp/bmp/tiff（图片走 GLM-5.3-Flash 多模态）
//  不支持: xls (legacy), ppt (legacy), 其他
// =====================================================
import { extname } from "path";
import { extractPptxText, extractPptxWithOcr } from "./pptxExtractor";
import { extractDocxText } from "./docxExtractor";
import { extractXlsxText } from "./xlsxExtractor";
import {
  extractDocText,
  isDocSupported,
} from "./docExtractor";
import { extractPdfText } from "./pdfExtractor";
import {
  extractImageText,
  isSupportedImage,
} from "./imageExtractor";
import { visionClient } from "../llm/visionClient";
import { getActiveProvider } from "../llm";

export interface ExtractResult {
  text: string;
  /** 文件类型标签（用于 Material.type） */
  type:
    | "text"
    | "markdown"
    | "pdf"
    | "ppt"
    | "doc"
    | "txt"
    | "image"
    | "spreadsheet";
  /** 用了哪条提取路径（调试用） */
  method: string;
  /** 字符数 */
  chars: number;
  /** 警告（例如"仅提取第 1 页"） */
  warnings?: string[];
}

export async function extractFile(filePath: string): Promise<ExtractResult> {
  const ext = extname(filePath).toLowerCase();
  const warnings: string[] = [];

  switch (ext) {
    case ".txt": {
      const text = await import("fs").then((fs) => fs.readFileSync(filePath, "utf8"));
      return finalize(text, "txt", "fs-read");
    }
    case ".md":
    case ".markdown": {
      const text = await import("fs").then((fs) => fs.readFileSync(filePath, "utf8"));
      return finalize(text, "markdown", "fs-read");
    }
    case ".pptx": {
      // 视觉模型可用 → XML 文本 + 内嵌图片 OCR（图片型课件的核心路径）
      if (visionClient.isAvailable()) {
        const r = await extractPptxWithOcr(filePath);
        const method =
          r.ocrImageCount > 0 && !r.ocrSkipped
            ? (getActiveProvider() === "openrouter" ? "pptx-xml+openrouter-vision" : "pptx-xml+glm-vision")
            : "pptx-xml";
        if (r.ocrSkipped && r.text.length < 50)
          warnings.push("PPTX 主要靠图片，但视觉模型暂不可用，已跳过 OCR");
        else if (r.text.length < 50)
          warnings.push("PPTX 提取文本很少，可能是纯图片型且 OCR 仍无结果");
        return finalize(r.text, "ppt", method, warnings);
      }
      // 无视觉模型：仅 XML 文本
      const r = extractPptxText(filePath);
      if (r.text.length < 50)
        warnings.push(
          "PPTX 提取文本很少，可能主要靠图片（配置 OPENROUTER_API_KEY 或 BIGMODEL_API_KEY 后可自动 OCR 图片）",
        );
      return finalize(r.text, "ppt", "pptx-xml", warnings);
    }
    case ".docx": {
      const text = extractDocxText(filePath);
      return finalize(text, "doc", "docx-xml");
    }
    case ".doc": {
      if (!isDocSupported())
        throw new Error(".doc 提取需要 macOS textutil（其他系统请先用 Word 转为 .docx）");
      const text = extractDocText(filePath);
      return finalize(text, "doc", "doc-textutil");
    }
    case ".xlsx": {
      const text = extractXlsxText(filePath);
      return finalize(text, "spreadsheet", "xlsx-xml");
    }
    case ".pdf": {
      const text = await extractPdfText(filePath);
      if (text.includes("仅提取第 1 页"))
        warnings.push("PDF 仅提取第 1 页（建议 brew install poppler）");
      return finalize(text, "pdf", "pdf-mixed", warnings);
    }
    default:
      if (isSupportedImage(filePath)) {
        const text = await extractImageText(filePath);
        return finalize(text, "image", getActiveProvider() === "openrouter" ? "openrouter-vision" : "glm-5.3-flash");
      }
      throw new Error(
        `不支持的文件格式: ${ext}。支持: txt/md/pptx/docx/doc/xlsx/pdf/png/jpg 等`,
      );
  }
}

function finalize(
  text: string,
  type: ExtractResult["type"],
  method: string,
  warnings?: string[],
): ExtractResult {
  return {
    text: text.trim(),
    type,
    method,
    chars: text.trim().length,
    warnings,
  };
}
