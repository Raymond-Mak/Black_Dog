// =====================================================
// 图片文本提取（GLM-5.3-Flash 原生多模态）
//  - 支持 png/jpg/jpeg/gif/webp/bmp/tiff
//  - 读为 base64 → data URI → visionClient
//  - 大图（>4MB）用 sips 缩到 2048px，控制请求体与处理成本
// =====================================================
import { execFileSync } from "child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "fs";
import { tmpdir } from "os";
import { join, extname } from "path";
import { visionClient } from "../llm/visionClient";

const SUPPORTED = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".tiff",
  ".tif",
]);

export function isSupportedImage(filePath: string): boolean {
  return SUPPORTED.has(extname(filePath).toLowerCase());
}

export async function extractImageText(
  filePath: string,
  prompt?: string,
): Promise<string> {
  if (!existsSync(filePath))
    throw new Error(`图片文件不存在: ${filePath}`);
  if (!visionClient.isAvailable()) {
    throw new Error("图片提取需要视觉模型，请配置 OPENROUTER_API_KEY（OpenRouter）或 BIGMODEL_API_KEY（GLM）");
  }

  const dataUri = await prepareDataUri(filePath);
  return visionClient.extract({
    images: [dataUri],
    prompt:
      prompt ??
      "这是我的课程幻灯片/讲义。请把图片里所有可见的文字、标题、公式、表格逐字转录为 Markdown；流程图/示意图请用文字描述结构。无论清晰与否都请尽力输出，模糊处标注 [模糊]，不要拒绝或回复“无法提取”。",
  });
}

async function prepareDataUri(filePath: string): Promise<string> {
  const ext = extname(filePath).toLowerCase().slice(1);
  const stat = statSync(filePath);
  const mime = extnameToMime(ext);

  // > 4MB 或不确定尺寸，用 sips 缩到 ≤ 2048 px
  if (stat.size > 4 * 1024 * 1024 && sipsAvailable()) {
    const workDir = mkdtempSync(join(tmpdir(), "img-"));
    try {
      const resized = join(workDir, "resized.png");
      execFileSync(
        "sips",
        [
          "-Z",
          "2048", // 最大边 2048px
          "-s",
          "format",
          "png",
          filePath,
          "--out",
          resized,
        ],
        { stdio: ["ignore", "ignore", "ignore"], timeout: 30_000 },
      );
      const buf = readFileSync(resized);
      return "data:image/png;base64," + buf.toString("base64");
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }

  // 直接 base64
  const buf = readFileSync(filePath);
  return `data:${mime};base64,${buf.toString("base64")}`;
}

function extnameToMime(ext: string): string {
  switch (ext) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "bmp":
      return "image/bmp";
    case "tiff":
    case "tif":
      return "image/tiff";
    default:
      return "application/octet-stream";
  }
}

function sipsAvailable(): boolean {
  try {
    execFileSync("which", ["sips"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
