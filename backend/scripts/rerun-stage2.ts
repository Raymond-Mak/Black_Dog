// 一次性脚本：对已保存的 Thinking Map 重新执行 Stage 2（递归分块过滤）
// 用法: npx tsx scripts/rerun-stage2.ts <mapId> [mode] [outlineMaterialTitle]
//   mode: thinking | exam（默认 exam）
//   outlineMaterialTitle: 可选。从该 title 的 material.rawText 取 outline 注入 Stage 2
import "dotenv/config";
import { getDb } from "../src/db/database";
import { filterAndMergeCandidates } from "../src/services/maps/mapFilter";
import type { MapBranch, MapMode } from "../src/types";

async function main() {
  const [, , mapId, modeArg, outlineTitle] = process.argv;
  if (!mapId) {
    console.error(
      "用法: npx tsx scripts/rerun-stage2.ts <mapId> [mode] [outlineMaterialTitle]",
    );
    process.exit(1);
  }
  const mode: MapMode = modeArg === "thinking" ? "thinking" : "exam";

  const db = getDb();
  const row = db
    .prepare(
      "SELECT id, user_id, title, description, branches, folder_id FROM thinking_maps WHERE id = ?",
    )
    .get(mapId) as
    | {
        id: string;
        user_id: string;
        title: string;
        description: string;
        branches: string;
        folder_id: string | null;
      }
    | undefined;

  if (!row) {
    console.error(`✗ 找不到 map: ${mapId}`);
    process.exit(1);
  }

  let candidates: MapBranch[];
  try {
    candidates = JSON.parse(row.branches) as MapBranch[];
  } catch (e) {
    console.error(`✗ branches JSON 解析失败: ${(e as Error).message}`);
    process.exit(1);
  }

  // 可选：从指定 material 提取 outline
  let outline: string | undefined;
  if (outlineTitle) {
    const mat = db
      .prepare("SELECT raw_text FROM materials WHERE user_id = ? AND title LIKE ?")
      .get(row.user_id, `%${outlineTitle}%`) as
      | { raw_text: string }
      | undefined;
    if (mat?.raw_text) {
      outline = mat.raw_text;
      console.log(
        `[rerun-stage2] 注入 outline 来自 material "${outlineTitle}"（${outline.length} 字符）`,
      );
    } else {
      console.warn(
        `[rerun-stage2] ⚠ 未找到标题含 "${outlineTitle}" 的 material，将不注入 outline`,
      );
    }
  }

  console.log(
    `[rerun-stage2] map=${row.id} mode=${mode} 候选=${candidates.length} 个 outline=${
      outline ? `${outline.length}字` : "无"
    }`,
  );

  // 收集该用户所有 materials（attachMaterialIds 用 title 匹配）
  const materials = db
    .prepare("SELECT id, title FROM materials WHERE user_id = ?")
    .all(row.user_id) as { id: string; title: string }[];

  const t0 = Date.now();
  const filtered = await filterAndMergeCandidates(
    candidates,
    { title: row.title, description: row.description },
    materials,
    {
      mode,
      outline,
      onProgress: (info) => {
        const chunk =
          info.currentChunk && info.totalChunks
            ? ` 块 ${info.currentChunk}/${info.totalChunks}`
            : "";
        const cnt = info.candidateCount ?? 0;
        const passTag = info.pass ? `P${info.pass} ` : "";
        console.log(
          `[rerun-stage2]   → ${passTag}${info.phase}${chunk ? `${chunk}` : ""}${
            cnt ? ` (${cnt})` : ""
          }`,
        );
      },
    },
  );
  const dt = ((Date.now() - t0) / 1000).toFixed(1);

  console.log(
    `[rerun-stage2] Stage 2 完成，用时 ${dt}s，${candidates.length} → ${filtered.branches.length} 个核心模型`,
  );

  // 写回 DB
  const newDesc =
    filtered.description && filtered.description !== row.description
      ? `${row.description} ｜ Stage 2 重跑（${filtered.branches.length} 个核心模型）`
      : row.description;

  db.prepare(
    "UPDATE thinking_maps SET branches = ?, description = ?, updated_at = ? WHERE id = ?",
  ).run(
    JSON.stringify(filtered.branches),
    newDesc,
    new Date().toISOString(),
    row.id,
  );

  console.log(`[rerun-stage2] ✓ 已写回 thinking_maps(${row.id})`);
  console.log(
    `[rerun-stage2] 保留模型:`,
    filtered.branches.map((b) => b.modelName).join(" / "),
  );
}

main().catch((e) => {
  console.error("✗ 脚本失败:", e);
  process.exit(1);
});
