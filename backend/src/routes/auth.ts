import { tr } from "../i18n/language";
// =====================================================
// 认证路由（公开）
//  POST /api/auth/register { username, password } → { token, user }
//  POST /api/auth/login    { username, password } → { token, user }
//  GET  /api/auth/me        （受保护）→ { id, username }
// =====================================================
import { Router } from "express";
import { createUser, getUserById, getUserByUsername } from "../db/repository";
import { hashPassword, signToken, verifyPassword } from "../auth/crypto";
import { requireAuth } from "../middleware/auth";
export const authRouter = Router();
const USERNAME_MIN = 3;
const USERNAME_MAX = 32;
const PASSWORD_MIN = 6;
function isUsernameValid(u: unknown): u is string {
    return (typeof u === "string" &&
        u.trim().length >= USERNAME_MIN &&
        u.trim().length <= USERNAME_MAX &&
        /^[a-zA-Z0-9_-]+$/.test(u.trim()));
}
authRouter.post("/register", async (req, res) => {
    const { username, password } = req.body ?? {};
    if (!isUsernameValid(username))
        return res.status(400).json({
            error: tr("用户名需 {0}-{1} 位，仅字母数字_-", [USERNAME_MIN, USERNAME_MAX]),
        });
    if (typeof password !== "string" || password.length < PASSWORD_MIN)
        return res
            .status(400)
            .json({ error: tr("密码至少 {0} 位", [PASSWORD_MIN]) });
    const cleanUsername = username.trim();
    if (getUserByUsername(cleanUsername))
        return res.status(409).json({ error: tr("用户名已存在") });
    const passwordHash = await hashPassword(password);
    const user = createUser({ username: cleanUsername, passwordHash });
    const token = signToken({ sub: user.id, username: user.username });
    res.status(201).json({ token, user: { id: user.id, username: user.username } });
});
authRouter.post("/login", async (req, res) => {
    const { username, password } = req.body ?? {};
    if (typeof username !== "string" || typeof password !== "string")
        return res.status(400).json({ error: tr("用户名和密码必填") });
    const user = getUserByUsername(username.trim());
    if (!user || !(await verifyPassword(password, user.passwordHash)))
        return res.status(401).json({ error: tr("用户名或密码错误") });
    const token = signToken({ sub: user.id, username: user.username });
    res.status(200).json({ token, user: { id: user.id, username: user.username } });
});
// /me 挂在公开的 /api/auth 前缀下，但需要 JWT 校验才能解出 userId，
// 所以这里显式套用 requireAuth（否则 reload 时前端恢复登录态会拿到 404，被踢回登录页）。
authRouter.get("/me", requireAuth, (req, res) => {
    const user = getUserById(req.userId);
    if (!user)
        return res.status(404).json({ error: "user not found" });
    res.json({ id: user.id, username: user.username });
});
