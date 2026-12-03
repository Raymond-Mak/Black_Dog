import { tr } from "../i18n";
import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "./AuthStore";
/** 未登录跳 /login；登录后渲染子路由（<Outlet/>） */
export function ProtectedRoute() {
    const { user, loading } = useAuth();
    if (loading)
        return (<div style={{ padding: 40, color: "#94a3b8" }}>{tr("加载中…")}</div>);
    if (!user)
        return <Navigate to="/login" replace/>;
    return <Outlet />;
}
