import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { api, setAuthToken, getAuthToken } from "../api/client";
import type { AuthUser } from "../types";

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean; // 初始 token 校验中
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const SHOWCASE_MODE = import.meta.env.VITE_SHOWCASE === "true";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  // mount：用 localStorage 里的 token 调 /auth/me 校验，恢复登录态
  useEffect(() => {
    if (SHOWCASE_MODE) {
      setAuthToken("showcase-token");
      api.auth
        .me()
        .then((u) => setUser(u))
        .finally(() => setLoading(false));
      return;
    }

    const token = getAuthToken();
    if (!token) {
      setLoading(false);
      return;
    }
    api
      .auth
      .me()
      .then((u) => setUser(u))
      .catch(() => {
        setAuthToken(null);
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const { token, user: u } = await api.auth.login(username, password);
    setAuthToken(token);
    setUser(u);
  }, []);

  const register = useCallback(
    async (username: string, password: string) => {
      const { token, user: u } = await api.auth.register(username, password);
      setAuthToken(token);
      setUser(u);
    },
    [],
  );

  const logout = useCallback(() => {
    setAuthToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
