import { tr } from "../../i18n";
// =====================================================
// PLAN §21 — 顶部进度条
// =====================================================
import type { LearningSession } from "../../types";
export default function LearningProgressBar({ session, }: {
    session: LearningSession;
}) {
    const total = session.steps.length || 1;
    const cur = session.currentStepIndex;
    const pct = Math.round(((cur + 1) / total) * 100);
    return (<div className="learn-progress">
      <div className="learn-progress-bar">
        <div className="learn-progress-fill" style={{ width: `${pct}%` }}/>
      </div>
      <span className="muted" style={{ fontSize: 12 }}>{tr("步骤")}{cur + 1} / {total}（{pct}%）
      </span>
    </div>);
}
