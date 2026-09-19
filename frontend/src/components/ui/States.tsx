// =====================================================
// Shared state primitives (loading / empty / error / spinner)
// Minimum-intrusion helpers used across pages.
// =====================================================
import Icon, { type IconName } from "./Icon";
import type { JobProgress } from "../../types";

export function Spinner({ size = 16, label }: { size?: number; label?: string }) {
  return (
    <span className="spinner" style={{ width: size, height: size }} aria-hidden="true">
      {label ? <span className="sr-only">{label}</span> : null}
    </span>
  );
}

export function TypingDots({ label = "AI 正在思考" }: { label?: string }) {
  return (
    <span className="typing" role="status" aria-label={label}>
      <span />
      <span />
      <span />
    </span>
  );
}

export interface EmptyStateProps {
  icon?: IconName;
  title: string;
  hint?: React.ReactNode;
  action?: React.ReactNode;
}

export function EmptyState({ icon, title, hint, action }: EmptyStateProps) {
  return (
    <div className="empty" role="status">
      {icon ? (
        <Icon name={icon} size={28} style={{ color: "var(--muted)" }} />
      ) : null}
      <p className="empty-title">{title}</p>
      {hint ? <p className="empty-hint muted">{hint}</p> : null}
      {action ? <div style={{ marginTop: 4 }}>{action}</div> : null}
    </div>
  );
}

export interface AlertProps {
  tone?: "warn" | "danger" | "success" | "info";
  icon?: IconName;
  children: React.ReactNode;
}

const TONE_ICON: Record<NonNullable<AlertProps["tone"]>, IconName> = {
  warn: "alert",
  danger: "alert",
  success: "check",
  info: "info",
};

export function Alert({ tone = "info", icon, children }: AlertProps) {
  return (
    <div className={`alert ${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <Icon name={icon ?? TONE_ICON[tone]} size={16} style={{ marginTop: 2, flexShrink: 0 }} />
      <div style={{ minWidth: 0 }}>{children}</div>
    </div>
  );
}

// Card skeleton list for loading states
export function CardSkeleton({ count = 2 }: { count?: number }) {
  return (
    <div aria-busy="true" aria-label="加载中">
      {Array.from({ length: count }).map((_, i) => (
        <div className="card" key={i}>
          <div className="skeleton line" style={{ width: "35%", height: 16 }} />
          <div style={{ marginTop: 12 }}>
            <div className="skeleton line" />
            <div className="skeleton line short" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, flexWrap: "wrap", marginBottom: 24 }}>
      <div style={{ minWidth: 0 }}>
        <h2 className="page-title">{title}</h2>
        {subtitle ? <p className="page-subtitle" style={{ marginBottom: 0 }}>{subtitle}</p> : null}
      </div>
      {actions ? <div className="row" style={{ justifyContent: "flex-end" }}>{actions}</div> : null}
    </div>
  );
}

// =====================================================
// ProgressIndicator — LLM 长任务进度条
// 显示：stage 文本 + (可选) current/total + 百分比进度条
// =====================================================
export interface ProgressIndicatorProps {
  progress: JobProgress;
  /** 标题前缀，默认「生成进度」 */
  label?: string;
}

export function ProgressIndicator({
  progress,
  label = "生成进度",
}: ProgressIndicatorProps) {
  const hasTotal =
    typeof progress.total === "number" &&
    typeof progress.current === "number" &&
    progress.total > 0;
  const pct = hasTotal
    ? Math.min(
        100,
        Math.max(0, Math.round(((progress.current ?? 0) / (progress.total ?? 1)) * 100)),
      )
    : null;

  return (
    <div
      className="progress-indicator"
      role="status"
      aria-live="polite"
      aria-label={`${label}：${progress.stage}`}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          marginBottom: 6,
          flexWrap: "wrap",
        }}
      >
        <Spinner size={14} />
        <strong style={{ fontSize: 13 }}>{label}</strong>
        <span className="muted" style={{ fontSize: 12 }}>
          {progress.stage}
          {hasTotal ? `（${progress.current}/${progress.total}）` : null}
        </span>
        {pct !== null && (
          <span className="mono" style={{ fontSize: 11, marginLeft: "auto" }}>
            {pct}%
          </span>
        )}
      </div>
      {pct !== null && (
        <div
          className="progress-bar"
          style={{
            height: 6,
            background: "var(--border)",
            borderRadius: 999,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: `${pct}%`,
              height: "100%",
              background: "var(--accent, #F59E0B)",
              borderRadius: 999,
              transition: "width 300ms ease",
            }}
          />
        </div>
      )}
    </div>
  );
}
