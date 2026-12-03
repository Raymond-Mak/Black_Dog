import { tr } from "../../i18n";
// =====================================================
// PLAN §23 — Tutor 快捷按钮
// =====================================================
export const DEFAULT_QUICK_ACTIONS: string[] = [
  "解释当前步骤",
  "举一个例子",
  "指出我可能的误区",
  "问我一个检查题",
  "用课程资料回答",
  "把它讲得更简单",
];

export default function TutorQuickActions({
  actions,
  disabled,
  onPick,
}: {
  actions: string[];
  disabled?: boolean;
  onPick: (a: string) => void;
}) {
  return (
    <div className="learn-tutor-quick">
      {actions.map((a) => (
        <button
          key={a}
          className="secondary learn-quick-btn"
          disabled={disabled}
          onClick={() => onPick(tr(a))}
        >
          {tr(a)}
        </button>
      ))}
    </div>
  );
}
