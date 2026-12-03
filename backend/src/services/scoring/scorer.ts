import { tr } from "../../i18n/language";
// =====================================================
// Phase 3 评分引擎（plan §8）
//  - 选择题：单选对错二值（§8.1）
//  - 填空题：规则匹配 expectedAnswers / acceptableVariants（§8.2）
//  - 计算题：数值 tolerance 判定 + 步骤部分分（§8.3）
// Phase 4 会在规则无法判定时调用 LLM 辅助评分（见 llmAssistedScore）。
// =====================================================
import type { AnyQuestion, CalculationQuestion, ChoiceQuestion, DetectedError, UserAnswer, } from "../../types";
import { llmForQuiz as llmClient } from "../llm";
export interface ScoreResult {
    score: number;
    totalPoints: number;
    scoringReason: string;
    detectedErrors: DetectedError[];
    /** 是否调用了 LLM（用于调试 / Result 页提示） */
    usedLlm: boolean;
    requiresLlm?: boolean;
}
// ---- 公共入口 ----
export async function scoreQuestion(question: AnyQuestion, answer: UserAnswer): Promise<ScoreResult> {
    switch (question.type) {
        case "choice":
            return scoreChoice(question, answer);
        case "short_answer":
        case "analysis":
            return scoreFreeText(question, answer);
        case "calculation":
            return scoreCalculation(question, answer);
        default: {
            const q = question as AnyQuestion;
            return {
                score: 0,
                totalPoints: q.scoring.totalPoints,
                scoringReason: tr("未作答。"),
                detectedErrors: [],
                usedLlm: false,
            };
        }
    }
}
// =====================================================
// §8.1 选择题
// =====================================================
function scoreChoice(q: ChoiceQuestion, ans: UserAnswer): ScoreResult {
    const total = q.scoring.totalPoints;
    if (ans.type !== "choice") {
        return missed(q, total);
    }
    const correct = q.correctOptionIds[0];
    const selected = ans.selectedOptionIds[0];
    if (selected === correct) {
        return {
            score: total,
            totalPoints: total,
            scoringReason: tr("选择正确。"),
            detectedErrors: [],
            usedLlm: false,
        };
    }
    return {
        score: 0,
        totalPoints: total,
        scoringReason: tr("选择错误。正确答案为 {0}。请查看解析。", [correct]),
        detectedErrors: [
            {
                concept: q.targetConcepts[0] ?? "unknown",
                errorType: "choice_wrong",
                description: tr("选择了 {0}，正确为 {1}。", [selected ?? tr("（空）"), correct]),
            },
        ],
        usedLlm: false,
    };
}
// =====================================================
// §8.2 简答题 / 分析题：自由文本，规则无法判定 → 交 LLM
//  - 规则层只返回"需 LLM 辅助"标记 + 基础信息，由 llmAssistedScore 真正打分
// =====================================================
function scoreFreeText(q: Extract<AnyQuestion, {
    type: "short_answer" | "analysis";
}>, ans: UserAnswer): ScoreResult {
    const total = q.scoring.totalPoints;
    if (ans.type !== "short_answer" && ans.type !== "analysis") {
        return missed(q, total);
    }
    const text = (ans.text ?? "").trim();
    if (!text) {
        return {
            ...missed(q, total),
            scoringReason: tr("未作答。"),
        };
    }
    // 规则不判分，标记交给 LLM
    return {
        score: 0,
        totalPoints: total,
        requiresLlm: true,
        scoringReason: tr("自由文本题，需 LLM 对照参考答案与评分点判定。"),
        detectedErrors: [],
        usedLlm: false, // 上层 llmAssistedScore 会覆盖
    };
}
// =====================================================
// §8.3 计算题：数值 tolerance 判定 + 步骤部分分
// =====================================================
function scoreCalculation(q: CalculationQuestion, ans: UserAnswer): ScoreResult {
    const total = q.scoring.totalPoints;
    if (ans.type !== "calculation")
        return missed(q, total);
    const expected = q.expectedResult.value;
    const tol = q.tolerance ?? 0;
    const userFinal = ans.finalAnswer?.trim() ?? "";
    // 数值题：tolerance 判定
    if (typeof expected === "number") {
        const userNum = Number(userFinal);
        if (Number.isFinite(userNum)) {
            if (Math.abs(expected - userNum) <= tol) {
                return {
                    score: total,
                    totalPoints: total,
                    scoringReason: tr("最终答案 {0} 在期望 {1}±{2} 范围内，满分。", [userNum, expected, tol]),
                    detectedErrors: [],
                    usedLlm: false,
                };
            }
            // 数值错但写了步骤 → 部分分
            const hasSteps = (ans.steps ?? "").trim().length > 0;
            if (hasSteps) {
                const partial = Math.round(total * 0.3);
                return {
                    score: partial,
                    totalPoints: total,
                    scoringReason: tr("最终答案错误（{0} vs {1}），但提供了解题步骤，给 {2}/{3}。", [userNum, expected, partial, total]),
                    detectedErrors: [
                        {
                            concept: q.targetConcepts[0] ?? "unknown",
                            errorType: "calc_final_wrong",
                            description: tr("数值答案 {0} 超出容差 {1}±{2}。", [userNum, expected, tol]),
                        },
                    ],
                    usedLlm: false,
                };
            }
            return {
                score: 0,
                totalPoints: total,
                scoringReason: tr("最终答案错误（{0} vs {1}），且无解题步骤。", [userNum, expected]),
                detectedErrors: [
                    {
                        concept: q.targetConcepts[0] ?? "unknown",
                        errorType: "calc_final_wrong",
                        description: tr("数值答案 {0} 超出容差 {1}±{2}。", [userNum, expected, tol]),
                    },
                ],
                usedLlm: false,
            };
        }
        // 非数值答案：交给 LLM
        return {
            score: 0,
            totalPoints: total,
            requiresLlm: true,
        scoringReason: tr("最终答案「{0}」无法解析为数值，需 LLM 按 rubric 评分。", [userFinal]),
            detectedErrors: [],
            usedLlm: false,
        };
    }
    // 非数值 expectedResult（公式推导题）：交给 LLM
    return {
        score: 0,
        totalPoints: total,
        requiresLlm: true,
        scoringReason: tr("本题为公式推导题，期望「{0}」，需 LLM 按 rubric 评分。", [expected]),
        detectedErrors: [],
        usedLlm: false,
    };
}
// =====================================================
// LLM 辅助评分（plan §6.4 / §8.2 / §8.3）
//  当规则评分 reason 含 "需 LLM" 标记时，由 submit handler 调用此函数覆盖。
//  无 API key（StubLlmClient）时直接返回规则结果，保证系统不崩。
// =====================================================
export async function llmAssistedScore(question: AnyQuestion, answer: UserAnswer, rule: ScoreResult): Promise<ScoreResult> {
    // 简答 / 分析 / 计算题需要 LLM 判分
    if (question.type !== "short_answer" &&
        question.type !== "analysis" &&
        question.type !== "calculation") {
        return rule;
    }
    // 已经满分或规则已给出确定的部分分（且未标记 LLM 需求）→ 不调 LLM
    if (!rule.requiresLlm) {
        return rule;
    }
    const sys = buildScoringSystemPrompt();
    const questionPayload: Record<string, unknown> = {
        type: question.type,
        stem: question.stem,
        targetConcepts: question.targetConcepts,
        scoring: question.scoring,
    };
    if (question.type === "short_answer" || question.type === "analysis") {
        questionPayload.referenceAnswer = question.referenceAnswer;
        questionPayload.keyPoints = question.keyPoints;
    }
    else {
        questionPayload.expectedResult = question.expectedResult;
        questionPayload.solutionSteps = question.solutionSteps;
        questionPayload.tolerance = question.tolerance;
    }
    const user = JSON.stringify({
        question: questionPayload,
        userAnswer: answer,
    });
    try {
        const raw = await llmClient.completeJson(sys, user);
        const parsed = parseLlmScore(raw, question.scoring.totalPoints);
        if (parsed)
            return { ...parsed, usedLlm: true };
        // LLM 输出解析失败 → 回退规则评分（plan §13.1）
        return rule;
    }
    catch {
        // LLM 不可用（stub）或调用失败 → 保持规则评分
        return rule;
    }
}
// =====================================================
// helpers
// =====================================================
function missed(q: AnyQuestion, total: number): ScoreResult {
    return {
        score: 0,
        totalPoints: total,
        scoringReason: tr("未作答。"),
        detectedErrors: [
            {
                concept: q.targetConcepts[0] ?? "unknown",
                errorType: "no_answer",
                description: tr("用户未提交答案。"),
            },
        ],
        usedLlm: false,
    };
}
export function normalize(s: string): string {
    return s.trim().toLowerCase().replace(/\s+/g, "");
}
function parseLlmScore(raw: unknown, fallbackTotal: number): Omit<ScoreResult, "usedLlm"> | null {
    if (!raw || typeof raw !== "object")
        return null;
    const r = raw as Record<string, unknown>;
    const score = Number(r.score);
    const totalPoints = Number(r.totalPoints ?? fallbackTotal);
    const scoringReason = typeof r.scoringReason === "string" ? r.scoringReason : "";
    const detectedErrors: DetectedError[] = Array.isArray(r.detectedErrors)
        ? (r.detectedErrors as unknown[]).map((x) => asDetectedError(x))
        : [];
    if (!Number.isFinite(score) || !scoringReason)
        return null;
    return {
        score: Math.max(0, Math.min(score, totalPoints)),
        totalPoints,
        scoringReason,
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
function buildScoringSystemPrompt(): string {
    return [
        "你是严格的评分助手。",
        "必须严格按 rubric 评分，不要凭感觉给分。",
        "计算题允许步骤部分得分；简答/分析题按 referenceAnswer + keyPoints 分项给分（命中一个得分点给对应分）。",
        "必须输出扣分原因。",
        "detectedErrors 必须能用于更新 LearnerProfile。",
        "必须返回 JSON，字段：{score:number, totalPoints:number, scoringReason:string, detectedErrors:[{concept,errorType,description}]}。",
    ].join("\n");
}
