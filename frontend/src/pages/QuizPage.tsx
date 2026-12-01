import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useAppStore } from "../store/AppStore";
import type {
  AnyQuestion,
  QuizSessionSummary,
  UserAnswer,
} from "../types";
import { Icon, PageHeader, EmptyState, Alert, Spinner } from "../components/ui";
import { MarkdownBlock } from "../components/learning/markdown";

export default function QuizPage() {
  const {
    currentSession,
    submitAnswers,
    submitting,
    submitError,
    lastGenerationInfo,
    thinkingMap,
    resumeQuizSession,
  } = useAppStore();
  const navigate = useNavigate();
  const [answers, setAnswers] = useState<Record<string, UserAnswer>>({});
  const [quizHistory, setQuizHistory] = useState<QuizSessionSummary[]>([]);
  const [resumingId, setResumingId] = useState<string | null>(null);

  const reloadQuizHistory = useCallback(async () => {
    try {
      setQuizHistory(await api.listQuizSessions());
    } catch {
      setQuizHistory([]);
    }
  }, []);

  useEffect(() => {
    void reloadQuizHistory();
  }, [reloadQuizHistory]);

  const handleResumeQuiz = async (s: QuizSessionSummary) => {
    setResumingId(s.id);
    try {
      const full = await api.getQuizSession(s.id);
      resumeQuizSession(full);
      setAnswers({}); // 清空作答状态，重新答历史题目
      sessionStorage.setItem("selectedBranchId", s.branchId);
    } catch (e) {
      alert(
        `恢复失败：${e instanceof Error ? e.message : String(e)}`,
      );
    } finally {
      setResumingId(null);
    }
  };

  if (!currentSession || currentSession.questions.length === 0) {
    return (
      <div>
        <PageHeader title="答题" />
        <EmptyState
          icon="quiz"
          title="尚未生成题目"
          hint={<><button onClick={() => navigate("/quiz-setup")}>设置本轮练习</button><br /><span>也可以从下方历史练习中恢复。</span></>}
        />
        <QuizHistorySection
          sessions={quizHistory}
          branches={thinkingMap.branches}
          resumingId={resumingId}
          onResume={handleResumeQuiz}
          onRefresh={() => void reloadQuizHistory()}
        />
      </div>
    );
  }

  const setChoice = (qid: string, oid: string) =>
    setAnswers((p) => ({
      ...p,
      [qid]: { type: "choice", selectedOptionIds: [oid] },
    }));

  const setFreeText = (qid: string, type: "short_answer" | "analysis", v: string) =>
    setAnswers((p) => ({ ...p, [qid]: { type, text: v } }));

  const setCalc = (qid: string, finalAnswer: string, steps: string) =>
    setAnswers((p) => ({
      ...p,
      [qid]: { type: "calculation", finalAnswer, steps },
    }));

  const handleSubmit = async () => {
    const resultId = await submitAnswers(currentSession.id, answers);
    if (resultId) {
      sessionStorage.setItem("lastResultId", resultId);
      navigate("/result");
    }
  };

  const answeredCount = Object.keys(answers).length;

  return (
    <div>
      <PageHeader
        title="答题"
        subtitle={<>分支：{currentSession.modelName} · 题目数 {currentSession.questions.length} · 已作答 {answeredCount}</>}
      />

      {lastGenerationInfo &&
        (lastGenerationInfo.retried ||
          lastGenerationInfo.dropped.length > 0) && (
          <Alert tone="warn">
            <strong>题目已完成检查</strong>
            <div style={{ marginTop: 4 }}>
              重试：{lastGenerationInfo.retried ? "是" : "否"} ｜ 最终丢弃题目数：{lastGenerationInfo.dropped.length}
            </div>
            {lastGenerationInfo.dropped.length > 0 && (
              <ul className="clean" style={{ marginTop: 6 }}>
                {lastGenerationInfo.dropped.map((d, i) => (
                  <li key={i} className="muted">{d.errors.join("；")}</li>
                ))}
              </ul>
            )}
          </Alert>
        )}

      <div className="row quiz-submit-bar" aria-label="作答进度与提交">
        <span>已作答 <strong>{answeredCount} / {currentSession.questions.length}</strong> 题</span>
        <button onClick={handleSubmit} disabled={answeredCount === 0 || submitting}>
          {submitting ? <><Spinner label="评分中" /> 评分中...</> : <><Icon name="result" size={16} /> 提交答案</>}
        </button>
      </div>

      {currentSession.questions.map((q, idx) => (
        <QuestionCard
          key={q.id}
          index={idx}
          question={q}
          answer={answers[q.id]}
          onChoice={(oid) => setChoice(q.id, oid)}
          onFreeText={(t, v) => setFreeText(q.id, t, v)}
          onCalc={(fa, st) => setCalc(q.id, fa, st)}
        />
      ))}

      <div className="row">
        {submitError && (
          <Alert tone="danger">提交失败：{submitError}</Alert>
        )}
        <span className="muted">提交后可查看评分、错因与下一轮练习建议。</span>
      </div>

      {/* 历史生成的 Quiz（PLAN §32）—— 已持久化到磁盘，可点开重做，不重新生成 */}
      <QuizHistorySection
        sessions={quizHistory}
        branches={thinkingMap.branches}
        resumingId={resumingId}
        onResume={handleResumeQuiz}
        onRefresh={() => void reloadQuizHistory()}
      />
    </div>
  );
}

// =====================================================
// 历史生成的 Quiz（按 branch 分组）
// =====================================================
function QuizHistorySection({
  sessions,
  branches,
  resumingId,
  onResume,
  onRefresh,
}: {
  sessions: QuizSessionSummary[];
  branches: { id: string; modelName: string }[];
  resumingId: string | null;
  onResume: (s: QuizSessionSummary) => void;
  onRefresh: () => void;
}) {
  if (sessions.length === 0) return null;

  const branchOrder = new Map(branches.map((b, i) => [b.id, i]));
  const groups = new Map<string, QuizSessionSummary[]>();
  for (const s of sessions) {
    const arr = groups.get(s.branchId) ?? [];
    arr.push(s);
    groups.set(s.branchId, arr);
  }
  const groupEntries = Array.from(groups.entries()).sort((a, b) => {
    const ia = branchOrder.get(a[0]) ?? 9999;
    const ib = branchOrder.get(b[0]) ?? 9999;
    return ia - ib;
  });

  return (
    <div className="card" style={{ marginTop: 24 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <Icon name="history" size={16} /> 历史生成的 Quiz（{sessions.length}）
        </h3>
        <button className="secondary" onClick={onRefresh} style={{ display: "inline-flex", alignItems: "center", gap: 6 }} aria-label="刷新历史">
          <Icon name="refresh" size={14} /> 刷新
        </button>
      </div>
      <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>
        点击可加载历史题目继续作答，无需重新生成。
      </p>

      {groupEntries.map(([branchId, list]) => {
        const branch = branches.find((b) => b.id === branchId);
        const name = branch?.modelName ?? `分支 ${branchId}`;
        return (
          <div key={branchId} style={{ marginTop: 14 }}>
            <h4 style={{ margin: "0 0 8px", fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>
              <Icon name="map" size={14} style={{ color: "var(--muted)" }} /> {name}
            </h4>
            <ul className="clean">
              {list.map((s) => (
                <li
                  key={s.id}
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  <span className="muted mono" style={{ fontSize: 11 }}>
                    {formatDate(s.createdAt)}
                  </span>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {s.questionCount} 题
                  </span>
                  {s.submitted ? (
                    <span className="tag success">✓ 已提交 {s.totalScore}/{s.maxScore}</span>
                  ) : (
                    <span className="tag warn">未提交</span>
                  )}
                  <button
                    className="secondary"
                    style={{ marginLeft: "auto" }}
                    disabled={resumingId === s.id}
                    onClick={() => onResume(s)}
                  >
                    {resumingId === s.id ? "加载中…" : "恢复 Quiz →"}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
      d.getMinutes(),
    )}`;
  } catch {
    return iso;
  }
}

function QuestionCard({
  index,
  question,
  answer,
  onChoice,
  onFreeText,
  onCalc,
}: {
  index: number;
  question: AnyQuestion;
  answer: UserAnswer | undefined;
  onChoice: (oid: string) => void;
  onFreeText: (type: "short_answer" | "analysis", v: string) => void;
  onCalc: (finalAnswer: string, steps: string) => void;
}) {
  const selectedId =
    answer && answer.type === "choice"
      ? answer.selectedOptionIds[0]
      : undefined;
  const freeText =
    answer && (answer.type === "short_answer" || answer.type === "analysis")
      ? answer.text
      : "";
  const calcFinal =
    answer && answer.type === "calculation" ? answer.finalAnswer : "";
  const calcSteps =
    answer && answer.type === "calculation" ? answer.steps ?? "" : "";

  return (
    <div className="card">
      <div className="meta">
        题 {index + 1} ·{" "}
        <span className={`tag ${question.type}`}>{({ choice: "选择题", short_answer: "简答题", analysis: "分析题", calculation: "计算题" } as Record<string, string>)[question.type] ?? question.type}</span>
        <span className={`tag ${({ easy: "基础", medium: "综合", hard: "挑战" })[question.difficulty]}`}>
          {({ easy: "基础", medium: "综合", hard: "挑战" })[question.difficulty]}
        </span>
        {question.targetConcepts.map((c) => (
          <span key={c} className="tag">
            {c}
          </span>
        ))}
        <span className="muted" style={{ marginLeft: 6 }}>
          分值 {question.scoring.totalPoints}
        </span>
      </div>
      <div style={{ fontWeight: 600, marginBottom: 8 }}>
        <MarkdownBlock content={question.stem} />
      </div>

      {question.type === "choice" && (
        <div>
          {question.options.map((opt) => (
            <label
              key={opt.id}
              className={
                "option-row" +
                (selectedId === opt.id ? " selected" : "")
              }
            >
              <input
                type="radio"
                name={`q_${question.id}`}
                checked={selectedId === opt.id}
                onChange={() => onChoice(opt.id)}
                style={{ width: "auto", marginTop: 4 }}
              />
              <span>
                <strong>{opt.id}.</strong>{" "}
                <span style={{ display: "inline-block", verticalAlign: "top" }}>
                  <MarkdownBlock content={opt.text} />
                </span>
              </span>
            </label>
          ))}
        </div>
      )}

      {(question.type === "short_answer" || question.type === "analysis") && (
        <div className="field">
          <label>
            {question.type === "analysis"
              ? "请写出你的分析与论证"
              : "请写出你的答案"}
          </label>
          <textarea
            value={freeText}
            onChange={(e) =>
              onFreeText(
                question.type as "short_answer" | "analysis",
                e.target.value,
              )
            }
            placeholder={
              question.type === "analysis"
                ? "写出推理与论证过程..."
                : "简要作答..."
            }
            rows={question.type === "analysis" ? 6 : 3}
          />
        </div>
      )}

      {question.type === "calculation" && (
        <div>
          <div className="meta">
            已知条件：
            {question.variables.map((v) => (
              <span key={v.symbol} className="tag mono">
                {v.symbol}={v.value}
                {v.unit ?? ""}
              </span>
            ))}
          </div>
          <div className="field">
            <label>最终答案</label>
            <input
              value={calcFinal}
              onChange={(e) => onCalc(e.target.value, calcSteps)}
              placeholder="例如：5.00"
            />
          </div>
          <div className="field">
            <label>解题步骤</label>
            <textarea
              value={calcSteps}
              onChange={(e) => onCalc(calcFinal, e.target.value)}
              placeholder="写出推导过程..."
            />
          </div>
        </div>
      )}
    </div>
  );
}
