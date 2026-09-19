// =====================================================
// PLAN §21 — 左侧步骤侧栏
//  - 显示所有 step 的类型 / 标题
//  - 当前步骤高亮
//  - micro_check 已完成标记 ✓/✗
// =====================================================
import type { LearningSession, MicroCheckResult } from "../../types";
import { isExtension, payloadLabel } from "./learningShared";

export interface LearningStepSidebarProps {
  session: LearningSession;
  microCheckResults: MicroCheckResult[];
  onPick: (idx: number) => void;
}

export default function LearningStepSidebar({
  session,
  microCheckResults,
  onPick,
}: LearningStepSidebarProps) {
  const microDone = microCheckResults.length > 0;
  return (
    <nav className="learn-sidebar">
      {session.steps.map((s, i) => {
        const isCurrent = i === session.currentStepIndex;
        const isMicro = s.type === "micro_check";
        const microState = isMicro
          ? microDone
            ? "done"
            : "pending"
          : null;
        return (
          <button
            key={s.id}
            type="button"
            className={`learn-side-item${isCurrent ? " current" : ""}${microState === "done" ? " done" : ""}`}
            onClick={() => onPick(i)}
            aria-current={isCurrent ? "step" : undefined}
          >
            <span className="learn-side-idx">
              {microState === "done" ? "✓" : i + 1}
            </span>
            <span className="learn-side-label">
              <strong>{payloadLabel(s.type)}</strong>
              {isExtension(s.type) && (
                <span className="tag extension" style={{ marginLeft: 6 }}>
                  扩展
                </span>
              )}
              <span className="muted" style={{ fontSize: 11 }}>
                {" "}
                · {s.title}
              </span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}
