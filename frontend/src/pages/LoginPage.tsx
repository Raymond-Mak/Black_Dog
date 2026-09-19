import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthStore";
import { Spinner } from "../components/ui";

export default function LoginPage() {
  const { login, register } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "login") await login(username, password);
      else await register(username, password);
      navigate("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrapper">
      <form className="card login-card" onSubmit={submit}>
        <div className="login-brand">
          <img
            src={`${import.meta.env.BASE_URL}black-dog.png`}
            alt="Black Dog 吉祥物"
            className="login-mascot"
            width={120}
            height={120}
          />
          <h2 className="page-title" style={{ margin: 0, fontFamily: "'Fredoka', sans-serif" }}>
            Black Dog
          </h2>
          <p className="page-subtitle" style={{ margin: "4px 0 0" }}>
            AI 学习辅助 · 让每一次学习都有方向
          </p>
        </div>

        <div className="login-divider" />

        <p className="page-subtitle">
          {mode === "login" ? "登录你的学习账号" : "注册一个新账号"}
        </p>

        <div className="field">
          <label htmlFor="login-username">用户名</label>
          <input
            id="login-username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            placeholder="3-32 位，字母数字_-"
            autoFocus
          />
        </div>

        <div className="field">
          <label htmlFor="login-password">密码</label>
          <input
            id="login-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            placeholder="至少 6 位"
          />
        </div>

        {error && (
          <div className="alert danger" style={{ marginTop: 4 }}>
            {error}
          </div>
        )}

        <div className="row" style={{ marginTop: 12 }}>
          <button type="submit" disabled={busy} style={{ minWidth: 110, justifyContent: "center" }}>
            {busy ? (
              <>
                <Spinner label="处理中" /> <span style={{ marginLeft: 8 }}>处理中…</span>
              </>
            ) : mode === "login" ? "登录" : "注册"}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setMode(mode === "login" ? "register" : "login");
              setError(null);
            }}
          >
            {mode === "login" ? "去注册" : "去登录"}
          </button>
        </div>
      </form>
    </div>
  );
}
