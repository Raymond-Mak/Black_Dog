import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { AppStoreProvider } from "./store/AppStore";
import { ProtectedRoute } from "./auth/ProtectedRoute";
import { useAuth } from "./auth/AuthStore";
import { Icon, type IconName } from "./components/ui";
import LoginPage from "./pages/LoginPage";
import MaterialsPage from "./pages/MaterialsPage";
import ThinkingMapPage from "./pages/ThinkingMapPage";
import LearningSessionPage from "./pages/LearningSessionPage";
import QuizSetupPage from "./pages/QuizSetupPage";
import QuizPage from "./pages/QuizPage";
import ResultPage from "./pages/ResultPage";
import HistoryPage from "./pages/HistoryPage";
import PdfReaderPage from "./pages/PdfReaderPage";

const SHOWCASE_MODE = import.meta.env.VITE_SHOWCASE === "true";

const NAV: {
  to: string;
  label: string;
  icon: IconName;
  group: string;
}[] = [
  { to: "/materials", label: "课程资料", icon: "materials", group: "资料" },
  { to: "/reader", label: "论文阅读", icon: "book", group: "资料" },
  { to: "/map", label: "知识地图", icon: "map", group: "学习" },
  { to: "/quiz-setup", label: "练习设置", icon: "edit", group: "练习" },
  { to: "/quiz", label: "答题", icon: "quiz", group: "练习" },
  { to: "/result", label: "本次诊断", icon: "result", group: "复盘" },
  { to: "/history", label: "学习历史", icon: "history", group: "复盘" },
];

function Layout() {
  const loc = useLocation();
  const { user, logout } = useAuth();
  const [navOpen, setNavOpen] = useState(false);

  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, left: 0 });
    window.scrollTo({ top: 0, left: 0 });
  }, [loc.pathname]);

  const closeNav = () => setNavOpen(false);

  return (
    <div className="layout">
      <button
        type="button"
        className="sidebar-toggle icon-btn"
        aria-label="打开导航菜单"
        aria-expanded={navOpen}
        onClick={() => setNavOpen((v) => !v)}
      >
        <Icon name="menu" size={20} />
      </button>
      {navOpen && (
        <button
          type="button"
          className="sidebar-backdrop"
          aria-label="关闭导航菜单"
          onClick={closeNav}
        />
      )}
      <aside className={`sidebar${navOpen ? " open" : ""}`}>
        <h1 className="brand">
          <img
            src={`${import.meta.env.BASE_URL}black-dog-face.png`}
            alt=""
            className="brand-logo"
            width={28}
            height={28}
          />
          <span>Black Dog</span>
        </h1>
        <nav aria-label="主导航">
          {NAV.map((n, i) => (
            <div key={n.to}>
            {(i === 0 || NAV[i - 1].group !== n.group) && <div className="nav-group-label">{n.group}</div>}
            <NavLink
              to={n.to}
              onClick={closeNav}
              className={({ isActive }) =>
                "nav-item" +
                (isActive ||
                loc.pathname === n.to ||
                (n.to === "/materials" && loc.pathname === "/") ||
                (n.to === "/map" && loc.pathname.startsWith("/learn/"))
                  ? " active"
                  : "")
              }
            >
              <Icon name={n.icon} size={16} />
              <span>{n.label}</span>
            </NavLink>
            </div>
          ))}
        </nav>
        <div className="sidebar-mascot">
          <img
            src={`${import.meta.env.BASE_URL}black-dog.png`}
            alt="Black Dog"
            className="sidebar-mascot-img"
            width={140}
            height={140}
          />
        </div>
        <div className="sidebar-footer">
          <div className="row">
            <span className="muted" title={user?.username}>
              {user?.username ?? "—"}
            </span>
            {SHOWCASE_MODE ? (
              <span className="tag success">只读展示</span>
            ) : (
              <button
                type="button"
                className="secondary"
                onClick={logout}
                style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
              >
                <Icon name="logout" size={14} />
                登出
              </button>
            )}
          </div>
        </div>
      </aside>
      <main className="main" ref={mainRef}>
        <Outlet />
      </main>
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<ProtectedRoute />}>
        <Route
          element={
            <AppStoreProvider>
              <Layout />
            </AppStoreProvider>
          }
        >
          <Route path="/" element={<MaterialsPage />} />
          <Route path="/materials" element={<MaterialsPage />} />
          <Route path="/reader" element={<PdfReaderPage />} />
          <Route path="/reader/:materialId" element={<PdfReaderPage />} />
          <Route path="/map" element={<ThinkingMapPage />} />
          <Route path="/learn/:branchId" element={<LearningSessionPage />} />
          <Route path="/quiz-setup" element={<QuizSetupPage />} />
          <Route path="/quiz" element={<QuizPage />} />
          <Route path="/result" element={<ResultPage />} />
          <Route path="/history" element={<HistoryPage />} />
        </Route>
      </Route>
    </Routes>
  );
}
