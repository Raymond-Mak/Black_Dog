// 一次性脚本：把指定用户的所有 materials 移到指定文件夹（不存在则创建）
// 用法: npx tsx scripts/move-materials-to-folder.ts <username> <folderName>
import { getDb } from "../src/db/database";

async function main() {
  const [, , username, folderName] = process.argv;
  if (!username || !folderName) {
    console.error("用法: npx tsx scripts/move-materials-to-folder.ts <username> <folderName>");
    process.exit(1);
  }

  const db = getDb();

  // 1. 找用户
  const user = db
    .prepare("SELECT id, username FROM users WHERE username = ?")
    .get(username) as { id: string; username: string } | undefined;
  if (!user) {
    console.error(`✗ 用户不存在: ${username}`);
    process.exit(1);
  }

  // 2. 找/建文件夹（map_folders 被 materials 复用）
  let folder = db
    .prepare(
      `SELECT id, name FROM map_folders WHERE user_id = ? AND name = ? ORDER BY sort_order LIMIT 1`,
    )
    .get(user.id, folderName) as { id: string; name: string } | undefined;

  if (!folder) {
    const folderId = `folder_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date().toISOString();
    const sortOrderRow = db
      .prepare(
        `SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM map_folders WHERE user_id = ?`,
      )
      .get(user.id) as { next: number };
    db.prepare(
      `INSERT INTO map_folders (id, user_id, name, subject_area, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, 'general', ?, ?, ?)`,
    ).run(folderId, user.id, folderName, sortOrderRow.next, now, now);
    folder = { id: folderId, name: folderName };
    console.log(`✓ 新建文件夹: ${folderName} (${folderId})`);
  } else {
    console.log(`✓ 已存在文件夹: ${folder.name} (${folder.id})`);
  }

  // 3. 统计迁移前
  const before = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN folder_id IS NULL THEN 1 ELSE 0 END) AS noFolder,
         SUM(CASE WHEN folder_id = ? THEN 1 ELSE 0 END) AS alreadyIn
       FROM materials WHERE user_id = ?`,
    )
    .get(folder.id, user.id) as { total: number; noFolder: number; alreadyIn: number };

  console.log(
    `\n用户 ${user.username} 共 ${before.total} 条 material：` +
      `未分类 ${before.noFolder} 条，已在 ${folderName} ${before.alreadyIn} 条`,
  );

  // 4. 全部移到目标文件夹
  const result = db
    .prepare(`UPDATE materials SET folder_id = ?, updated_at = ? WHERE user_id = ?`)
    .run(folder.id, new Date().toISOString(), user.id);

  console.log(`✓ 已迁移 ${result.changes} 条 material 到文件夹 ${folderName}`);

  // 5. 验证
  const after = db
    .prepare(
      `SELECT COUNT(*) AS n FROM materials WHERE user_id = ? AND folder_id = ?`,
    )
    .get(user.id, folder.id) as { n: number };
  console.log(`验证：文件夹 ${folderName} 下现在有 ${after.n} 条 material`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
