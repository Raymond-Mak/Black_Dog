// =====================================================
// PLAN §12 — SubjectArea & LearningMode 推断
//  1. branch 已有字段 → 直接用
//  2. 否则按关键词规则推断
//  3. 失败 fallback 到 general / ["conceptual"]
// 纯函数，无 IO，便于测试。
// =====================================================
import type { LearningMode, MapBranch, SubjectArea } from "../../types";

export interface InferredSubjectMode {
  subjectArea: SubjectArea;
  learningModes: LearningMode[];
}

export function inferSubjectAndModes(branch: MapBranch): InferredSubjectMode {
  // 1. branch 显式标注优先
  if (branch.subjectArea && branch.learningModes?.length) {
    return {
      subjectArea: branch.subjectArea,
      learningModes: branch.learningModes,
    };
  }

  const text = [
    branch.modelName,
    branch.coreQuestion,
    branch.modelSummary,
    ...branch.coreConcepts,
    ...branch.commonMisconceptions,
    ...(branch.prerequisites ?? []),
  ]
    .join(" ")
    .toLowerCase();

  const subjectArea = detectSubject(text);
  const learningModes = detectModes(text);

  return {
    subjectArea: branch.subjectArea ?? subjectArea,
    learningModes: branch.learningModes?.length
      ? branch.learningModes
      : learningModes,
  };
}

function detectSubject(text: string): SubjectArea {
  if (
    hasAny(text, [
      "cpu", "cache", "指令", "寄存器", "代码", "算法", "数据通路",
      "pipeline", "流水线", "操作系统", "编译", "内存", "地址",
      "register", "code", "algorithm", "datapath", "operating system", "compiler", "memory address",
    ])
  )
    return "computer_science";

  if (
    hasAny(text, [
      "公理", "定理", "证明", "方程", "函数", "微积分", "线性代数",
      "概率论", "矩阵", "导数", "积分",
      "axiom", "theorem", "proof", "equation", "calculus", "linear algebra", "probability", "matrix", "derivative", "integral",
    ])
  )
    return "mathematics";

  if (hasAny(text, ["力", "运动", "电磁", "量子", "热力学", "相对论", "force", "motion", "electromagnetism", "quantum", "thermodynamics", "relativity"]))
    return "physics";

  if (hasAny(text, ["化学反应", "分子", "有机", "无机", "化学键", "chemical reaction", "molecule", "organic chemistry", "chemical bond"]))
    return "chemistry";

  if (hasAny(text, ["细胞", "基因", "蛋白质", "进化", "生态", "酶", "cell", "gene", "protein", "evolution", "ecology", "enzyme"]))
    return "biology";

  if (hasAny(text, ["临床", "诊断", "病理", "药", "症状", "病人", "clinical", "diagnosis", "pathology", "drug", "symptom", "patient"]))
    return "medicine";

  if (
    hasAny(text, ["伦理", "道德", "责任主体", "隐私", "fairness", "公平", "ethics", "moral", "privacy"])
  )
    return "ethics";

  if (
    hasAny(text, ["电路", "信号", "机械", "结构", "控制", "工程", "circuit", "signal", "mechanical", "control system", "engineering"])
  )
    return "engineering";

  if (hasAny(text, ["语言", "语法", "词汇", "听力", "口语", "阅读理解", "grammar", "vocabulary", "listening", "speaking", "reading comprehension"]))
    return "language_learning";

  if (
    hasAny(text, ["社会", "政治", "经济", "历史", "文化", "制度", "society", "politics", "economics", "history", "culture", "institution"])
  )
    return "social_science";

  if (
    hasAny(text, ["哲学", "文学", "艺术", "宗教", "文本", "叙事", "philosophy", "literature", "art", "religion", "narrative"])
  )
    return "humanities";

  return "general";
}

function detectModes(text: string): LearningMode[] {
  const modes = new Set<LearningMode>(["conceptual"]);

  if (
    hasAny(text, [
      "公式", "计算", "cpi", "time", "rate", "概率", "数值", "求解",
      "判别式", "formula", "calculation", "probability", "numerical", "solve", "discriminant",
    ])
  )
    modes.add("calculation");

  if (
    hasAny(text, [
      "数据通路", "流程", "执行过程", "pipeline", "流水线", "步骤",
      "算法流程", "procedure", "execution", "workflow", "algorithm steps",
    ])
  )
    modes.add("procedural");

  if (
    hasAny(text, ["图", "结构", "cache", "地址划分", "数据通路", "框图", "diagram", "structure", "datapath"])
  )
    modes.add("visual");

  if (
    hasAny(text, ["代码", "program", "函数", "debug", "调试", "实现", "code", "debugging", "implementation"])
  )
    modes.add("coding");

  if (hasAny(text, ["案例", "伦理", "场景", "实例分析", "case study", "ethics", "scenario"]))
    modes.add("case_based");

  if (hasAny(text, ["论证", "观点", "证据", "推理", "argument", "claim", "evidence", "reasoning"]))
    modes.add("argumentative");

  if (hasAny(text, ["实验", "数据", "观测", "测量", "experiment", "data", "observation", "measurement"]))
    modes.add("experimental");

  if (hasAny(text, ["记忆", "背诵", "定义", "术语", "recall", "memorization", "definition", "terminology"]))
    modes.add("memorization");

  return Array.from(modes);
}

function hasAny(haystack: string, needles: string[]): boolean {
  return needles.some((n) => {
    const needle = n.toLowerCase().trim();
    if (/^[a-z ]+$/.test(needle)) {
      return new RegExp(`\\b${needle}(?:s|es)?\\b`).test(haystack);
    }
    return haystack.includes(needle);
  });
}
