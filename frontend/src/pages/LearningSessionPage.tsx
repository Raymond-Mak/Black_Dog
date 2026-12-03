import { tr } from "../i18n";
// =====================================================
// PLAN §20 — LearningSessionPage 主页面
//  - 路由 /learn/:branchId
//  - 顶部：模型名 + 学科 + 学习类型 + 进度 + 进入 Quiz
//  - 左侧：步骤侧栏 + 步骤内容 + Prev/Next
//  - 右侧：AI Tutor 聊天
// =====================================================
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import { Icon, Alert, Spinner, CardSkeleton, ProgressIndicator, } from "../components/ui";
import LearningProgressBar from "../components/learning/LearningProgressBar";
import LearningStepContent from "../components/learning/LearningStepContent";
import LearningStepSidebar from "../components/learning/LearningStepSidebar";
import TutorChatPanel from "../components/learning/TutorChatPanel";
import type { JobProgress, LearningSession, MicroCheckAnswer, RecommendedQuizSetup, TutorChatMessage, } from "../types";
// sessionStorage keys：跨页面传递（PLAN §24 / §26）
const SS_RECOMMEND = "learningRecommendedQuizSetup";
const SS_LEARNING_SESSION_ID = "learningSessionId";
export default function LearningSessionPage() {
    const { branchId } = useParams<{
        branchId: string;
    }>();
    const navigate = useNavigate();
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [session, setSession] = useState<LearningSession | null>(null);
    const [tutorMessages, setTutorMessages] = useState<TutorChatMessage[]>([]);
    const [buildProgress, setBuildProgress] = useState<JobProgress | null>(null);
    const jobPollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [tutorBusy, setTutorBusy] = useState(false);
    const [submittingMicro, setSubmittingMicro] = useState(false);
    const [completing, setCompleting] = useState(false);
    const [stepSaving, setStepSaving] = useState(false);
    const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 1100);
    const [tutorOpen, setTutorOpen] = useState(() => window.innerWidth >= 1440);
    // 直接控制右侧 AI Tutor 的宽度（左侧 .learn-main 用 1fr 自动占剩余空间）
    // 这样拖拽语义直观：把分隔条往左拉 → tutor 变宽、内容变窄；往右拉 → 反之
    // 步骤目录 .learn-sidebar 在 .learn-main 内部固定 200px，不受影响
    const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
    const [bodyWidth, setBodyWidth] = useState(0);
    const [tutorPx, setTutorPx] = useState<number>(() => {
        const saved = Number(localStorage.getItem("learnTutorPx"));
        return Number.isFinite(saved) && saved >= 280 && saved <= 900 ? saved : 380;
    });
    const [dragging, setDragging] = useState(false);
    const dragStateRef = useRef<{
        startX: number;
        startTutor: number;
        moveHandler: (e: MouseEvent) => void;
        upHandler: () => void;
    } | null>(null);
    // 实测 .learn-body 宽度（loading 阶段还没渲染，用 callback ref）
    useEffect(() => {
        if (!bodyEl)
            return;
        const update = () => setBodyWidth(bodyEl.clientWidth);
        update();
        const ro = new ResizeObserver(update);
        ro.observe(bodyEl);
        return () => ro.disconnect();
    }, [bodyEl]);
    // tutor 宽度上下限：最小 280；最大 = bodyWidth - 步骤目录 200 - 内容最小 320 - 分隔条 6 - 左右 gap 32
    const stacked = bodyWidth > 0 && bodyWidth < 1040;
    const minTutor = 280;
    const maxTutor = Math.max(minTutor, bodyWidth - 200 - 320 - 6 - 32);
    const effectiveTutor = bodyWidth === 0
        ? tutorPx
        : Math.max(minTutor, Math.min(maxTutor, tutorPx));
    const startSplitDrag = (e: React.MouseEvent<HTMLDivElement>) => {
        if (!tutorOpen)
            return;
        e.preventDefault();
        const startX = e.clientX;
        const startTutor = effectiveTutor;
        const localMax = maxTutor;
        const moveHandler = (ev: MouseEvent) => {
            // 鼠标往左拖（dx<0）→ tutor 变宽
            const dx = ev.clientX - startX;
            const next = Math.max(minTutor, Math.min(localMax, startTutor - dx));
            setTutorPx(next);
        };
        const upHandler = () => {
            setDragging(false);
            window.removeEventListener("mousemove", moveHandler);
            window.removeEventListener("mouseup", upHandler);
            document.body.style.userSelect = "";
            document.body.style.cursor = "";
            dragStateRef.current = null;
        };
        setDragging(true);
        document.body.style.userSelect = "none";
        document.body.style.cursor = "col-resize";
        window.addEventListener("mousemove", moveHandler);
        window.addEventListener("mouseup", upHandler);
        dragStateRef.current = { startX, startTutor, moveHandler, upHandler };
    };
    useEffect(() => {
        if (!dragging) {
            localStorage.setItem("learnTutorPx", String(tutorPx));
            // 清理旧版本的 key，避免下次读到不合法值
            localStorage.removeItem("learnSplitPx");
        }
    }, [tutorPx, dragging]);
    useEffect(() => {
        return () => {
            if (dragStateRef.current) {
                window.removeEventListener("mousemove", dragStateRef.current.moveHandler);
                window.removeEventListener("mouseup", dragStateRef.current.upHandler);
            }
        };
    }, []);
    // 防止 StrictMode 双触发重复创建
    const creatingRef = useRef(false);
    const loadSession = useCallback(async (sessionId: string) => {
        try {
            const { session: s, tutorMessages: msgs } = await api.getLearningSession(sessionId);
            setSession(s);
            setTutorMessages(msgs);
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    }, []);
    // 轮询 Learning 构建任务，完成后载入 session
    const pollLearningJob = useCallback(async (jobId: string, targetBranchId: string) => {
        try {
            const job = await api.getLearningJob(jobId);
            if (job.progress)
                setBuildProgress(job.progress);
            if (job.status === "done" && job.session) {
                setBuildProgress(null);
                const s = job.session;
                setSession(s);
                setTutorMessages([]);
                sessionStorage.setItem(SS_LEARNING_SESSION_ID, s.id);
                sessionStorage.setItem("selectedBranchId", targetBranchId);
                setLoading(false);
                return;
            }
            if (job.status === "error") {
                setBuildProgress(null);
                setError(tr("构建失败：{0}", [job.error ?? tr("未知错误")]));
                setLoading(false);
                return;
            }
            jobPollRef.current = setTimeout(() => void pollLearningJob(jobId, targetBranchId), 1500);
        }
        catch (e) {
            setBuildProgress(null);
            setError(e instanceof Error ? e.message : String(e));
            setLoading(false);
        }
    }, []);
    useEffect(() => {
        return () => {
            if (jobPollRef.current)
                clearTimeout(jobPollRef.current);
        };
    }, []);
    // 创建或恢复 session
    useEffect(() => {
        if (!branchId) {
            setError(tr("缺少 branchId"));
            setLoading(false);
            return;
        }
        if (creatingRef.current)
            return;
        creatingRef.current = true;
        (async () => {
            setLoading(true);
            setError(null);
            try {
                // 如果已有同分支的 session，复用
                const existing = sessionStorage.getItem(SS_LEARNING_SESSION_ID);
                const existingBranch = sessionStorage.getItem("selectedBranchId");
                if (existing && existingBranch === branchId) {
                    await loadSession(existing);
                    setLoading(false);
                    return;
                }
                // 异步构建：POST 立即返回 jobId，轮询拿 session
                setBuildProgress({ stage: tr("排队中…") });
                const { jobId } = await api.createLearningSession(branchId);
                await pollLearningJob(jobId, branchId);
            }
            catch (e) {
                setBuildProgress(null);
                setError(e instanceof Error ? e.message : String(e));
                setLoading(false);
            }
        })();
    }, [branchId, loadSession, pollLearningJob]);
    const persistStep = useCallback(async (next: LearningSession, idx: number) => {
        // 乐观更新，失败回滚
        const prev = session;
        setSession({ ...next, currentStepIndex: idx });
        setStepSaving(true);
        try {
            const { session: fresh } = await api.updateLearningStep(next.id, idx);
            setSession(fresh);
        }
        catch {
            if (prev)
                setSession(prev);
        }
        finally {
            setStepSaving(false);
        }
    }, [session]);
    const goPrev = () => {
        if (!session)
            return;
        if (session.currentStepIndex === 0)
            return;
        void persistStep(session, session.currentStepIndex - 1);
    };
    const goNext = () => {
        if (!session)
            return;
        if (session.currentStepIndex >= session.steps.length - 1)
            return;
        void persistStep(session, session.currentStepIndex + 1);
    };
    const pickStep = (idx: number) => {
        if (!session)
            return;
        if (idx === session.currentStepIndex)
            return;
        void persistStep(session, idx);
    };
    const handleSubmitMicroCheck = async (answers: MicroCheckAnswer[]) => {
        if (!session)
            return;
        setSubmittingMicro(true);
        try {
            const { session: fresh } = await api.submitMicroCheck(session.id, answers);
            setSession(fresh);
            // 把推荐配置存入 sessionStorage，供 Quiz Setup 读取
            if (fresh.recommendedQuizSetup) {
                sessionStorage.setItem(SS_RECOMMEND, JSON.stringify(fresh.recommendedQuizSetup));
            }
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setSubmittingMicro(false);
        }
    };
    const handleTutorSend = async (message: string) => {
        if (!session)
            return;
        const stepId = session.steps[session.currentStepIndex]?.id ?? "";
        // 乐观追加用户消息
        const tempUser: TutorChatMessage = {
            id: `tmp_u_${Date.now()}`,
            sessionId: session.id,
            branchId: session.branchId,
            stepId,
            role: "user",
            content: message,
            createdAt: new Date().toISOString(),
        };
        setTutorMessages((prev) => [...prev, tempUser]);
        setTutorBusy(true);
        try {
            const res = await api.sendTutorChat(session.id, message, stepId);
            // 用后端返回的完整 messages 列表替换（含真实 id）
            setTutorMessages(res.messages);
        }
        catch (e) {
            // 失败回退：追加一条错误提示
            setTutorMessages((prev) => [
                ...prev,
                {
                    id: `tmp_e_${Date.now()}`,
                    sessionId: session.id,
                    branchId: session.branchId,
                    stepId,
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
    const handleCompleteAndGoQuiz = async () => {
        if (!session)
            return;
        setCompleting(true);
        try {
            const { session: fresh, recommendedQuizSetup } = await api.completeLearningSession(session.id);
            setSession(fresh);
            sessionStorage.setItem(SS_RECOMMEND, JSON.stringify(recommendedQuizSetup));
            sessionStorage.setItem(SS_LEARNING_SESSION_ID, fresh.id);
            navigate("/quiz-setup");
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setCompleting(false);
        }
    };
    // ---- 渲染 ----
    if (loading) {
        return (<div>
        <h2 className="page-title">Learning Session</h2>
        <p className="page-subtitle muted">
          <Spinner label={tr("构建中")}/>{tr("正在为你构建学习流程…")}</p>
        {buildProgress && (<div className="card" style={{ marginTop: 12 }}>
            <ProgressIndicator progress={buildProgress} label={tr("学习流程构建")}/>
          </div>)}
        <CardSkeleton count={3}/>
      </div>);
    }
    if (error && !session) {
        return (<div>
        <h2 className="page-title">Learning Session</h2>
        <div className="card tone-danger">
          <Alert tone="danger">{tr("加载失败：")}{error}</Alert>
          <div className="row" style={{ marginTop: 12 }}>
            <button onClick={() => navigate("/map")}>{tr("← 返回 Thinking Map")}</button>
            <button className="secondary" onClick={() => window.location.reload()}>{tr("重试")}</button>
          </div>
        </div>
      </div>);
    }
    if (!session)
        return null;
    const currentStep = session.steps[session.currentStepIndex];
    const isLast = session.currentStepIndex === session.steps.length - 1;
    const microDone = session.microCheckResults.length > 0;
    const recommend: RecommendedQuizSetup | undefined = session.recommendedQuizSetup;
    return (<div className="learn-page">
      {/* 顶部 */}
      <header className="learn-header">
        <div>
          <h2 className="page-title" style={{ marginBottom: 4 }}>
            {session.modelName}
          </h2>
          <div className="row" style={{ gap: 8 }}>
            <span className="tag">{tr("学科：")}{session.subjectArea}</span>
            {session.learningModes.map((m) => (<span key={m} className={`tag ${m}`}>
                {m}
              </span>))}
            {session.completedAt && (<span className="tag success">
                <Icon name="check" size={12}/>{tr("已完成")}</span>)}
          </div>
        </div>
        <div className="learn-header-actions">
          <LearningProgressBar session={session}/>
          <div className="row" style={{ marginTop: 8, justifyContent: "flex-end", gap: 6 }}>
            <button className="icon-btn panel-toggle" onClick={() => setSidebarOpen((v) => !v)} title={sidebarOpen ? tr("隐藏步骤目录") : tr("显示步骤目录")} aria-label={sidebarOpen ? tr("隐藏步骤目录") : tr("显示步骤目录")}>
              <Icon name="menu" size={14}/>{tr("目录")}</button>
            <button className="secondary" onClick={() => navigate("/map")}>{tr("← 返回知识地图")}</button>
            <button className="icon-btn panel-toggle" onClick={() => setTutorOpen((v) => !v)} title={tutorOpen ? tr("隐藏 AI 讨论") : tr("显示 AI 讨论")} aria-label={tutorOpen ? tr("隐藏 AI 讨论") : tr("显示 AI 讨论")}>
              <Icon name="tutor" size={14}/> {tutorOpen ? tr("收起助教") : tr("问助教")}
            </button>
            <button className={isLast ? "" : "secondary"} disabled={completing ||
            (!microDone && !recommend) ||
            (!!recommend && recommend.focusWeakness && !microDone)} onClick={handleCompleteAndGoQuiz} title={!microDone
            ? tr("请先完成学习检查，再进入练习") : tr("完成学习并设置下一轮练习")}>
              {completing ? <><Spinner label={tr("处理中")}/>{tr("处理中…")}</> : tr("完成学习，进入练习")}
            </button>
          </div>
        </div>
      </header>

      {error && (<Alert tone="warn">{error}</Alert>)}

      {/* 主体：左 内容 / 右 Tutor，中间竖向分隔条可拖拽 */}
      <div ref={setBodyEl} className={`learn-body${!tutorOpen ? " tutor-hidden" : ""}${stacked ? " stacked" : ""}${dragging ? " dragging" : ""}`} style={tutorOpen && !stacked
            ? { gridTemplateColumns: `minmax(0, 1fr) 6px ${effectiveTutor}px` }
            : undefined}>
        <section className={`learn-main${!sidebarOpen ? " sidebar-hidden" : ""}`}>
          <LearningStepSidebar session={session} microCheckResults={session.microCheckResults} onPick={pickStep}/>
          <div className="learn-content">
            {currentStep ? (<LearningStepContent step={currentStep} microCheckResults={session.microCheckResults} submittingMicro={submittingMicro} onSubmitMicroCheck={handleSubmitMicroCheck}/>) : (<div className="empty">{tr("该 session 无步骤")}</div>)}

            {currentStep?.type === "quiz_ready" && recommend && (<div className="card tone-accent" style={{ marginTop: 16 }}>
                <h3 style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Icon name="sparkles" size={16}/>{tr("根据学习检查推荐的练习")}</h3>
                <p className="muted" style={{ fontSize: 13 }}>
                  {recommend.reason}
                </p>
                <div className="row">
                  <span className="tag choice">{tr("选择")}{recommend.choiceCount}</span>
                  <span className="tag blank">{tr("简答")}{recommend.blankCount}</span>
                  <span className="tag calculation">{tr("计算")}{recommend.calculationCount}</span>
                  <span className="tag">{recommend.difficulty}</span>
                  {recommend.focusWeakness && (<span className="tag warn">{tr("优先巩固薄弱概念")}</span>)}
                </div>
                {recommend.focusConcepts.length > 0 && (<p>
                    <strong>{tr("重点概念：")}</strong>
                    {recommend.focusConcepts.map((c) => (<span key={c} className="tag danger">{c}</span>))}
                  </p>)}
              </div>)}

            <div className="row learn-nav">
              <button className="secondary" disabled={session.currentStepIndex === 0 || stepSaving} onClick={goPrev}>{tr("← 上一步")}</button>
              <span className="muted" style={{ fontSize: 13 }}>
                {stepSaving ? tr("保存中…") : `${currentStep?.title ?? ""}`}
              </span>
              <button disabled={isLast || stepSaving} onClick={goNext}>{tr("下一步 →")}</button>
            </div>
          </div>
        </section>

        {tutorOpen && (<div className="learn-splitter" role="separator" aria-orientation="vertical" aria-label={tr("拖动调整左右分栏宽度")} title={tr("拖动以调整宽度")} onMouseDown={startSplitDrag} onDoubleClick={() => setTutorPx(380)}/>)}

        <TutorChatPanel messages={tutorMessages} busy={tutorBusy} onSend={handleTutorSend}/>
      </div>
    </div>);
}
