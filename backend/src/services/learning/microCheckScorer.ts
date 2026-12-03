import { tr } from "../../i18n/language";
// =====================================================
// PLAN §27 — Micro Check 评分
//  - choice: 选项完全匹配 → 满分，否则 0
//  - blank: 标准化匹配（含 acceptableVariants），未匹配时由 LLM 复核同义答案
//  - calculation: 数值在 tolerance 内 → 满分，否则 0
//  - short_explanation: 调 LLM 按 rubric 评分
// 结果不写正式 AnswerRecord，仅写 session.microCheckResults。
// =====================================================
import type { DetectedError, MicroCheckAnswer, MicroCheckQuestion, MicroCheckResult, } from "../../types";
import { isLlmAvailable, llmForQuiz as llmClient } from "../llm";
import { MICRO_CHECK_SCORE_SYSTEM_PROMPT, buildMicroCheckScoreUserPrompt, } from "./learningPrompts";
export interface ScoreOutcome {
    results: MicroCheckResult[];
}
export async function scoreMicroCheck(questions: MicroCheckQuestion[], answers: MicroCheckAnswer[]): Promise<ScoreOutcome> {
    const byId = new Map(answers.map((a) => [a.questionId, a]));
    const results = await Promise.all(questions.map((q) => scoreOne(q, byId.get(q.id)?.answer)));
    return { results };
}
async function scoreOne(q: MicroCheckQuestion, userAnswer: MicroCheckAnswer["answer"] | undefined): Promise<MicroCheckResult> {
    // 未作答
    if (userAnswer === undefined || userAnswer === null || userAnswer === "") {
        return {
            questionId: q.id,
            userAnswer: normalizeEmpty(userAnswer),
            score: 0,
            totalPoints: q.totalPoints,
            correct: false,
            scoringReason: tr("未作答。"),
            targetConcepts: q.targetConcepts,
            detectedErrors: [
                {
                    concept: q.targetConcepts[0] ?? "unknown",
                    errorType: "no_answer",
                    description: tr("用户未提交答案。"),
                },
            ],
        };
    }
    switch (q.type) {
        case "choice":
            return scoreChoice(q, userAnswer);
        case "blank":
            return scoreBlank(q, userAnswer);
        case "calculation":
            return await scoreCalc(q, userAnswer);
        case "short_explanation":
            return await scoreShortExplanation(q, userAnswer);
        default:
            return ruleZero(q, userAnswer, tr("未知题型"));
    }
}
function scoreChoice(q: MicroCheckQuestion, ans: MicroCheckAnswer["answer"]): MicroCheckResult {
    const expected = Array.isArray(q.correctAnswer)
        ? q.correctAnswer[0]
        : q.correctAnswer;
    const given = Array.isArray(ans) ? ans[0] : ans;
    const correct = String(given).trim() === String(expected).trim();
    return correct
        ? full(q, ans, tr("选择正确。"))
        : ruleZero(q, ans, tr("选择错误，正确答案为 {0}。", [expected]));
}
async function scoreBlank(q: MicroCheckQuestion, ans: MicroCheckAnswer["answer"]): Promise<MicroCheckResult> {
    const expected = Array.isArray(q.correctAnswer)
        ? q.correctAnswer.map(String)
        : [String(q.correctAnswer)];
    const variants = (q.acceptableVariants ?? []).map((s) => s.trim().toLowerCase());
    const given = String(Array.isArray(ans) ? ans[0] : ans)
        .trim()
        .toLowerCase();
    const normalizedExpected = expected.map((s) => s.trim().toLowerCase());
    const correct = normalizedExpected.includes(given) || variants.includes(given);
    if (correct)
        return full(q, ans, tr("填空匹配正确。"));
    if (isLlmAvailable())
        return await llmScore(q, ans);
    return ruleZero(q, ans, tr("填空错误，参考答案：{0}。", [expected.join(" / ")]));
}
async function scoreCalc(q: MicroCheckQuestion, ans: MicroCheckAnswer["answer"]): Promise<MicroCheckResult> {
    const expected = typeof q.correctAnswer === "number"
        ? q.correctAnswer
        : Number(q.correctAnswer);
    const tol = q.tolerance ?? 0;
    const givenNum = Number(Array.isArray(ans) ? ans[0] : ans);
    if (Number.isFinite(givenNum) && Number.isFinite(expected)) {
        const correct = Math.abs(expected - givenNum) <= tol;
        return correct
            ? full(q, ans, tr("计算结果 {0} 在期望 {1}±{2} 范围内。", [givenNum, expected, tol]))
            : ruleZero(q, ans, tr("计算结果 {0} 超出 {1}±{2}。", [givenNum, expected, tol]));
    }
    // 非数值（公式题）→ LLM
    return await llmScore(q, ans);
}
async function scoreShortExplanation(q: MicroCheckQuestion, ans: MicroCheckAnswer["answer"]): Promise<MicroCheckResult> {
    return await llmScore(q, ans);
}
async function llmScore(q: MicroCheckQuestion, ans: MicroCheckAnswer["answer"]): Promise<MicroCheckResult> {
    if (!isLlmAvailable()) {
        // 无 LLM 时给 0 + 提示，不崩
        return ruleZero(q, ans, tr("本题为开放型作答，需 LLM 评分；当前未配置 LLM，按 0 分记。"));
    }
    try {
        const raw = await llmClient.completeJson(MICRO_CHECK_SCORE_SYSTEM_PROMPT, buildMicroCheckScoreUserPrompt({
            question: {
                id: q.id,
                type: q.type,
                stem: q.stem,
                correctAnswer: q.correctAnswer,
                acceptableVariants: q.acceptableVariants,
                tolerance: q.tolerance,
                explanation: q.explanation,
                targetConcepts: q.targetConcepts,
                totalPoints: q.totalPoints,
            },
            userAnswer: String(Array.isArray(ans) ? ans.join(" / ") : ans),
        }));
        return parseLlmScore(q, ans, raw);
    }
    catch {
        return ruleZero(q, ans, tr("LLM 评分失败，按 0 分记。"));
    }
}
function parseLlmScore(q: MicroCheckQuestion, ans: MicroCheckAnswer["answer"], raw: unknown): MicroCheckResult {
    if (!raw || typeof raw !== "object")
        return ruleZero(q, ans, tr("LLM 输出非法。"));
    const r = raw as Record<string, unknown>;
    const score = Number(r.score);
    const reason = typeof r.scoringReason === "string" ? r.scoringReason : "";
    if (!Number.isFinite(score) || !reason) {
        return ruleZero(q, ans, tr("LLM 输出非法。"));
    }
    const total = q.totalPoints;
    const clampedScore = Math.max(0, Math.min(score, total));
    const detectedErrors: DetectedError[] = Array.isArray(r.detectedErrors)
        ? (r.detectedErrors as unknown[]).map(asDetectedError)
        : [];
    return {
        questionId: q.id,
        userAnswer: ans,
        score: clampedScore,
        totalPoints: total,
        correct: clampedScore >= total * 0.6,
        scoringReason: reason,
        targetConcepts: q.targetConcepts,
        detectedErrors,
    };
}
function asDetectedError(x: unknown): DetectedError {
    const o = (x ?? {}) as Record<string, unknown>;
    return {
        concept: typeof o.concept === "string" ? o.concept : "unknown",
        errorType: typeof o.errorType === "string" ? o.errorType : "unknown",
        description: typeof o.description === "string" ? o.description : tr("(无描述)"),
    };
}
// ---- helpers ----
function full(q: MicroCheckQuestion, ans: MicroCheckAnswer["answer"], reason: string): MicroCheckResult {
    return {
        questionId: q.id,
        userAnswer: ans,
        score: q.totalPoints,
        totalPoints: q.totalPoints,
        correct: true,
        scoringReason: reason,
        targetConcepts: q.targetConcepts,
        detectedErrors: [],
    };
}
function ruleZero(q: MicroCheckQuestion, ans: MicroCheckAnswer["answer"], reason: string): MicroCheckResult {
    return {
        questionId: q.id,
        userAnswer: ans,
        score: 0,
        totalPoints: q.totalPoints,
        correct: false,
        scoringReason: reason,
        targetConcepts: q.targetConcepts,
        detectedErrors: [
            {
                concept: q.targetConcepts[0] ?? "unknown",
                errorType: "micro_check_wrong",
                description: reason,
            },
        ],
    };
}
function normalizeEmpty(v: MicroCheckAnswer["answer"] | undefined) {
    if (v === undefined)
        return "";
    return v;
}
// ---- PLAN §28 辅助：从 results 抽薄弱概念 ----
export function collectWeakConceptsFromMicroCheck(results: MicroCheckResult[]): string[] {
    const weak = new Set<string>();
    for (const r of results) {
        if (!r.correct) {
            for (const c of r.targetConcepts)
                weak.add(c);
        }
        for (const e of r.detectedErrors ?? []) {
            if (e.concept && e.concept !== "unknown")
                weak.add(e.concept);
        }
    }
    return Array.from(weak);
}
export function averageScore(results: MicroCheckResult[]): number {
    if (results.length === 0)
        return 1;
    const totalMax = results.reduce((s, r) => s + r.totalPoints, 0);
    if (totalMax === 0)
        return 1;
    const totalGot = results.reduce((s, r) => s + r.score, 0);
    return totalGot / totalMax;
}
