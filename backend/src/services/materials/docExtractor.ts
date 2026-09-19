// =====================================================
// .doc (legacy Word) 文本提取（macOS 内置 textutil）
//  - textutil 是 macOS 自带工具，支持 .doc/.docx/.rtf/.html 互转
//  - Linux/Windows 不可用；调用方应捕获错误并提示
// =====================================================
import { execFileSync } from "child_process";
import { existsSync } from "fs";

export function extractDocText(filePath: string): string {
  if (!existsSync(filePath)) throw new Error(`DOC 文件不存在: ${filePath}`);
  // textutil -convert txt -stdout file.doc
  const out = execFileSync(
    "textutil",
    ["-convert", "txt", "-stdout", filePath],
    {
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 20 * 1024 * 1024,
    },
  );
  return (out ?? "").trim();
}

export function isDocSupported(): boolean {
  try {
    execFileSync("which", ["textutil"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
