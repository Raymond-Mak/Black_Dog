// =====================================================
// PLAN §13 — Learning Step 骨架构建
//  - 基础 7 步固定
//  - 根据 subjectArea + learningModes 插入 1–2 个扩展步骤
//  - 扩展步骤不超过 2 个，避免流程过长
// 纯函数。
// =====================================================
import type { LearningMode, LearningStepType, SubjectArea } from "../../types";

const BASE_STEPS: LearningStepType[] = [
  "overview",
  "model_diagram",
  "concept_chain",
  "core_mechanism",
  "worked_example",
  "misconceptions",
  "micro_check",
  "quiz_ready",
];

// PLAN §6.2 LearningMode → 扩展步骤候选
const MODE_EXTENSION_MAP: Record<LearningMode, LearningStepType[]> = {
  conceptual: [],
  calculation: ["formula_derivation", "calculation_drill"],
  procedural: ["step_by_step_trace"],
  visual: ["visual_diagram", "step_by_step_trace"],
  coding: ["code_walkthrough", "debugging_task"],
  case_based: ["case_analysis", "comparison"],
  experimental: ["experiment_design", "data_interpretation"],
  argumentative: ["claim_evidence_reasoning", "comparison"],
  memorization: ["memory_anchor", "retrieval_practice"],
};

// PLAN §6.3 不同学科的 mode 优先级
const SUBJECT_PRIORITY: Record<SubjectArea, LearningMode[]> = {
  computer_science: ["coding", "procedural", "visual", "calculation", "conceptual"],
  mathematics: ["calculation", "procedural", "visual", "conceptual"],
  engineering: ["calculation", "experimental", "visual", "procedural"],
  physics: ["calculation", "experimental", "visual", "procedural"],
  chemistry: ["calculation", "experimental", "visual", "procedural"],
  biology: ["case_based", "procedural", "visual", "memorization"],
  medicine: ["case_based", "procedural", "visual", "memorization"],
  humanities: ["case_based", "argumentative", "conceptual"],
  social_science: ["case_based", "argumentative", "conceptual"],
  // ethics 在 plan 中含 comparison，但 comparison 不是 mode；这里用 argumentative+case_based 驱动
  ethics: ["case_based", "argumentative", "conceptual"],
  language_learning: ["memorization", "procedural", "case_based"],
  general: ["conceptual", "case_based", "procedural", "calculation"],
};

/**
 * PLAN §6.2 / §6.3
 * 根据 subjectArea 的 mode 优先级遍历该 branch 的 learningModes，
 * 收集候选扩展步骤，最多取 2 个，去重。
 */
export function chooseExtensionSteps(
  subjectArea: SubjectArea,
  learningModes: LearningMode[],
): LearningStepType[] {
  const priority = SUBJECT_PRIORITY[subjectArea] ?? SUBJECT_PRIORITY.general;
  const candidates: LearningStepType[] = [];

  for (const mode of priority) {
    if (!learningModes.includes(mode)) continue;
    for (const step of MODE_EXTENSION_MAP[mode] ?? []) {
      if (!candidates.includes(step)) candidates.push(step);
    }
    if (candidates.length >= 2) break;
  }

  return candidates.slice(0, 2);
}

/**
 * PLAN §6.1 构建完整步骤序列：
 *  overview, model_diagram, concept_chain, core_mechanism,
 *  [ext1], worked_example, [ext2],
 *  misconceptions, micro_check, quiz_ready
 */
export function buildStepSkeleton(
  subjectArea: SubjectArea,
  learningModes: LearningMode[],
): LearningStepType[] {
  const extensions = chooseExtensionSteps(subjectArea, learningModes);
  const result: LearningStepType[] = [];

  for (const step of BASE_STEPS) {
    result.push(step);
    if (step === "core_mechanism" && extensions[0]) {
      result.push(extensions[0]);
    }
    if (step === "worked_example" && extensions[1]) {
      result.push(extensions[1]);
    }
  }
  return result;
}
