import { tr } from "../../i18n";
// =====================================================
// Learning 组件共享工具
// =====================================================
import type { LearningStepType } from "../../types";

const LABEL: Partial<Record<LearningStepType, string>> = {
  overview: "概览",
  model_diagram: "模型图示",
  concept_chain: "概念链",
  core_mechanism: "核心机制",
  worked_example: "典型例题",
  misconceptions: "常见误区",
  micro_check: "学习检测",
  quiz_ready: "进入 Quiz",
  formula_derivation: "公式推导",
  calculation_drill: "计算练习",
  visual_diagram: "图示结构",
  step_by_step_trace: "逐步追踪",
  code_walkthrough: "代码走读",
  debugging_task: "调试任务",
  case_analysis: "案例分析",
  comparison: "对比辨析",
  claim_evidence_reasoning: "论证训练",
  experiment_design: "实验设计",
  data_interpretation: "数据解读",
  memory_anchor: "记忆锚点",
  retrieval_practice: "回忆练习",
};

export function payloadLabel(t: LearningStepType): string {
  return tr(LABEL[t] ?? t);
}

// 基础步骤以外的都视为扩展
export const BASE_STEP_TYPES: LearningStepType[] = [
  "overview",
  "model_diagram",
  "concept_chain",
  "core_mechanism",
  "worked_example",
  "misconceptions",
  "micro_check",
  "quiz_ready",
];

export function isExtension(t: LearningStepType): boolean {
  return !BASE_STEP_TYPES.includes(t);
}
