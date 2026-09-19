// 一次性脚本：重置某用户密码
// 用法: npx tsx scripts/reset-password.ts <username> <newPassword>
import { getDb } from "../src/db/database";
import { hashPassword } from "../src/auth/crypto";

async function main() {
  const [, , username, newPassword] = process.argv;
  if (!username || !newPassword) {
    console.error("用法: npx tsx scripts/reset-password.ts <username> <newPassword>");
    process.exit(1);
  }
  if (newPassword.length < 6) {
    console.error("密码至少 6 位");
    process.exit(1);
  }

  const db = getDb();
  const row = db
    .prepare("SELECT id, username FROM users WHERE username = ?")
    .get(username) as { id: string; username: string } | undefined;

  if (!row) {
    console.error(`✗ 用户不存在: ${username}`);
    process.exit(1);
  }

  const hash = await hashPassword(newPassword);
  const result = db
    .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
    .run(hash, row.id);

  if (result.changes === 0) {
    console.error(`✗ 更新失败`);
    process.exit(1);
  }
  console.log(`✓ 用户 ${row.username} (${row.id}) 密码已重置`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
