import { tr, getLanguage } from "../i18n/language";
import { Router } from "express";
import { createEmptyProfile, computeUpdatedProfile, buildRecommendations, } from "../services/history/profileUpdater";
import { generatePlan, generatePlanWithLlm, } from "../services/quiz/planGenerator";
import { generateQuestions, generateQuestionsWithLlm, } from "../services/quiz/questionGenerator";
import { llmAssistedScore, scoreQuestion } from "../services/scoring/scorer";
import { answerResultTutorQuestion, } from "../services/learning/tutorChatService";
import { getProfile, getSession, getBranchForUser, getBranchLineage, insertRecords, insertSession, insertTutorMessage, listRecords, listRecordsEnriched, listSessionSummaries, listTutorMessages, saveProfile, } from "../db/repository";
import type { AnswerRecord, AnyQuestion, QuizSession, TutorChatMessage, UserAnswer, } from "../types";
export const quizRouter = Router();
// POST /api/quiz/plan
quizRouter.post("/plan", async (req, res) => {
    const userId = req.userId;
    const body = req.body ?? {};
    const input = {
        branchId: String(body.branchId ?? ""),
        choice: Number(body.choice ?? 0),
        short_answer: Number(body.short_answer ?? 0),
        analysis: Number(body.analysis ?? 0),
        calculation: Number(body.calculation ?? 0),
        difficulty: (body.difficulty ?? "mixed") as "easy" | "medium" | "hard" | "mixed",
        focusWeakness: Boolean(body.focusWeakness ?? false),
    };
    if (!input.branchId)
        return res.status(400).json({ error: "branchId required" });
    const total = input.choice + input.short_answer + input.analysis + input.calculation;
    if (total <= 0)
        return res.status(400).json({ error: tr("总题数必须 > 0") });
    if (total > 20)
        return res.status(400).json({ error: tr("总题数建议 ≤ 20") });
    // Phase 4: 优先 LLM 规划，失败回退规则版（plan §6.2 / §13.2）
    const llmPlan = await generatePlanWithLlm(userId, input);
    const plan = llmPlan ?? generatePlan(userId, input);
    if (!plan)
        return res.status(404).json({ error: "branch not found" });
    res
        .status(200)
        .json({ questionPlan: plan, usedLlm: llmPlan !== null });
});
// POST /api/quiz/generate
quizRouter.post("/generate", async (req, res) => {
    const userId = req.userId;
    const { questionPlanId } = req.body ?? {};
    if (!questionPlanId)
        return res.status(400).json({ error: "questionPlanId required" });
    // 前端会在请求时把整份 plan 一并传过来，简化状态管理
    const inlinePlan = req.body.questionPlan;
    const plan = inlinePlan;
    if (!plan || plan.id !== questionPlanId) {
        return res
            .status(400)
            .json({ error: tr("questionPlan mismatch; 请重新 POST /plan") });
    }
    // Phase 4: 优先 LLM 生成，失败回退 mock（plan §6.3 / §13.1）
    const llmResult = await generateQuestionsWithLlm(userId, plan);
    if (!llmResult && getLanguage() === "en") return res.status(503).json({ error: "Could not generate questions. Check your model configuration and try again." });
    const result = llmResult ?? generateQuestions(userId, plan);
    // 反查 branch 所属 map / folder，写入 session 冗余字段（供历史按文件夹筛选）
    const lineage = getBranchLineage(userId, plan.branchId);
    // 创建 quiz session 并持久化题目
    const session: QuizSession = {
        id: `sess_${Date.now()}`,
        branchId: plan.branchId,
        modelName: plan.targetModelName,
        planId: plan.id,
        questions: result.questions,
        createdAt: new Date().toISOString(),
        mapId: lineage?.mapId,
        folderId: lineage?.folderId,
    };
    insertSession(userId, session);
    res.status(200).json({
        sessionId: session.id,
        questions: result.questions,
        dropped: result.dropped,
        retried: result.retried,
        usedLlm: llmResult !== null,
    });
});
// POST /api/quiz/submit (Phase 3 §5.3)
// 输入：{ quizSessionId, answers: Record<questionId, UserAnswer> }
// 输出：{ totalScore, maxScore, records, weakConcepts, recommendations, profile }
quizRouter.post("/submit", async (req, res) => {
    const userId = req.userId;
    const { quizSessionId, answers } = req.body ?? {};
    if (!quizSessionId)
        return res.status(400).json({ error: "quizSessionId required" });
    const session = getSession(userId, String(quizSessionId));
    if (!session)
        return res.status(404).json({ error: "session not found" });
    const ansMap = (answers ?? {}) as Record<string, UserAnswer>;
    const branch = getBranchForUser(userId, session.branchId);
    // session 上已有 lineage（生成时写入）；若老 session 缺失则现场反查
    const lineage = session.mapId
        ? { mapId: session.mapId, folderId: session.folderId ?? "" }
        : getBranchLineage(userId, session.branchId);
    // 1. 规则评分（同步规则，但函数返回 Promise 以便统一 await）
    const ruleResults = await Promise.all(session.questions.map(async (q) => ({
        question: q,
        rule: await scoreQuestion(q, ansMap[q.id] ?? missingAnswer(q)),
    })));
    // 2. 对规则无法判定的 blank/calculation 调用 LLM 辅助评分（异步并发）
    const llmResults = await Promise.all(ruleResults.map(async ({ question, rule }) => {
        const final = await llmAssistedScore(question, ansMap[question.id] ?? missingAnswer(question), rule);
        return { question, final };
    }));
    // 3. 组装 AnswerRecord
    const now = new Date().toISOString();
    const newRecords: AnswerRecord[] = llmResults.map(({ question, final }) => ({
        id: `rec_${question.id}_${Date.now()}_${Math.random()
            .toString(36)
            .slice(2, 6)}`,
        quizSessionId: session.id,
        questionId: question.id,
        branchId: question.branchId,
        modelName: question.modelName,
        questionType: question.type,
        targetConcepts: question.targetConcepts,
        userAnswer: ansMap[question.id] ?? missingAnswer(question),
        correctAnswer: extractCorrectAnswer(question),
        score: final.score,
        totalPoints: final.totalPoints,
        scoringReason: final.scoringReason,
        detectedErrors: final.detectedErrors,
        createdAt: now,
        mapId: lineage?.mapId,
        folderId: lineage?.folderId,
    }));
    // 4. 持久化 records
    insertRecords(userId, newRecords);
    // 5. 更新 LearnerProfile（plan §9）—— 读当前 profile（无则空）→ 纯函数计算 → 写回
    const currentProfile = getProfile(userId) ?? createEmptyProfile(userId);
    const profile = branch
        ? computeUpdatedProfile(currentProfile, newRecords, branch)
        : currentProfile;
    saveProfile(userId, profile);
    const branchStat = profile.branchStats.find((b) => b.branchId === session.branchId);
    const totalScore = newRecords.reduce((s, r) => s + r.score, 0);
    const maxScore = newRecords.reduce((s, r) => s + r.totalPoints, 0);
    const weakConcepts = branchStat?.recentWeakConcepts ?? [];
    const recommendations = buildRecommendations(newRecords, branchStat ?? null);
    res.status(200).json({
        totalScore,
        maxScore,
        records: listRecordsEnriched(userId).filter((record) => newRecords.some((created) => created.id === record.id)),
        weakConcepts,
        recommendations,
        profile,
        sessionId: session.id,
    });
});
// GET /api/quiz/session/:id
quizRouter.get("/session/:id", (req, res) => {
    const s = getSession(req.userId, req.params.id);
    if (!s)
        return res.status(404).json({ error: "session not found" });
    res.json(s);
});
// GET /api/quiz/sessions — 历史列表（PLAN §32）：轻量摘要
quizRouter.get("/sessions", (req, res) => {
    res.json(listSessionSummaries(req.userId));
});
// =====================================================
// Result 页 Tutor 复盘（复用 tutor_chat_messages 表，sessionId=quiz session id）
// =====================================================
// GET /api/quiz/session/:id/result-tutor-messages
//   拉取该 quiz session 已有的 tutor 对话（首次进入 Result 页时调用）
quizRouter.get("/session/:id/result-tutor-messages", (req, res) => {
    const session = getSession(req.userId, req.params.id);
    if (!session) {
        return res.status(404).json({ error: "session not found" });
    }
    res.json(listTutorMessages(req.userId, session.id));
});
// POST /api/quiz/session/:sessionId/result-tutor-chat
//   输入: { message: string }
//   输出: { answer, citedChunks, suggestedFollowups, messages }
quizRouter.post("/session/:sessionId/result-tutor-chat", async (req, res) => {
    const session = getSession(req.userId, req.params.sessionId);
    if (!session) {
        return res.status(404).json({ error: "session not found" });
    }
    const message = String(req.body?.message ?? "").trim();
    if (!message) {
        return res.status(400).json({ error: "message required" });
    }
    // 本轮 quiz 的评分记录（与前端 ResultPage 同口径）
    const allRecords = listRecords(req.userId);
    const records = allRecords.filter((r) => r.quizSessionId === session.id);
    // 1. 持久化用户消息
    const now = new Date().toISOString();
    const userMsg: TutorChatMessage = {
        id: `tutor_u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sessionId: session.id,
        branchId: session.branchId,
        stepId: "", // Result 复盘没有 step 概念
        role: "user",
        content: message,
        createdAt: now,
    };
    insertTutorMessage(req.userId, userMsg);
    try {
        const { answer, citedChunks, suggestedFollowups } = await answerResultTutorQuestion({
            userId: req.userId,
            session,
            records,
            message,
        });
        // 2. 持久化 assistant 回答
        const assistantMsg: TutorChatMessage = {
            id: `tutor_a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            sessionId: session.id,
            branchId: session.branchId,
            stepId: "",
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
            error: tr("Result Tutor 回答失败：{0}", [e instanceof Error ? e.message : String(e)]),
        });
    }
});
// ---- helpers ----
function missingAnswer(q: AnyQuestion): UserAnswer {
    if (q.type === "choice")
        return { type: "choice", selectedOptionIds: [] };
    if (q.type === "short_answer")
        return { type: "short_answer", text: "" };
    if (q.type === "analysis")
        return { type: "analysis", text: "" };
    return { type: "calculation", finalAnswer: "", steps: "" };
}
function extractCorrectAnswer(q: AnyQuestion): unknown {
    if (q.type === "choice")
        return q.correctOptionIds;
    if (q.type === "short_answer" || q.type === "analysis")
        return { referenceAnswer: q.referenceAnswer, keyPoints: q.keyPoints };
    return q.expectedResult;
}
