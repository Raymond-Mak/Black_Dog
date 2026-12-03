import { tr } from "../../i18n/language";
// =====================================================
// PLAN §28 — Quiz 推荐配置生成
//  基于 micro_check 结果 + History 薄弱点 + learningModes
// =====================================================
import type { LearningMode, LearningSession, RecommendedQuizSetup, } from "../../types";
import { averageScore, collectWeakConceptsFromMicroCheck, } from "./microCheckScorer";
export function buildRecommendedQuizSetup(session: LearningSession): RecommendedQuizSetup {
    const weakConcepts = collectWeakConceptsFromMicroCheck(session.microCheckResults);
    const avg = averageScore(session.microCheckResults);
    const hasCalculation = session.learningModes.includes("calculation");
    const hasCoding = session.learningModes.includes("coding");
    // PLAN §28 默认推荐
    const choiceCount = 2;
    const blankCount = 2;
    const calculationCount = pickCalculationCount(hasCalculation, session.microCheckResults);
    // coding 不强制造分析题；按 modes 决定是否补 1 道综合分析题
    const analysisBoost = hasCoding ? 0 : 0;
    const focusWeakness = avg < 0.8 || weakConcepts.length > 0;
    return {
        choiceCount,
        blankCount,
        calculationCount,
        difficulty: "mixed",
        focusWeakness,
        focusConcepts: weakConcepts,
        reason: weakConcepts.length
            ? tr("根据学习检测结果，建议重点训练：{0}。", [weakConcepts.slice(0, 4).join("、")]) : tr("学习检测表现良好，建议进入综合训练。"),
    };
}
function pickCalculationCount(hasCalculation: boolean, results: LearningSession["microCheckResults"]): number {
    if (!hasCalculation) {
        // 没有 calculation mode：除非 micro_check 出了错的计算题
        const calcWrong = results.some((r) => !r.correct &&
            r.detectedErrors?.some((e) => e.errorType === "micro_check_wrong"));
        return calcWrong ? 1 : 0;
    }
    // PLAN §28：learningModes 含 calculation → calculationCount 至少 2
    return 2;
}
// 用于 quiz planGenerator：把 RecommendedQuizSetup 折算成各题型计数
export function toQuestionCounts(rec: RecommendedQuizSetup): {
    choice: number;
    short_answer: number; // blank → short_answer
    analysis: number;
    calculation: number;
} {
    return {
        choice: rec.choiceCount,
        short_answer: rec.blankCount,
        analysis: 0,
        calculation: rec.calculationCount,
    };
}
export function pickLearningModesForReasoning(modes: LearningMode[]): string[] {
    return modes.slice(0, 3);
}
