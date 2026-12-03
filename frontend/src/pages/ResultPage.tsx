import { tr } from "../i18n";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppStore } from "../store/AppStore";
import type { AnyQuestion, AnswerRecord, TutorChatMessage, UserAnswer, } from "../types";
import { api } from "../api/client";
import { Icon, PageHeader, EmptyState } from "../components/ui";
import { MarkdownBlock } from "../components/learning/markdown";
import TutorChatPanel from "../components/learning/TutorChatPanel";
export default function ResultPage() {
    const { currentSession, records, profile } = useAppStore();
    const navigate = useNavigate();
    // 找到本次 session 的记录
    const sessionRecords = useMemo<AnswerRecord[]>(() => {
        if (!currentSession)
            return [];
        return records.filter((r) => r.quizSessionId === currentSession.id);
    }, [records, currentSession]);
    // ---- Result 页 Tutor 复盘状态（复用 TutorChatPanel）----
    const [tutorMessages, setTutorMessages] = useState<TutorChatMessage[]>([]);
    const [tutorBusy, setTutorBusy] = useState(false);
    const [tutorOpen, setTutorOpen] = useState(false);
    const reloadTutorMessages = useCallback(async (sid: string) => {
        try {
            setTutorMessages(await api.listResultTutorMessages(sid));
        }
        catch {
            setTutorMessages([]);
        }
    }, []);
    useEffect(() => {
        if (currentSession) {
            void reloadTutorMessages(currentSession.id);
        }
        else {
            setTutorMessages([]);
        }
    }, [currentSession?.id]); // eslint-disable-line react-hooks/exhaustive-deps
    const handleTutorSend = async (message: string) => {
        if (!currentSession)
            return;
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
        }
        catch (e) {
            setTutorMessages((prev) => [
                ...prev,
                {
                    id: `tmp_e_${Date.now()}`,
                    sessionId: sid,
                    branchId,
                    stepId: "",
                    role: "assistant",
                    content: tr("（回答失败：{0}）", [e instanceof Error ? e.message : String(e)]),
                    createdAt: new Date().toISOString(),
                },
            ]);
        }
        finally {
            setTutorBusy(false);
        }
    };
    if (!currentSession || sessionRecords.length === 0) {
        return (<div>
        <PageHeader title={tr("Result 评分结果")}/>
        <EmptyState icon="result" title={tr("暂无结果")} hint={<button onClick={() => navigate("/quiz")}>{tr("前往答题")}</button>}/>
      </div>);
    }
    const totalScore = sessionRecords.reduce((s, r) => s + r.score, 0);
    const totalMax = sessionRecords.reduce((s, r) => s + r.totalPoints, 0);
    const ratio = totalMax > 0 ? totalScore / totalMax : 0;
    const branchStat = profile.branchStats.find((b) => b.branchId === currentSession.branchId);
    // 推荐训练方向：本次错误概念 + profile 已知 weak concepts
    const errorConcepts = Array.from(new Set(sessionRecords
        .filter((r) => r.score < r.totalPoints)
        .flatMap((r) => r.targetConcepts)));
    const recommendations = Array.from(new Set([
        ...errorConcepts,
        ...(branchStat?.recentWeakConcepts ?? []),
    ])).slice(0, 5);
    const wrongRecords = sessionRecords.filter((r) => r.score < r.totalPoints);
    const correctRecords = sessionRecords.filter((r) => r.score >= r.totalPoints);
    const startPractice = () => {
        sessionStorage.setItem("selectedBranchId", currentSession.branchId);
        sessionStorage.removeItem("learningRecommendedQuizSetup");
        navigate("/quiz-setup");
    };
    const questionsById = new Map(currentSession.questions.map((q) => [q.id, q]));
    const passTone = ratio >= 0.6 ? "var(--success)" : ratio >= 0.4 ? "var(--warn)" : "var(--danger)";
    return (<div className="result-page">
      <PageHeader title={tr("本次学习诊断")} subtitle={currentSession.modelName} actions={<button className="secondary" aria-expanded={tutorOpen} onClick={() => setTutorOpen((open) => !open)}>
            <Icon name="tutor" size={16}/> {tutorOpen ? tr("收起复盘助教") : tr("和助教复盘")}
          </button>}/>

      <section className="card practice-summary" aria-labelledby="result-diagnosis">
        <div className="practice-summary-heading">
          <div>
            <h3 id="result-diagnosis">{wrongRecords.length > 0 ? tr("有 {0} 道题值得重点复习", [wrongRecords.length]) : tr("本轮题目全部答对")}</h3>
            <p className="muted">{recommendations.length > 0 ? tr("下一轮从这些概念开始，补上理解中的缺口。") : tr("可以继续练习，检验对模型的迁移与应用。")} </p>
          </div>
          <button onClick={startPractice}>
            <Icon name="refresh" size={16}/> {recommendations.length > 0 ? tr("练习薄弱知识点") : tr("继续练习")}
          </button>
        </div>
        {recommendations.length > 0 && (<div className="row" aria-label={tr("建议复习的概念")}>
            {recommendations.map((concept) => <span key={concept} className="tag warn">{concept}</span>)}
          </div>)}
        <div className="result-metrics">
          <span>{tr("本次得分")}<strong>{totalScore} / {totalMax}</strong></span>
          <span>{tr("得分率")}<strong style={{ color: passTone }}>{(ratio * 100).toFixed(0)}%</strong></span>
          {branchStat && <span>{tr("累计掌握度")}<strong>{(branchStat.overallMastery * 100).toFixed(0)}%</strong></span>}
          <button className="link-btn" onClick={() => navigate("/history")}>{tr("查看学习历史")}</button>
        </div>
      </section>

      <div className={`result-layout${tutorOpen ? " tutor-open" : ""}`}>
        <section className="result-details" aria-label={tr("答题解析")}>
          {wrongRecords.length > 0 && (<>
              <h3 className="section-title">{tr("先看错题与未得满分的题目")}</h3>
              {wrongRecords.map((record) => (<RecordDetail key={record.id} index={sessionRecords.indexOf(record)} record={record} question={questionsById.get(record.questionId)}/>))}
            </>)}
          {correctRecords.length > 0 && (<details className="card correct-records">
              <summary>{tr("已答对 {0} 题 · 查看答案与解析", [correctRecords.length])}</summary>
              <div className="details-content">
                {correctRecords.map((record) => (<RecordDetail key={record.id} index={sessionRecords.indexOf(record)} record={record} question={questionsById.get(record.questionId)}/>))}
              </div>
            </details>)}
        </section>
        {tutorOpen && (<TutorChatPanel messages={tutorMessages} busy={tutorBusy} onSend={handleTutorSend} description={tr("围绕本次作答复盘 · 理解错因与解题思路")}/>)}
      </div>
    </div>);
}
function RecordDetail({ index, record, question, }: {
    index: number;
    record: AnswerRecord;
    question?: AnyQuestion;
}) {
    const passed = record.score >= record.totalPoints;
    return (<div className="card">
      <div className="meta">{tr("第 {0} 题", [index + 1])} ·{" "}
        <span className={`tag ${record.questionType}`}>
          {record.questionType}
        </span>
        {record.targetConcepts.map((c) => (<span key={c} className="tag">
            {c}
          </span>))}
        <span className={`score-pill ${passed ? "pass" : "fail"}`} style={{ marginLeft: 6 }}>
          {record.score} / {record.totalPoints}
        </span>
      </div>
      <div style={{ fontWeight: 600, marginBottom: 8 }}>
        <MarkdownBlock content={question?.stem ?? record.questionId}/>
      </div>

      <UserAnswerView answer={record.userAnswer} question={question}/>

      <div className="card-inset" style={{
            background: "var(--bg)",
            borderLeft: "3px solid var(--success)",
            padding: "8px 12px",
            margin: "8px 0",
            borderRadius: "0 var(--r-sm) var(--r-sm) 0",
        }}>
        <strong style={{ color: "var(--success)" }}>{tr("✓ 标准答案：")}</strong>
        <div style={{ marginTop: 4 }}>
          <StandardAnswer record={record} question={question}/>
        </div>
      </div>
      <div style={{ marginTop: 8 }}>
        <strong>{tr("评分理由：")}</strong>
        <div style={{ marginTop: 4 }}>
          <MarkdownBlock content={record.scoringReason}/>
        </div>
      </div>
      {record.detectedErrors.length > 0 && (<div>
          <strong>{tr("错因诊断：")}</strong>
          <ul className="clean">
            {record.detectedErrors.map((e, i) => (<li key={i}>
                <span className="tag danger">{e.errorType}</span>
                {e.description}（concept: {e.concept}）
              </li>))}
          </ul>
        </div>)}
      {question && (<div className="muted" style={{ marginTop: 10 }}>
          <strong style={{ color: "var(--text)" }}>{tr("解析：")}</strong>
          <div style={{ marginTop: 4 }}>
            <MarkdownBlock content={question.explanation}/>
          </div>
        </div>)}
    </div>);
}
function UserAnswerView({ answer, question, }: {
    answer: UserAnswer;
    question?: AnyQuestion;
}) {
    if (answer.type === "choice") {
        const sel = answer.selectedOptionIds[0] ?? tr("（未选）");
        const text = question
            ? question.type === "choice"
                ? question.options.find((o) => o.id === sel)?.text
                : undefined
            : undefined;
        return (<p>
        <strong>{tr("你的答案：")}</strong>
        {sel}
        {text ? ` · ${text}` : ""}
      </p>);
    }
    if (answer.type === "short_answer" || answer.type === "analysis") {
        return (<p>
        <strong>{tr("你的答案：")}</strong>
        {answer.text || tr("（空）")}
      </p>);
    }
    // calculation
    return (<p>
      <strong>{tr("你的答案：")}</strong>
      {answer.finalAnswer || tr("（空）")}
      {answer.steps ? (<span className="muted">{tr("· 步骤已提交")}</span>) : null}
    </p>);
}
function StandardAnswer({ record, question, }: {
    record: AnswerRecord;
    question?: AnyQuestion;
}) {
    if (!question)
        return <span className="mono">{JSON.stringify(record.correctAnswer)}</span>;
    if (question.type === "choice") {
        const id = question.correctOptionIds[0];
        const opt = question.options.find((o) => o.id === id);
        return (<div>
        <span className="tag success" style={{ marginRight: 6 }}>{id}</span>
        {opt?.text && <MarkdownBlock content={opt.text}/>}
      </div>);
    }
    if (question.type === "short_answer" || question.type === "analysis") {
        return (<div>
        {question.referenceAnswer && (<MarkdownBlock content={question.referenceAnswer}/>)}
        {question.keyPoints.length > 0 && (<div className="muted" style={{ marginTop: 6, fontSize: 13 }}>{tr("得分点：")}{question.keyPoints.join(" / ")}
          </div>)}
      </div>);
    }
    // calculation
    return (<div>
      <span style={{ fontSize: 16 }}>
        <strong>{question.expectedResult.value}</strong>
        {question.expectedResult.unit ? ` ${question.expectedResult.unit}` : ""}
        {question.tolerance ? (<span className="muted">{tr("（容差 ±")}{question.tolerance}）</span>) : null}
      </span>
      {question.solutionSteps && question.solutionSteps.length > 0 && (<div style={{ marginTop: 8 }}>
          <span className="muted">{tr("推导：")}</span>
          <ol style={{ paddingLeft: 20, marginTop: 4 }}>
            {question.solutionSteps.map((s, i) => (<li key={i}>
                <MarkdownBlock content={s}/>
              </li>))}
          </ol>
        </div>)}
    </div>);
}
