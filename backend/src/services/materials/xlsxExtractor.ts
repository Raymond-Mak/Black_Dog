// =====================================================
// .xlsx 文本提取（零依赖）
//  - xlsx 是 zip：
//    - xl/sharedStrings.xml 共享字符串表
//    - xl/worksheets/sheet1.xml ... 各 sheet
//  - 单元格 <c r="A1" t="s"><v>0</v></c> → t="s" 表示取 sharedStrings[0]
//  - 数字/公式直接 <c><v>42</v></c>
//  - 输出 markdown 风格表格（每 sheet 一段）
// =====================================================
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { unzipFile } from "./unzip";

export function extractXlsxText(filePath: string): string {
  if (!existsSync(filePath)) throw new Error(`XLSX 文件不存在: ${filePath}`);
  const workDir = mkdtempSync(join(tmpdir(), "xlsx-"));
  try {
    unzipFile(filePath, workDir);
    const sharedStringsPath = join(workDir, "xl", "sharedStrings.xml");
    const strings: string[] = existsSync(sharedStringsPath)
      ? parseSharedStrings(readFileSync(sharedStringsPath, "utf8"))
      : [];

    const sheetsDir = join(workDir, "xl", "worksheets");
    if (!existsSync(sheetsDir)) {
      throw new Error("XLSX 内无 xl/worksheets 目录");
    }
    const sheetFiles = readdirSync(sheetsDir)
      .filter((f) => /^sheet\d+\.xml$/.test(f))
      .sort(
        (a, b) =>
          parseInt(a.replace(/\D/g, ""), 10) -
          parseInt(b.replace(/\D/g, ""), 10),
      );

    const parts: string[] = [];
    sheetFiles.forEach((sf, idx) => {
      const xml = readFileSync(join(sheetsDir, sf), "utf8");
      const rows = parseSheet(xml, strings);
      if (rows.length === 0) return;
      parts.push(`## Sheet ${idx + 1}\n`);
      // 用 TSV-ish 输出，避免猜表头
      for (const row of rows) {
        parts.push(row.map((c) => c.replace(/\t/g, " ").replace(/\n/g, " ")).join("\t"));
      }
      parts.push("");
    });
    return parts.join("\n").trim() || "(无可提取文本)";
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function parseSharedStrings(xml: string): string[] {
  // 每个 <si>...</si> 是一项共享字符串
  const sis = xml.match(/<si\b[\s\S]*?<\/si>/g) ?? [];
  return sis.map((si) => {
    const ts = si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? [];
    return ts
      .map((t) => t.replace(/<t[^>]*>/, "").replace(/<\/t>/, ""))
      .map(decodeXml)
      .join("");
  });
}

function parseSheet(xml: string, strings: string[]): string[][] {
  const rows: string[][] = [];
  const rowEls = xml.match(/<row\b[\s\S]*?<\/row>/g) ?? [];
  for (const row of rowEls) {
    const cells = row.match(/<c\b[^>]*>[\s\S]*?<\/c>/g) ?? [];
    const out: string[] = [];
    for (const c of cells) {
      const attrs = c.match(/<c\b([^>]*)>/)?.[1] ?? "";
      const isShared = /\bt="s"/.test(attrs);
      const isInline = /<is\b/.test(c);
      const vMatch = c.match(/<v[^>]*>([\s\S]*?)<\/v>/);
      const tMatch = c.match(/<t[^>]*>([\s\S]*?)<\/t>/g);
      let value = "";
      if (isShared && vMatch) {
        value = strings[parseInt(vMatch[1], 10)] ?? "";
      } else if (vMatch) {
        value = vMatch[1];
      } else if (isInline && tMatch) {
        value = tMatch
          .map((t) => t.replace(/<t[^>]*>/, "").replace(/<\/t>/, ""))
          .map(decodeXml)
          .join("");
      }
      out.push(value);
    }
    if (out.length > 0) rows.push(out);
  }
  return rows;
}

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}
