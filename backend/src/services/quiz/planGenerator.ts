import { tr } from "../../i18n/language";
import { findMapByBranch, getBranchForUser, getBranchStatForUser, } from "../../db/repository";
import type { DifficultyLevel, ExamFocus, MapBranch, PlannedQuestionItem, QuestionPlan, QuestionType, } from "../../types";
import { isLlmAvailable, llmForQuiz as llmClient } from "../llm";
import { buildPlanUserPrompt, EXAM_PLAN_ADDENDUM, PLAN_SYSTEM_PROMPT, } from "../llm/prompts";
export interface PlanInput {
    branchId: string;
    choice: number;
    short_answer: number;
    analysis: number;
    calculation: number;
    difficulty: "easy" | "medium" | "hard" | "mixed";
    focusWeakness: boolean;
}
/** 从 branch 反查所属 map，提取 exam 模式上下文（若存在） */
function lookupExamContext(userId: string, branchId: string): {
    examFocus?: ExamFocus;
    branchExamPoints?: string;
} {
    const map = findMapByBranch(userId, branchId);
    if (!map || map.mode !== "exam" || !map.examFocus)
        return {};
    const branch = map.branches.find((b) => b.id === branchId);
    return {
        examFocus: map.examFocus,
        branchExamPoints: branch?.examPoints,
    };
}
export function generatePlan(userId: string, input: PlanInput): QuestionPlan | null {
    const branch = getBranchForUser(userId, input.branchId);
    if (!branch)
        return null;
    const stat = getBranchStatForUser(userId, input.branchId);
    const { examFocus } = lookupExamContext(userId, input.branchId);
    const total = input.choice + input.short_answer + input.analysis + input.calculation;
    if (total <= 0)
        return null;
    // ----- 1. concept pool -----
    // exam 模式：concept pool 来自本 branch 的 coreConcepts（这些是 LLM 从 examPoints 里抽取的细颗粒考点）
    // thinking 模式：保持原有 weakConcepts + branch.coreConcepts 逻辑
    let weakConcepts: string[];
    let otherConcepts: string[];
    if (examFocus) {
        // exam 模式下 branch.coreConcepts 是从 examPoints 提取的可命题细颗粒
        const pool = branch.coreConcepts;
        weakConcepts = pool.filter((p) => stat?.recentWeakConcepts.includes(p));
        otherConcepts = pool.filter((p) => !weakConcepts.includes(p));
        // 兜底：若 coreConcepts 为空，用 modelName 自身
        if (otherConcepts.length === 0 && weakConcepts.length === 0) {
            otherConcepts = [branch.modelName];
        }
    }
    else {
        weakConcepts = stat?.recentWeakConcepts ?? [];
        const allConcepts = branch.coreConcepts;
        otherConcepts = allConcepts.filter((c) => !weakConcepts.includes(c));
    }
    // ----- 2. focus distribution (plan §9) -----
    // if focusWeakness, weak concepts take 40%-60% of items
    let weakTargetRatio = 0;
    if (input.focusWeakness && weakConcepts.length > 0) {
        weakTargetRatio = 0.5; // mid of 0.4-0.6
    }
    const weakCount = Math.round(total * weakTargetRatio);
    const otherCount = total - weakCount;
    // ----- 3. difficulty mix -----
    const difficultyMix = computeDifficultyMix(total, input.difficulty);
    // ----- 4. plannedItems -----
    // Build a flat list of concept assignments, then assign (type, difficulty).
    const conceptAssignments: string[] = [];
    // round-robin fill weak concepts up to weakCount
    for (let i = 0; i < weakCount; i++) {
        conceptAssignments.push(weakConcepts[i % weakConcepts.length]);
    }
    // fill remaining with other concepts (cycle if not enough)
    if (otherConcepts.length > 0) {
        for (let i = 0; i < otherCount; i++) {
            conceptAssignments.push(otherConcepts[i % otherConcepts.length]);
        }
    }
    else if (conceptAssignments.length < total) {
        // no "other" concepts — fall back to weak concepts
        for (let i = conceptAssignments.length; i < total; i++) {
            conceptAssignments.push(weakConcepts[i % weakConcepts.length]);
        }
    }
    // type sequence: choice..., short_answer..., analysis..., calculation...
    const typeSequence: QuestionType[] = [
        ...Array<QuestionType>(input.choice).fill("choice"),
        ...Array<QuestionType>(input.short_answer).fill("short_answer"),
        ...Array<QuestionType>(input.analysis).fill("analysis"),
        ...Array<QuestionType>(input.calculation).fill("calculation"),
    ];
    // difficulty sequence according to mix
    const difficultySequence = expandDifficultyMix(difficultyMix, total);
    // branch only supports a subset of question types (branch.questionTypes).
    // For unsupported types, leave the plan but mark purpose accordingly;
    // the generator will fall back to a generic template.
    const plannedItems: PlannedQuestionItem[] = [];
    for (let i = 0; i < total; i++) {
        const t = typeSequence[i];
        const d = difficultySequence[i] ?? "medium";
        const concept = conceptAssignments[i];
        const purpose = input.focusWeakness
            ? tr("针对薄弱知识点「{0}」设计{1}训练", [concept, typeLabel(t)]) : tr("巩固核心知识点「{0}」的{1}理解", [concept, typeLabel(t)]);
        const item: PlannedQuestionItem = {
            questionType: t,
            targetConcept: concept,
            difficulty: d,
            purpose,
            misconceptionToTest: pickMisconception(branch, concept),
        };
        plannedItems.push(item);
    }
    const plan: QuestionPlan = {
        id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        branchId: branch.id,
        targetModelName: branch.modelName,
        trainingGoal: buildTrainingGoal(branch, input, weakConcepts, examFocus),
        selectedConcepts: Array.from(new Set(conceptAssignments)),
        weakConceptsFromHistory: weakConcepts,
        questionDistribution: {
            choice: input.choice,
            short_answer: input.short_answer,
            analysis: input.analysis,
            calculation: input.calculation,
        },
        difficultyMix,
        plannedItems,
        createdAt: new Date().toISOString(),
    };
    return plan;
}
// ----------------------------------------------------
function computeDifficultyMix(total: number, difficulty: PlanInput["difficulty"]): {
    easy: number;
    medium: number;
    hard: number;
} {
    if (difficulty !== "mixed") {
        return {
            easy: difficulty === "easy" ? total : 0,
            medium: difficulty === "medium" ? total : 0,
            hard: difficulty === "hard" ? total : 0,
        };
    }
    // balanced mix: easy 30%, medium 45%, hard 25%
    const easy = Math.round(total * 0.3);
    const hard = Math.round(total * 0.25);
    const medium = Math.max(0, total - easy - hard);
    return { easy, medium, hard };
}
function expandDifficultyMix(mix: {
    easy: number;
    medium: number;
    hard: number;
}, total: number): DifficultyLevel[] {
    const seq: DifficultyLevel[] = [
        ...Array<DifficultyLevel>(mix.easy).fill("easy"),
        ...Array<DifficultyLevel>(mix.medium).fill("medium"),
        ...Array<DifficultyLevel>(mix.hard).fill("hard"),
    ];
    // pad/trim to total
    while (seq.length < total)
        seq.push("medium");
    return seq.slice(0, total);
}
function pickMisconception(branch: MapBranch, concept: string): string {
    return (branch.commonMisconceptions.find((m) => m.includes(concept)) ??
        branch.commonMisconceptions[0] ?? tr("对核心概念理解不到位"));
}
function typeLabel(t: QuestionType): string {
    return t === "choice"
        ? tr("选择题") : t === "short_answer"
        ? tr("简答题") : t === "analysis"
        ? tr("分析题") : tr("计算题");
}
function buildTrainingGoal(branch: MapBranch, input: PlanInput, weak: string[], examFocus?: ExamFocus): string {
    const parts: string[] = [tr("围绕「{0}」", [branch.modelName])];
    if (examFocus) {
        parts.push(tr("严格针对期末考点大纲（共 {0} 个可命题细颗粒）", [branch.coreConcepts.length]));
    }
    else if (input.focusWeakness && weak.length > 0) {
        parts.push(tr("重点攻克薄弱点：{0}", [weak.join("、")]));
    }
    else {
        parts.push(tr("覆盖核心知识点：{0}", [branch.coreConcepts.join("、")]));
    }
    parts.push(tr("共 {0} 题（选择 {1} / 简答 {2} / 分析 {3} / 计算 {4}）", [input.choice + input.short_answer + input.analysis + input.calculation, input.choice, input.short_answer, input.analysis, input.calculation]));
    return parts.join("，");
}
// =====================================================
// Phase 4: LLM-based Question Plan generation (plan §6.2)
//  - 失败/不可用 → 返回 null，由 route 层回退到规则版 generatePlan
//  - exam 模式：在 system prompt 末尾追加 EXAM_PLAN_ADDENDUM
// =====================================================
export async function generatePlanWithLlm(userId: string, input: PlanInput): Promise<QuestionPlan | null> {
    if (!isLlmAvailable())
        return null;
    const branch = getBranchForUser(userId, input.branchId);
    if (!branch)
        return null;
    const stat = getBranchStatForUser(userId, input.branchId);
    const { examFocus, branchExamPoints } = lookupExamContext(userId, input.branchId);
    const userPrompt = buildPlanUserPrompt({
        branch: {
            modelName: branch.modelName,
            coreQuestion: branch.coreQuestion,
            modelSummary: branch.modelSummary,
            prerequisites: branch.prerequisites,
            coreConcepts: branch.coreConcepts,
            commonMisconceptions: branch.commonMisconceptions,
            questionTypes: branch.questionTypes,
            difficultyLadder: branch.difficultyLadder,
        },
        weakConcepts: stat?.recentWeakConcepts ?? [],
        conceptMastery: stat?.conceptMastery.map((c) => ({
            concept: c.concept,
            mastery: c.mastery,
        })) ?? [],
        choice: input.choice,
        short_answer: input.short_answer,
        analysis: input.analysis,
        calculation: input.calculation,
        difficulty: input.difficulty,
        focusWeakness: input.focusWeakness,
    });
    // exam 模式：把本 branch 的 examPoints（详细 Markdown 片段）注入到 user prompt
    const finalUserPrompt = examFocus
        ? `${userPrompt}\n\n=== EXAM 模式 · 本 branch 的考点大纲片段（出题唯一依据）===\n${branchExamPoints ?? "（未提供片段，请仅基于 coreConcepts 出题）"}\n\n用户备注：${examFocus.notes ?? "（无）"}`
        : userPrompt;
    const systemPrompt = examFocus
        ? PLAN_SYSTEM_PROMPT + EXAM_PLAN_ADDENDUM
        : PLAN_SYSTEM_PROMPT;
    try {
        const raw = await llmClient.completeJson(systemPrompt, finalUserPrompt);
        return coerceLlmPlan(userId, raw, branch, input, examFocus);
    }
    catch {
        return null; // route 层回退规则版
    }
}
function coerceLlmPlan(userId: string, raw: unknown, branch: MapBranch, input: PlanInput, examFocus?: ExamFocus): QuestionPlan | null {
    if (!raw || typeof raw !== "object")
        return null;
    const o = raw as Record<string, unknown>;
    const plannedItemsRaw = Array.isArray(o.plannedItems) ? o.plannedItems : [];
    const plannedItems: PlannedQuestionItem[] = [];
    for (const item of plannedItemsRaw) {
        if (!item || typeof item !== "object")
            continue;
        const it = item as Record<string, unknown>;
        const questionType = it.questionType as QuestionType;
        if (!["choice", "short_answer", "analysis", "calculation"].includes(questionType))
            continue;
        const difficulty = it.difficulty as DifficultyLevel;
        if (!["easy", "medium", "hard"].includes(difficulty))
            continue;
        let targetConcept = String(it.targetConcept ?? "").trim();
        if (!targetConcept)
            continue;
        // exam 模式：若 LLM 给出的 targetConcept 不在 branch.coreConcepts 内，
        // 尝试 fuzzy 匹配；仍不命中则丢弃（不允许考本 branch 考点之外的内容）
        if (examFocus) {
            const pool = branch.coreConcepts;
            const hit = pool.find((k) => k === targetConcept ||
                k.includes(targetConcept) ||
                targetConcept.includes(k));
            if (!hit)
                continue;
            targetConcept = hit; // 规范化到 branch 的 coreConcept 原文
        }
        plannedItems.push({
            questionType,
            targetConcept,
            difficulty,
            purpose: String(it.purpose ?? tr("由 LLM 规划的考点")),
            misconceptionToTest: it.misconceptionToTest
                ? String(it.misconceptionToTest)
                : undefined,
        });
    }
    // 兜底：LLM 给的条数与用户要求不一致 → 强制对齐（plan §13.2 补生成）
    const targetTotal = input.choice + input.short_answer + input.analysis + input.calculation;
    if (plannedItems.length === 0)
        return null;
    // 统计 LLM 实际分布
    const dist = { choice: 0, short_answer: 0, analysis: 0, calculation: 0 };
    for (const p of plannedItems)
        dist[p.questionType as keyof typeof dist]++;
    // 如果分布严重不匹配（任一类型缺 ≥2 道），降级到规则版
    const maxGap = Math.max(Math.abs(dist.choice - input.choice), Math.abs(dist.short_answer - input.short_answer), Math.abs(dist.analysis - input.analysis), Math.abs(dist.calculation - input.calculation));
    if (maxGap > 2 || Math.abs(plannedItems.length - targetTotal) > 2) {
        return null;
    }
    const difficultyMix = {
        easy: plannedItems.filter((p) => p.difficulty === "easy").length,
        medium: plannedItems.filter((p) => p.difficulty === "medium").length,
        hard: plannedItems.filter((p) => p.difficulty === "hard").length,
    };
    return {
        id: `plan_llm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        branchId: branch.id,
        targetModelName: branch.modelName,
        trainingGoal: String(o.trainingGoal ?? tr("LLM 规划的训练计划")),
        selectedConcepts: Array.from(new Set(plannedItems.map((p) => p.targetConcept))),
        weakConceptsFromHistory: Array.isArray(o.weakConceptsFromHistory) && o.weakConceptsFromHistory.length
            ? (o.weakConceptsFromHistory as string[]).map(String)
            : (getBranchStatForUser(userId, branch.id)?.recentWeakConcepts ?? []),
        questionDistribution: {
            choice: input.choice,
            short_answer: input.short_answer,
            analysis: input.analysis,
            calculation: input.calculation,
        },
        difficultyMix,
        plannedItems: plannedItems.slice(0, targetTotal),
        createdAt: new Date().toISOString(),
    };
}
