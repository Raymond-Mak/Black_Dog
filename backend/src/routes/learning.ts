import { tr } from "../i18n/language";
// =====================================================
// PLAN §10 — Learning Session 路由
//   POST   /api/learning/session
//   GET    /api/learning/session/:sessionId
//   PUT    /api/learning/session/:sessionId/step
//   POST   /api/learning/session/:sessionId/micro-check/submit
//   POST   /api/learning/session/:sessionId/tutor-chat
//   POST   /api/learning/session/:sessionId/complete
// 所有路由受 server.ts 中 /api → requireAuth 保护，req.userId 已注入。
// =====================================================
import { Router } from "express";
import { deleteLearningSession, getLearningSession, insertTutorMessage, listLearningSessionSummaries, listTutorMessages, saveLearningSession, } from "../db/repository";
import { buildLearningSession } from "../services/learning/sessionBuilder";
import { STEP_TYPE_LABELS, completeLearningJob, createLearningJob, failLearningJob, getLearningJob, updateLearningJobProgress, } from "../services/learning/learningJobStore";
import { scoreMicroCheck } from "../services/learning/microCheckScorer";
import { buildRecommendedQuizSetup } from "../services/learning/quizRecommendationBuilder";
import { answerTutorQuestion } from "../services/learning/tutorChatService";
import type { LearningSession, MicroCheckAnswer, MicroCheckPayload, TutorChatMessage, } from "../types";
export const learningRouter = Router();
// ---- 历史列表（PLAN §32）：轻量摘要，不含 steps 大块内容 ----
learningRouter.get("/sessions", (req, res) => {
    res.json(listLearningSessionSummaries(req.userId));
});
// ---- 删除历史 Learning Session（含关联 tutor 消息）----
learningRouter.delete("/sessions/:sessionId", (req, res) => {
    deleteLearningSession(req.userId, req.params.sessionId);
    res.status(204).end();
});
// ---- 10.1 创建 Learning Session（异步 job 模式）----
// 输入: { branchId: string }
// 输出: { jobId, status: "pending" } —— 后台逐步构建，前端轮询 GET /session-jobs/:jobId
learningRouter.post("/session", (req, res) => {
    const userId = req.userId;
    const branchId = String(req.body?.branchId ?? "");
    if (!branchId) {
        return res.status(400).json({ error: "branchId required" });
    }
    const job = createLearningJob(userId, branchId);
    // 后台执行，不阻塞响应
    void runLearningJob(userId, job.id, branchId);
    res.status(202).json({ jobId: job.id, status: job.status });
});
// ---- 10.1b 轮询 Learning Session 构建任务 ----
learningRouter.get("/session-jobs/:jobId", (req, res) => {
    const job = getLearningJob(req.userId, req.params.jobId);
    if (!job)
        return res.status(404).json({ error: "job not found" });
    res.json(job);
});
async function runLearningJob(userId: string, jobId: string, branchId: string): Promise<void> {
    try {
        const session = await buildLearningSession(userId, branchId, {
            onStepProgress: (current, total, stepType) => {
                const label = tr(STEP_TYPE_LABELS[stepType] ?? stepType);
                updateLearningJobProgress(userId, jobId, {
                    stage: current >= total
                        ? tr("整理学习流程并入库…") : tr("构建步骤 {0}/{1} · {2}", [current + 1, total, label]),
                    current,
                    total,
                });
            },
        });
        completeLearningJob(userId, jobId, session);
    }
    catch (e) {
        failLearningJob(userId, jobId, e instanceof Error ? e.message : String(e));
    }
}
// ---- 10.2 获取 Learning Session ----
learningRouter.get("/session/:sessionId", (req, res) => {
    const session = getLearningSession(req.userId, req.params.sessionId);
    if (!session) {
        return res.status(404).json({ error: "session not found" });
    }
    res.json({ session, tutorMessages: listTutorMessages(req.userId, session.id) });
});
// ---- 10.3 更新当前步骤 ----
// 输入: { currentStepIndex: number }
learningRouter.put("/session/:sessionId/step", (req, res) => {
    const session = getLearningSession(req.userId, req.params.sessionId);
    if (!session) {
        return res.status(404).json({ error: "session not found" });
    }
    const idx = Number(req.body?.currentStepIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= session.steps.length) {
        return res.status(400).json({ error: tr("currentStepIndex 非法") });
    }
    session.currentStepIndex = idx;
    session.updatedAt = new Date().toISOString();
    saveLearningSession(req.userId, session);
    res.json({ session });
});
// ---- 10.4 提交 Micro Check ----
// 输入: { answers: [{ questionId, answer }] }
// 输出: { results, recommendedQuizSetup, session }
learningRouter.post("/session/:sessionId/micro-check/submit", async (req, res) => {
    const session = getLearningSession(req.userId, req.params.sessionId);
    if (!session) {
        return res.status(404).json({ error: "session not found" });
    }
    const answersRaw: unknown[] = Array.isArray(req.body?.answers)
        ? (req.body.answers as unknown[])
        : [];
    const answers: MicroCheckAnswer[] = answersRaw
        .filter((a: unknown): a is Record<string, unknown> => !!a && typeof a === "object")
        .map((a) => ({
        questionId: String(a.questionId ?? ""),
        answer: a.answer as MicroCheckAnswer["answer"],
    }))
        .filter((a) => Boolean(a.questionId));
    const microStep = session.steps.find((s) => s.type === "micro_check");
    const payload = microStep?.payload as MicroCheckPayload | undefined;
    const questions = payload?.questions ?? [];
    if (questions.length === 0) {
        return res.status(400).json({ error: tr("本 session 不含 micro_check 题") });
    }
    try {
        const { results } = await scoreMicroCheck(questions, answers);
        session.microCheckResults = results;
        const recommendedQuizSetup = buildRecommendedQuizSetup(session);
        session.recommendedQuizSetup = recommendedQuizSetup;
        session.updatedAt = new Date().toISOString();
        saveLearningSession(req.userId, session);
        res.json({ results, recommendedQuizSetup, session });
    }
    catch (e) {
        res.status(500).json({
            error: tr("micro_check 评分失败：{0}", [e instanceof Error ? e.message : String(e)]),
        });
    }
});
// ---- 10.5 Tutor Chat ----
// 输入: { message: string, currentStepId: string }
// 输出: { answer, citedChunks, suggestedFollowups, messages }
learningRouter.post("/session/:sessionId/tutor-chat", async (req, res) => {
    const session = getLearningSession(req.userId, req.params.sessionId);
    if (!session) {
        return res.status(404).json({ error: "session not found" });
    }
    const message = String(req.body?.message ?? "").trim();
    const currentStepId = String(req.body?.currentStepId ?? "");
    if (!message) {
        return res.status(400).json({ error: "message required" });
    }
    const stepId = session.steps.find((s) => s.id === currentStepId)?.id ??
        session.steps[0]?.id ??
        "";
    const now = new Date().toISOString();
    // 1. 持久化用户消息
    const userMsg: TutorChatMessage = {
        id: `tutor_u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sessionId: session.id,
        branchId: session.branchId,
        stepId,
        role: "user",
        content: message,
        createdAt: now,
    };
    insertTutorMessage(req.userId, userMsg);
    // 读取全部历史消息作为对话上下文（compactHistory 自动压缩过长历史）
    const history = listTutorMessages(req.userId, session.id);
    const allHistory = history
        .filter((m) => m.id !== userMsg.id)
        .map((m) => ({ role: m.role, content: m.content }));
    try {
        const { answer, citedChunks, suggestedFollowups } = await answerTutorQuestion({
            userId: req.userId,
            session,
            message,
            currentStepId: stepId,
            historyMessages: allHistory,
        });
        // 2. 持久化 assistant 回答
        const assistantMsg: TutorChatMessage = {
            id: `tutor_a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            sessionId: session.id,
            branchId: session.branchId,
            stepId,
            role: "assistant",
            content: answer,
            citedChunks,
            createdAt: new Date().toISOString(),
        };
        insertTutorMessage(req.userId, assistantMsg);
        res.json({
            answer,
            citedChunks,
            suggestedFollowups,
            messages: listTutorMessages(req.userId, session.id),
        });
    }
    catch (e) {
        res.status(500).json({
            error: tr("Tutor 回答失败：{0}", [e instanceof Error ? e.message : String(e)]),
        });
    }
});
// ---- 10.6 完成 Learning Session ----
// 输出: { session, recommendedQuizSetup }
learningRouter.post("/session/:sessionId/complete", (req, res) => {
    const session = getLearningSession(req.userId, req.params.sessionId);
    if (!session) {
        return res.status(404).json({ error: "session not found" });
    }
    session.completedAt = new Date().toISOString();
    session.updatedAt = session.completedAt;
    // 若 micro_check 未跑过，仍按现有数据生成推荐
    if (!session.recommendedQuizSetup) {
        session.recommendedQuizSetup = buildRecommendedQuizSetup(session);
    }
    saveLearningSession(req.userId, session);
    res.json({
        session: session as LearningSession,
        recommendedQuizSetup: session.recommendedQuizSetup,
    });
});
