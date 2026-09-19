import { findMapByBranch, getBranchForUser } from "../../db/repository";
import { searchMaterialChunks } from "../learning/learningRetriever";
import type {
  AnyQuestion,
  BaseQuestion,
  BranchMastery,
  CalculationQuestion,
  ChoiceQuestion,
  DifficultyLevel,
  EvidenceSource,
  ExamFocus,
  MapBranch,
  PlannedQuestionItem,
  QuestionPlan,
  RubricItem,
} from "../../types";
import { isLlmAvailable, llmForQuiz as llmClient } from "../llm";
import {
  buildQuestionsUserPrompt,
  QUESTIONS_SYSTEM_PROMPT,
} from "../llm/prompts";
import { validateQuestions } from "./validator";

// ---------------------------------------------------------------
// Phase 2 mock 题目生成器（模板驱动，可批量产出，未接 LLM）
// Phase 4 将替换 LlmClient 内部实现，对外接口保持不变
// ---------------------------------------------------------------

export interface GenerateResult {
  plan: QuestionPlan;
  questions: AnyQuestion[];
  dropped: { errors: string[] }[];
  /** 校验失败后是否触发过 1 次重试（plan §7.2） */
  retried: boolean;
}

export function generateQuestions(userId: string, plan: QuestionPlan): GenerateResult {
  const branch = getBranchForUser(userId, plan.branchId);
  const weakConcepts = new Set(plan.weakConceptsFromHistory);

  const firstPass: AnyQuestion[] = plan.plannedItems.map((item, idx) =>
    buildQuestion(plan, branch, item, idx, weakConcepts),
  );

  const firstResult = validateQuestions(firstPass);
  let valid = firstResult.valid;
  let dropped: { errors: string[] }[] = firstResult.dropped.map((d) => ({
    errors: d.errors,
  }));

  // plan §7.2: 失败时最多重试 1 次
  let retried = false;
  if (firstResult.dropped.length > 0) {
    retried = true;
    const retryPass: AnyQuestion[] = firstResult.dropped.map((d, idx) => {
      // 对失败题目降级为通用模板（高确定性，必通过校验）
      return buildGenericQuestion(
        plan,
        branch,
        plan.plannedItems[firstPass.length - firstResult.dropped.length + idx] ??
          plan.plannedItems[idx],
        1000 + idx,
        weakConcepts,
      );
    });
    const retry = validateQuestions(retryPass);
    valid = valid.concat(retry.valid);
    dropped = retry.dropped.map((d) => ({ errors: d.errors }));
  }

  return { plan, questions: valid, dropped, retried };
}

// ---------------------------------------------------------------
// 内部：根据 (branch, concept, type) 选择模板
// ---------------------------------------------------------------

function buildQuestion(
  plan: QuestionPlan,
  branch: MapBranch | null,
  item: PlannedQuestionItem,
  index: number,
  weakConcepts: Set<string>,
): AnyQuestion {
  const id = `q_${plan.id}_${index}`;
  const base: Omit<BaseQuestion, "type"> = {
    id,
    branchId: plan.branchId,
    modelName: plan.targetModelName,
    targetConcepts: [item.targetConcept],
    difficulty: item.difficulty,
    stem: "",
    explanation: "",
    evidenceSources: branch?.evidenceSources ?? [],
    scoring: defaultScoring(item.difficulty, weakConcepts.has(item.targetConcept)),
  };

  // seed 专用模板已随 seed 删除而移除；统一走通用模板
  return buildGenericQuestion(plan, branch, item, index, weakConcepts);
}

// ---- default scoring rubric ----
function defaultScoring(difficulty: DifficultyLevel, isWeak: boolean): {
  totalPoints: number;
  rubricItems: RubricItem[];
  commonDeductions: { errorType: string; description: string; deductionPoints: number }[];
} {
  const total = difficulty === "hard" ? 12 : difficulty === "easy" ? 10 : 10;
  return {
    totalPoints: total,
    rubricItems: [
      { id: "r1", description: "答案正确", points: Math.round(total * 0.6) },
      {
        id: "r2",
        description: "解析或步骤合理",
        points: Math.round(total * 0.4),
      },
    ],
    commonDeductions: [
      {
        errorType: isWeak ? "weak_concept_error" : "concept_error",
        description: "核心概念掌握不牢",
        deductionPoints: Math.round(total * 0.3),
      },
    ],
  };
}

// ===============================================================
// 通用兜底模板（保证校验必过）
// ===============================================================
function buildGenericQuestion(
  plan: QuestionPlan,
  branch: MapBranch | null,
  item: PlannedQuestionItem,
  index: number,
  weakConcepts: Set<string>,
): AnyQuestion {
  const id = `q_${plan.id}_gen_${index}`;
  const base: Omit<BaseQuestion, "type"> = {
    id,
    branchId: plan.branchId,
    modelName: plan.targetModelName,
    targetConcepts: [item.targetConcept],
    difficulty: item.difficulty,
    stem: "",
    explanation: "",
    evidenceSources: branch?.evidenceSources ?? [],
    scoring: defaultScoring(item.difficulty, weakConcepts.has(item.targetConcept)),
  };

  const conceptLabel = item.targetConcept;
  const branchLabel = plan.targetModelName;

  if (item.questionType === "choice") {
    return {
      ...base,
      type: "choice",
      stem: `关于「${branchLabel}」中的概念「${conceptLabel}」，下列说法正确的是？`,
      explanation: `正确选项对应核心知识点「${conceptLabel}」的标准定义。其他选项为常见误区或无关描述。`,
      options: [
        { id: "A", text: `${conceptLabel} 的标准定义（依据教材）` },
        { id: "B", text: `混淆 ${conceptLabel} 与其他相近概念` },
        { id: "C", text: `忽略 ${conceptLabel} 的影响因素` },
        { id: "D", text: `${conceptLabel} 仅在特殊情况下成立` },
      ],
      correctOptionIds: ["A"],
      isMultipleChoice: false,
    };
  }
  if (item.questionType === "short_answer" || item.questionType === "analysis") {
    const isAnalysis = item.questionType === "analysis";
    return {
      ...base,
      type: item.questionType,
      stem: isAnalysis
        ? `分析题：在「${branchLabel}」中，请结合原理分析「${conceptLabel}」的核心思想与适用条件。`
        : `简答题：请简要说明「${branchLabel}」中「${conceptLabel}」的含义与作用。`,
      explanation: `参考要点见 keyPoints；评分由 LLM 对照参考答案给分。`,
      referenceAnswer: `${conceptLabel}：${branch?.modelSummary ?? "见 Map 分支核心要点"}。`,
      keyPoints: [conceptLabel, `${conceptLabel} 的定义与作用`, "适用条件与边界"],
    };
  }
  // calculation
  const seed = hashString(`${item.targetConcept}-${index}`);
  const a = pick([2, 4, 8, 16], seed);
  const b = pick([3, 5, 10], seed >> 4);
  const c = a * b;
  return {
    ...base,
    type: "calculation",
    stem: `针对概念「${conceptLabel}」的计算题：设 a = ${a}，b = ${b}，求 c = a × b。`,
    explanation: `c = ${a} × ${b} = ${c}。`,
    variables: [
      { symbol: "a", value: a, description: "输入 a" },
      { symbol: "b", value: b, description: "输入 b" },
    ],
    expectedResult: { value: c, expression: "a*b" },
    solutionSteps: [`c = a × b = ${a} × ${b} = ${c}`],
    tolerance: 0,
  };
}

// ---------------------------------------------------------------
// helpers
// ---------------------------------------------------------------
function hashString(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}
function pick<T>(arr: T[], seed: number): T {
  return arr[seed % arr.length];
}

// expose BranchMastery type alias for downstream callers
export type { BranchMastery };

// =====================================================
// Phase 4: LLM-based Question Generation (plan §6.3)
//  - 调用 LLM 按 plan 逐条生成题目
//  - 经 validator 校验（§7.2），失败时最多重试 1 次
//  - 计算题 expectedResult 用后端确定性代码重算（GLM接入.md 关键风险）
//  - LLM 不可用 / 失败 → 返回 null，route 层回退到 mock generateQuestions
// =====================================================
export async function generateQuestionsWithLlm(
  userId: string,
  plan: QuestionPlan,
): Promise<GenerateResult | null> {
  if (!isLlmAvailable()) return null;
  const branch = getBranchForUser(userId, plan.branchId);

  // 反查 map，检测是否为 exam 模式
  const parentMap = findMapByBranch(userId, plan.branchId);
  const examFocus: ExamFocus | undefined =
    parentMap?.mode === "exam" ? parentMap.examFocus : undefined;
  const branchExamPoints = branch?.examPoints;

  const materialChunks = collectRelevantChunks(userId, plan, branch, parentMap?.folderId);
  let userPrompt = buildQuestionsUserPrompt({
    plan: {
      branchId: plan.branchId,
      targetModelName: plan.targetModelName,
      trainingGoal: plan.trainingGoal,
      plannedItems: plan.plannedItems,
    },
    branch: branch
      ? {
          modelName: branch.modelName,
          modelSummary: branch.modelSummary,
          coreConcepts: branch.coreConcepts,
          commonMisconceptions: branch.commonMisconceptions,
          evidenceSources: branch.evidenceSources,
        }
      : {
          modelName: plan.targetModelName,
          modelSummary: "",
          coreConcepts: plan.selectedConcepts,
          commonMisconceptions: [],
          evidenceSources: [],
        },
    materialChunks,
  });

  // exam 模式：把本 branch 的考点大纲 Markdown 片段注入 user prompt，作为出题唯一依据
  if (examFocus) {
    const branchMd =
      typeof branchExamPoints === "string" && branchExamPoints.trim()
        ? branchExamPoints
        : "（未提供本分支考点片段，请仅基于 coreConcepts 出题）";
    userPrompt += `\n\n=== EXAM 模式 · 本 branch 的考点大纲片段（出题唯一依据）===\n${branchMd}\n\n用户备注：${examFocus.notes ?? "（无）"}`;
  }

  const systemPrompt = examFocus
    ? QUESTIONS_SYSTEM_PROMPT +
      "\n\n【EXAM 模式】所有题目的 targetConcepts 必须严格来自本 branch 的 coreConcepts（这些是从用户给的考点大纲片段中抽取的可命题细颗粒），禁止考考点之外的内容。优先考查大纲片段中的踩分点/陷阱。"
    : QUESTIONS_SYSTEM_PROMPT;

  let questions: AnyQuestion[] = [];
  try {
    const raw = await llmClient.completeJson(systemPrompt, userPrompt);
    questions = coerceLlmQuestions(userId, raw, plan);
  } catch {
    return null;
  }

  // 第一次校验
  const first = validateQuestions(questions);
  let valid = first.valid;
  let dropped: { errors: string[] }[] = first.dropped.map((d) => ({
    errors: d.errors,
  }));
  let retried = false;

  // §7.2: 失败时最多重试 1 次（针对失败的题目重新请求 LLM）
  if (first.dropped.length > 0 && first.dropped.length <= questions.length) {
    retried = true;
    const retryItems = plan.plannedItems.filter(
      (_, i) =>
        i < questions.length &&
        first.dropped.some((d) => d.question === questions[i]),
    );
    try {
      const retryRaw = await llmClient.completeJson(
        QUESTIONS_SYSTEM_PROMPT +
          "\n\n上一批题目校验失败，请严格按规则重新生成这些题目，确保字段完整。",
        buildQuestionsUserPrompt({
          plan: {
            branchId: plan.branchId,
            targetModelName: plan.targetModelName,
            trainingGoal: plan.trainingGoal,
            plannedItems:
              retryItems.length > 0 ? retryItems : plan.plannedItems,
          },
          branch: branch
            ? {
                modelName: branch.modelName,
                modelSummary: branch.modelSummary,
                coreConcepts: branch.coreConcepts,
                commonMisconceptions: branch.commonMisconceptions,
                evidenceSources: branch.evidenceSources,
              }
            : {
                modelName: plan.targetModelName,
                modelSummary: "",
                coreConcepts: plan.selectedConcepts,
                commonMisconceptions: [],
                evidenceSources: [],
              },
          materialChunks,
        }),
      );
      const retryQs = coerceLlmQuestions(userId, retryRaw, plan).slice(
        0,
        first.dropped.length,
      );
      const retry = validateQuestions(retryQs);
      valid = valid.concat(retry.valid);
      dropped = retry.dropped.map((d) => ({ errors: d.errors }));
    } catch {
      // 重试整体失败 → 保留第一次的 valid/dropped
    }
  }

  return { plan, questions: valid, dropped, retried };
}

// ---- 把 LLM 返回的 questions[] 规整为合法 AnyQuestion[] ----
function coerceLlmQuestions(
  userId: string,
  raw: unknown,
  plan: QuestionPlan,
): AnyQuestion[] {
  if (!raw || typeof raw !== "object") return [];
  const o = raw as Record<string, unknown>;
  const arr = Array.isArray(o.questions) ? o.questions : [];
  const out: AnyQuestion[] = [];
  arr.forEach((item, idx) => {
    if (!item || typeof item !== "object") return;
    const q = coerceOneQuestion(userId, item as Record<string, unknown>, plan, idx);
    if (q) out.push(q);
  });
  return out;
}

function coerceOneQuestion(
  userId: string,
  o: Record<string, unknown>,
  plan: QuestionPlan,
  idx: number,
): AnyQuestion | null {
  const type = o.type;
  const item = plan.plannedItems[idx];
  const id = `q_${plan.id}_llm_${idx}`;
  const base: Omit<BaseQuestion, "type"> = {
    id,
    branchId: plan.branchId,
    modelName: plan.targetModelName,
    targetConcepts: Array.isArray(o.targetConcepts)
      ? (o.targetConcepts as unknown[]).map(String)
      : item
      ? [item.targetConcept]
      : ["unknown"],
    difficulty: ((): DifficultyLevel => {
      const d = o.difficulty as DifficultyLevel;
      return ["easy", "medium", "hard"].includes(d) ? d : item?.difficulty ?? "medium";
    })(),
    stem: String(o.stem ?? "").trim(),
    explanation: String(o.explanation ?? "").trim(),
    evidenceSources: branchEvidence(userId, plan.branchId),
    scoring:
      (o.scoring && typeof o.scoring === "object"
        ? (o.scoring as BaseQuestion["scoring"])
        : null) ?? {
        totalPoints: 10,
        rubricItems: [],
        commonDeductions: [],
      },
  };

  if (type === "choice") {
    const options = Array.isArray(o.options)
      ? (o.options as unknown[])
          .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
          .map((x, i) => ({
            id: String(x.id ?? ["A", "B", "C", "D"][i] ?? `O${i}`),
            text: String(x.text ?? "").trim(),
          }))
      : [];
    const correct = Array.isArray(o.correctOptionIds)
      ? (o.correctOptionIds as unknown[]).map(String)
      : [];
    return {
      ...base,
      type: "choice",
      options,
      correctOptionIds: correct,
      isMultipleChoice: false,
    };
  }
  if (type === "short_answer" || type === "analysis") {
    const referenceAnswer = String(o.referenceAnswer ?? "").trim();
    const keyPoints = Array.isArray(o.keyPoints)
      ? (o.keyPoints as unknown[]).map((x) => String(x)).filter(Boolean)
      : [];
    return {
      ...base,
      type: type as "short_answer" | "analysis",
      referenceAnswer,
      keyPoints,
    };
  }
  if (type === "calculation") {
    const vars = Array.isArray(o.variables)
      ? (o.variables as unknown[])
          .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
          .map((x, i) => ({
            symbol: String(x.symbol ?? `v${i + 1}`),
            value:
              typeof x.value === "number"
                ? x.value
                : String(x.value ?? ""),
            unit: typeof x.unit === "string" ? x.unit : undefined,
            description: String(x.description ?? ""),
          }))
      : [];
    const expectedResult = o.expectedResult as
      | Record<string, unknown>
      | undefined;
    const steps = Array.isArray(o.solutionSteps)
      ? (o.solutionSteps as unknown[]).map(String)
      : [];
    const tolerance =
      typeof o.tolerance === "number" ? o.tolerance : undefined;
    const calcQ: CalculationQuestion = {
      ...base,
      type: "calculation",
      variables: vars,
      expectedResult: {
        value:
          expectedResult && "value" in expectedResult
            ? (expectedResult.value as number | string)
            : 0,
        unit:
          expectedResult && typeof expectedResult.unit === "string"
            ? expectedResult.unit
            : undefined,
        expression:
          expectedResult && typeof expectedResult.expression === "string"
            ? expectedResult.expression
            : undefined,
      },
      solutionSteps: steps,
      tolerance,
    };
    // GLM接入.md 关键风险：后端用确定性代码重算数值答案
    recalcExpectedResult(calcQ);
    return calcQ;
  }
  return null;
}

// 简单确定性重算：若能从 variables 推出唯一数值，覆盖 expectedResult.value
function recalcExpectedResult(q: CalculationQuestion): void {
  const expr = q.expectedResult.expression?.toLowerCase() ?? "";
  const vars: Record<string, number> = {};
  let allNumeric = true;
  for (const v of q.variables) {
    if (typeof v.value === "number") vars[v.symbol.toLowerCase()] = v.value;
    else {
      const n = Number(v.value);
      if (!Number.isFinite(n)) {
        allNumeric = false;
        break;
      }
      vars[v.symbol.toLowerCase()] = n;
    }
  }
  if (!allNumeric || Object.keys(vars).length === 0) return;

  // 仅在表达式可被安全求值（只含已知变量名 + 数字 + 基本运算符）时重算
  const known = Object.keys(vars).sort((a, b) => b.length - a.length);
  // 防止表达式包含意外字符（仅允许字母数字 _ . * / + - ( ) 空白）
  if (!/^[\w\s.*/+()_-]+$/.test(expr)) return;
  // 替换已知变量
  let js = expr;
  for (const k of known) {
    const re = new RegExp(`\\b${k}\\b`, "g");
    js = js.replace(re, String(vars[k]));
  }
  // 仍含未知变量名 → 放弃
  if (/[a-zA-Z_]/.test(js.replace(/Math\./g, ""))) return;
  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function(`"use strict"; return (${js});`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = (fn as () => number)();
    if (Number.isFinite(r)) {
      q.expectedResult.value = Math.round(r * 1e6) / 1e6;
      if (q.tolerance === undefined) q.tolerance = 1e-6;
    }
  } catch {
    // 表达式无法求值 → 保留 LLM 给的值
  }
}

function branchEvidence(userId: string, branchId: string): EvidenceSource[] {
  const b = getBranchForUser(userId, branchId);
  return b?.evidenceSources ?? [];
}

function collectRelevantChunks(
  userId: string,
  plan: QuestionPlan,
  branch: MapBranch | null,
  folderId?: string | null,
): { title?: string; text: string; section?: string }[] {
  // 从 plan 和 branch 构建关键词查询
  const queryParts: string[] = [];
  if (branch) {
    queryParts.push(branch.modelName, ...branch.coreConcepts);
  }
  queryParts.push(plan.targetModelName);
  for (const item of plan.plannedItems) {
    queryParts.push(item.targetConcept);
  }
  const query = queryParts.filter(Boolean).join(" ");

  // 关键词搜索，topK 慷慨（后续由 token 预算裁剪）
  const ranked = searchMaterialChunks(userId, query, 50, folderId);
  const result = ranked.map((c) => ({
    title: c.title,
    section: c.section,
    text: c.text,
  }));

  // 检索结果太少时，用 branch evidenceSources 作为 fallback
  if (result.length < 3 && branch) {
    for (const e of branch.evidenceSources) {
      if (e.quote) result.push({ title: e.title, section: e.section, text: e.quote });
    }
  }

  return result;
}
