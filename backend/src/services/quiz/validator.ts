import type { AnyQuestion } from "../../types";

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

/**
 * 校验规则来自 plan.md §7.2
 *  - 选择题：4 个选项；单个正确答案；正确答案在选项中；stem/explanation 非空
 *  - 填空题：≥1 个空；每个空有非空 expectedAnswers；explanation 非空
 *  - 计算题：有 variables；有 expectedResult；有 solutionSteps；steps 非空
 *  - 通用：id/type/branchId/stem/targetConcepts/scoring 非空
 */
export function validateQuestion(q: AnyQuestion): ValidationResult {
  const errors: string[] = [];

  if (!q.id) errors.push("missing id");
  if (!q.type) errors.push("missing type");
  if (!q.branchId) errors.push("missing branchId");
  if (!q.modelName) errors.push("missing modelName");
  if (!q.stem?.trim()) errors.push("empty stem");
  if (!q.explanation?.trim()) errors.push("empty explanation");
  if (!q.targetConcepts?.length) errors.push("missing targetConcepts");
  if (!q.scoring || typeof q.scoring.totalPoints !== "number") {
    errors.push("invalid scoring");
  }

  switch (q.type) {
    case "choice": {
      if (!q.options || q.options.length !== 4) {
        errors.push("choice question must have exactly 4 options");
      }
      if (!q.correctOptionIds || q.correctOptionIds.length !== 1) {
        errors.push("single-choice question must have exactly 1 correctOptionId");
      }
      const correct = q.correctOptionIds?.[0];
      if (correct && q.options && !q.options.some((o) => o.id === correct)) {
        errors.push("correctOptionId not present in options");
      }
      break;
    }
    case "short_answer":
    case "analysis": {
      if (!q.referenceAnswer || !q.referenceAnswer.trim()) {
        errors.push(`${q.type} question must have a non-empty referenceAnswer`);
      }
      if (!q.keyPoints || q.keyPoints.length === 0) {
        errors.push(`${q.type} question must have at least 1 keyPoint`);
      }
      break;
    }
    case "calculation": {
      if (!q.variables || q.variables.length === 0) {
        errors.push("calculation question must have variables");
      }
      if (!q.expectedResult || q.expectedResult.value === undefined) {
        errors.push("calculation question must have expectedResult");
      }
      if (!q.solutionSteps || q.solutionSteps.length === 0) {
        errors.push("calculation question must have solutionSteps");
      }
      if (q.tolerance !== undefined && q.tolerance < 0) {
        errors.push("tolerance must be >= 0");
      }
      break;
    }
    default:
      errors.push(`unknown question type ${(q as { type: string }).type}`);
  }

  return { ok: errors.length === 0, errors };
}

export function validateQuestions(qs: AnyQuestion[]): {
  valid: AnyQuestion[];
  dropped: { question: AnyQuestion; errors: string[] }[];
} {
  const valid: AnyQuestion[] = [];
  const dropped: { question: AnyQuestion; errors: string[] }[] = [];
  for (const q of qs) {
    const r = validateQuestion(q);
    if (r.ok) valid.push(q);
    else dropped.push({ question: q, errors: r.errors });
  }
  return { valid, dropped };
}
