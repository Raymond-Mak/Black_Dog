import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppStore } from "../store/AppStore";
import type {
  AnyQuestion,
  AnswerRecord,
  TutorChatMessage,
  UserAnswer,
} from "../types";
import { api } from "../api/client";
import { Icon, PageHeader, EmptyState, Alert } from "../components/ui";
import { MarkdownBlock } from "../components/learning/markdown";
import TutorChatPanel from "../components/learning/TutorChatPanel";

export default function ResultPage() {
  const { currentSession, records, profile } = useAppStore();
  const navigate = useNavigate();

  // 找到本次 session 的记录
  const sessionRecords = useMemo<AnswerRecord[]>(() => {
    if (!currentSession) return [];
    return records.filter((r) => r.quizSessionId === currentSession.id);
  }, [records, currentSession]);

  // ---- Result 页 Tutor 复盘状态（复用 TutorChatPanel）----
  const [tutorMessages, setTutorMessages] = useState<TutorChatMessage[]>([]);
  const [tutorBusy, setTutorBusy] = useState(false);

  const reloadTutorMessages = useCallback(async (sid: string) => {
    try {
      setTutorMessages(await api.listResultTutorMessages(sid));
    } catch {
      setTutorMessages([]);
    }
  }, []);

  useEffect(() => {
    if (currentSession) {
      void reloadTutorMessages(currentSession.id);
    } else {
      setTutorMessages([]);
    }
  }, [currentSession?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleTutorSend = async (message: string) => {
    if (!currentSession) return;
    const sid = currentSession.id;
    const branchId = currentSession.branchId;
    // 乐观追加用户消息
    const tempUser: TutorChatMessage = {
      id: `tmp_u_${Date.now()}`,
      sessionId: sid,
      branchId,
      stepId: "",
      role: "user",
      content: message,
      createdAt: new Date().toISOString(),
    };
    setTutorMessages((prev) => [...prev, tempUser]);
    setTutorBusy(true);
    try {
      const res = await api.sendResultTutorChat(sid, message);
      setTutorMessages(res.messages);
    } catch (e) {
      setTutorMessages((prev) => [
        ...prev,
        {
          id: `tmp_e_${Date.now()}`,
          sessionId: sid,
          branchId,
          stepId: "",
          role: "assistant",
          content: `（回答失败：${
            e instanceof Error ? e.message : String(e)
          }）`,
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setTutorBusy(false);
    }
  };

  if (!currentSession || sessionRecords.length === 0) {
    return (
      <div>
        <PageHeader title="Result 评分结果" />
        <EmptyState
          icon="result"
          title="暂无结果"
          hint={<>请先完成 <a href="#/quiz">Quiz</a>。</>}
        />
      </div>
    );
  }

  const totalScore = sessionRecords.reduce((s, r) => s + r.score, 0);
  const totalMax = sessionRecords.reduce((s, r) => s + r.totalPoints, 0);
  const ratio = totalMax > 0 ? totalScore / totalMax : 0;

  const branchStat = profile.branchStats.find(
    (b) => b.branchId === currentSession.branchId,
  );

  // 推荐训练方向：本次错误概念 + profile 已知 weak concepts
  const errorConcepts = Array.from(
    new Set(
      sessionRecords
        .filter((r) => r.score < r.totalPoints)
        .flatMap((r) => r.targetConcepts),
    ),
  );
  const recommendations = [
    ...errorConcepts,
    ...(branchStat?.recentWeakConcepts ?? []),
  ].slice(0, 5);

  const questionsById = new Map(currentSession.questions.map((q) => [q.id, q]));

  const passTone = ratio >= 0.6 ? "var(--success)" : ratio >= 0.4 ? "var(--warn)" : "var(--danger)";

  return (
    <div>
      <PageHeader
        title="Result 评分结果"
        subtitle={<>分支：{currentSession.modelName} · Session <span className="mono">{currentSession.id}</span></>}
      />

      {/* 两栏布局：左题目详情 / 右 Black Dog 复盘助教
          两栏同高、各自内部滚动（grid + align-items:stretch + 内层 overflow:auto） */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 380px",
          gap: "var(--sp-4)",
          alignContent: "stretch",
          alignItems: "stretch",
          height: "calc(100vh - 220px)",
          minHeight: 500,
        }}
      >
        {/* 左栏：外层固定高度，内层 overflow:auto 滚动 */}
        <div
          style={{
            minWidth: 0,
            minHeight: 0,
            height: "100%",
            overflowY: "auto",
            paddingRight: 4,
          }}
        >
          <div className="summary-grid">
            <div className="stat">
              <div className="label">总分</div>
              <div className="value">{totalScore} / {totalMax}</div>
            </div>
            <div className="stat">
              <div className="label">得分率</div>
              <div className="value" style={{ color: passTone }}>{(ratio * 100).toFixed(0)}%</div>
            </div>
            <div className="stat">
              <div className="label">掌握度 (branch)</div>
              <div className="value">{((branchStat?.overallMastery ?? 0) * 100).toFixed(0)}%</div>
            </div>
          </div>

          <h3 className="section-title" style={{ marginTop: 8 }}>题目详情</h3>
          {sessionRecords.map((r, idx) => (
            <RecordDetail
              key={r.id}
              index={idx}
              record={r}
              question={questionsById.get(r.questionId)}
            />
          ))}

          <div className="card">
            <h3>薄弱知识点 & 下一轮推荐</h3>
            {recommendations.length === 0 ? (
              <Alert tone="success">本次没有发现薄弱知识点，继续保持！</Alert>
            ) : (
              <ul className="clean">
                {recommendations.map((c) => (
                  <li key={c}>
                    <Icon name="alert" size={13} style={{ color: "var(--warn)", verticalAlign: -2, marginRight: 4 }} />
                    <strong>{c}</strong> — 下一轮建议提升该概念题目的比例
                  </li>
                ))}
              </ul>
            )}
            <div className="row" style={{ marginTop: 12 }}>
              <button onClick={() => navigate("/quiz-setup")} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Icon name="refresh" size={16} /> 再来一轮（基于薄弱点）
              </button>
              <button
                className="secondary"
                onClick={() => navigate("/history")}
                style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
              >
                <Icon name="history" size={16} /> 查看 History
              </button>
            </div>
          </div>
        </div>

        {/* 右栏：Black Dog 复盘助教，TutorChatPanel 内部已有 flex/overflow 结构 */}
        <div style={{ height: "100%", minHeight: 0 }}>
          <TutorChatPanel
            messages={tutorMessages}
            busy={tutorBusy}
            onSend={handleTutorSend}
          />
        </div>
      </div>
    </div>
  );
}

function RecordDetail({
  index,
  record,
  question,
}: {
  index: number;
  record: AnswerRecord;
  question?: AnyQuestion;
}) {
  const passed = record.score >= record.totalPoints;
  return (
    <div className="card">
      <div className="meta">
        题 {index + 1} ·{" "}
        <span className={`tag ${record.questionType}`}>
          {record.questionType}
        </span>
        {record.targetConcepts.map((c) => (
          <span key={c} className="tag">
            {c}
          </span>
        ))}
        <span
          className={`score-pill ${passed ? "pass" : "fail"}`}
          style={{ marginLeft: 6 }}
        >
          {record.score} / {record.totalPoints}
        </span>
      </div>
      <div style={{ fontWeight: 600, marginBottom: 8 }}>
        <MarkdownBlock content={question?.stem ?? record.questionId} />
      </div>

      <UserAnswerView answer={record.userAnswer} question={question} />

      <div
        className="card-inset"
        style={{
          background: "var(--bg)",
          borderLeft: "3px solid var(--success)",
          padding: "8px 12px",
          margin: "8px 0",
          borderRadius: "0 var(--r-sm) var(--r-sm) 0",
        }}
      >
        <strong style={{ color: "var(--success)" }}>✓ 标准答案：</strong>
        <div style={{ marginTop: 4 }}>
          <StandardAnswer record={record} question={question} />
        </div>
      </div>
      <div style={{ marginTop: 8 }}>
        <strong>评分理由：</strong>
        <div style={{ marginTop: 4 }}>
          <MarkdownBlock content={record.scoringReason} />
        </div>
      </div>
      {record.detectedErrors.length > 0 && (
        <div>
          <strong>错因诊断：</strong>
          <ul className="clean">
            {record.detectedErrors.map((e, i) => (
              <li key={i}>
                <span className="tag danger">{e.errorType}</span>
                {e.description}（concept: {e.concept}）
              </li>
            ))}
          </ul>
        </div>
      )}
      {question && (
        <div className="muted" style={{ marginTop: 10 }}>
          <strong style={{ color: "var(--text)" }}>解析：</strong>
          <div style={{ marginTop: 4 }}>
            <MarkdownBlock content={question.explanation} />
          </div>
        </div>
      )}
    </div>
  );
}

function UserAnswerView({
  answer,
  question,
}: {
  answer: UserAnswer;
  question?: AnyQuestion;
}) {
  if (answer.type === "choice") {
    const sel = answer.selectedOptionIds[0] ?? "（未选）";
    const text = question
      ? question.type === "choice"
        ? question.options.find((o) => o.id === sel)?.text
        : undefined
      : undefined;
    return (
      <p>
        <strong>你的答案：</strong>
        {sel}
        {text ? ` · ${text}` : ""}
      </p>
    );
  }
  if (answer.type === "short_answer" || answer.type === "analysis") {
    return (
      <p>
        <strong>你的答案：</strong>
        {answer.text || "（空）"}
      </p>
    );
  }
  // calculation
  return (
    <p>
      <strong>你的答案：</strong>
      {answer.finalAnswer || "（空）"}
      {answer.steps ? (
        <span className="muted"> · 步骤已提交</span>
      ) : null}
    </p>
  );
}

function StandardAnswer({
  record,
  question,
}: {
  record: AnswerRecord;
  question?: AnyQuestion;
}) {
  if (!question)
    return <span className="mono">{JSON.stringify(record.correctAnswer)}</span>;
  if (question.type === "choice") {
    const id = question.correctOptionIds[0];
    const opt = question.options.find((o) => o.id === id);
    return (
      <div>
        <span className="tag success" style={{ marginRight: 6 }}>{id}</span>
        {opt?.text && <MarkdownBlock content={opt.text} />}
      </div>
    );
  }
  if (question.type === "short_answer" || question.type === "analysis") {
    return (
      <div>
        {question.referenceAnswer && (
          <MarkdownBlock content={question.referenceAnswer} />
        )}
        {question.keyPoints.length > 0 && (
          <div className="muted" style={{ marginTop: 6, fontSize: 13 }}>
            得分点：{question.keyPoints.join(" / ")}
          </div>
        )}
      </div>
    );
  }
  // calculation
  return (
    <div>
      <span style={{ fontSize: 16 }}>
        <strong>{question.expectedResult.value}</strong>
        {question.expectedResult.unit ? ` ${question.expectedResult.unit}` : ""}
        {question.tolerance ? (
          <span className="muted"> （容差 ±{question.tolerance}）</span>
        ) : null}
      </span>
      {question.solutionSteps && question.solutionSteps.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <span className="muted">推导：</span>
          <ol style={{ paddingLeft: 20, marginTop: 4 }}>
            {question.solutionSteps.map((s, i) => (
              <li key={i}>
                <MarkdownBlock content={s} />
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
