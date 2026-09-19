// =====================================================
// 批量 ingest 脚本：扫描目录下所有支持的文件格式，
// 用统一 fileExtractor 提取文本，POST 到 /api/materials
// 用法：
//   npx tsx scripts/ingest-knowledge.ts /path/to/knowledge [BACKEND_URL]
//
// 支持: txt/md/pptx/docx/doc/xlsx/pdf/png/jpg 等
// 行为:
//   - 自动跳过重复 title（先 GET /api/materials，比对标题）
//   - 走 /api/materials/upload 端点（base64 编码），保持和前端上传同样路径
//   - 每份文件提取后立即 POST，失败不阻塞后续
// =====================================================
import { readdirSync, readFileSync, statSync } from "fs";
import { join, extname, basename } from "path";

const KNOWLEDGE_DIR = process.argv[2];
const BACKEND_URL = process.argv[3] ?? "http://localhost:3001";

const SUPPORTED_EXTS = new Set([
  ".txt", ".md", ".markdown",
  ".pptx", ".docx", ".doc",
  ".xlsx",
  ".pdf",
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tiff", ".tif",
]);

if (!KNOWLEDGE_DIR) {
  console.error("用法: npx tsx scripts/ingest-knowledge.ts /path/to/knowledge [BACKEND_URL]");
  process.exit(1);
}

async function main() {
  console.log(`扫描目录: ${KNOWLEDGE_DIR}`);
  console.log(`后端地址: ${BACKEND_URL}`);
  console.log("");

  // 1. 收集支持的文件
  const files: string[] = [];
  walkDir(KNOWLEDGE_DIR, files);
  const targets = files.filter((f) =>
    SUPPORTED_EXTS.has(extname(f).toLowerCase()),
  );
  console.log(`找到 ${targets.length} 个支持的文件（txt/md/pptx/docx/doc/xlsx/pdf/图片）`);
  if (targets.length === 0) {
    console.error("未找到任何支持的文件");
    process.exit(1);
  }
  console.log("");

  // 2. 已有 materials 避免重复
  const existing = await getMaterials();
  const existingTitles = new Set(existing.map((m: { title: string }) => m.title));
  console.log(`后端已有 ${existingTitles.size} 份 materials`);

  // 3. 逐个处理
  let ok = 0;
  let skipped = 0;
  let failed = 0;
  for (let i = 0; i < targets.length; i++) {
    const file = targets[i];
    const title = basename(file, extname(file));
    console.log(`[${i + 1}/${targets.length}] ${title}${extname(file)}`);

    if (existingTitles.has(title)) {
      console.log(`  跳过（已存在）`);
      skipped++;
      continue;
    }

    try {
      const t0 = Date.now();
      const dataBase64 = readFileSync(file).toString("base64");
      const resp = await uploadMaterial(
        basename(file),
        dataBase64,
        title,
      );
      const dt = Date.now() - t0;
      console.log(
        `  ✓ ${resp.material.type} / ${resp.meta.chars} 字 / via ${resp.meta.method} / ${dt}ms`,
      );
      if (resp.meta.warnings.length) {
        console.warn(`  ⚠ ${resp.meta.warnings.join("; ")}`);
      }
      ok++;
    } catch (e) {
      console.error(`  ✗ 失败: ${e instanceof Error ? e.message : String(e)}`);
      failed++;
    }
  }

  console.log("");
  console.log("=== 汇总 ===");
  console.log(`成功: ${ok}  跳过: ${skipped}  失败: ${failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

function walkDir(dir: string, out: string[]) {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (name.startsWith(".")) continue;
    const full = join(dir, name);
    let s;
    try {
      s = statSync(full);
    } catch {
      continue;
    }
    if (s.isDirectory()) walkDir(full, out);
    else out.push(full);
  }
}

async function getMaterials(): Promise<{ id: string; title: string }[]> {
  const r = await fetch(`${BACKEND_URL}/api/materials`);
  if (!r.ok) throw new Error(`GET /api/materials → ${r.status}`);
  return (await r.json()) as { id: string; title: string }[];
}

async function uploadMaterial(
  filename: string,
  dataBase64: string,
  title: string,
): Promise<{
  material: { id: string; type: string };
  meta: { method: string; chars: number; warnings: string[] };
}> {
  const r = await fetch(`${BACKEND_URL}/api/materials/upload`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename, dataBase64, title }),
  });
  if (!r.ok) {
    const text = await r.text().catch(() => "");
    throw new Error(`POST /api/materials/upload → ${r.status}: ${text.slice(0, 200)}`);
  }
  return (await r.json()) as {
    material: { id: string; type: string };
    meta: { method: string; chars: number; warnings: string[] };
  };
}

main().catch((e) => {
  console.error("fatal:", e);
  process.exit(1);
});
