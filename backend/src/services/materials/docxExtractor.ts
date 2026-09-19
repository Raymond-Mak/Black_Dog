// =====================================================
// .docx 文本提取（零依赖）
//  - docx 是 zip，word/document.xml 是正文
//  - 段落 <w:p>，文本 <w:t>，表格 <w:tbl>，行 <w:tr>，单元格 <w:tc>
//  - 把每段拼成一行，单元格之间用 | 分隔（轻量保留表格结构）
// =====================================================
import { existsSync, mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { unzipFile } from "./unzip";

export function extractDocxText(filePath: string): string {
  if (!existsSync(filePath)) throw new Error(`DOCX 文件不存在: ${filePath}`);
  const workDir = mkdtempSync(join(tmpdir(), "docx-"));
  try {
    unzipFile(filePath, workDir, { glob: "word/document.xml" });
    const xmlPath = join(workDir, "word", "document.xml");
    if (!existsSync(xmlPath)) {
      throw new Error("DOCX 内无 word/document.xml，可能不是合法的 Word 文件");
    }
    const xml = readFileSync(xmlPath, "utf8");
    return parseDocumentXml(xml);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function parseDocumentXml(xml: string): string {
  // 切段落 <w:p>...</w:p>，每段输出一行
  const paragraphs = xml.match(/<w:p\b[\s\S]*?<\/w:p>/g) ?? [];
  const lines: string[] = [];
  for (const p of paragraphs) {
    // 段落内的表格
    const tables = p.match(/<w:tbl\b[\s\S]*?<\/w:tbl>/g) ?? [];
    for (const tbl of tables) {
      const rows = tbl.match(/<w:tr\b[\s\S]*?<\/w:tr>/g) ?? [];
      for (const row of rows) {
        const cells = row.match(/<w:tc\b[\s\S]*?<\/w:tc>/g) ?? [];
        const cellTexts = cells.map((c) => extractTextFromNode(c));
        lines.push(cellTexts.join(" | "));
      }
    }
    // 普通段落文本
    const txt = extractTextFromNode(p);
    if (txt.trim()) lines.push(txt);
  }
  return lines.join("\n").trim();
}

function extractTextFromNode(xml: string): string {
  const ts = xml.match(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g) ?? [];
  return ts
    .map((t) => t.replace(/<w:t[^>]*>/, "").replace(/<\/w:t>/, ""))
    .map(decodeXml)
    .join("");
}

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}
