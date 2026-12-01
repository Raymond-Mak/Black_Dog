// =====================================================
// PLAN §29 — mockLearning 兜底
//  - LLM 不可用 / 失败时使用
//  - 必须为所有 LearningStepType 产出合法 LearningStep
//  - 内容基于 branch 字段规则拼接，不调外部服务
// =====================================================
import type {
  ConceptChainPayload,
  EvidenceSource,
  ExtensionStepPayload,
  LearningMode,
  LearningStep,
  LearningStepType,
  MapBranch,
  MicroCheckPayload,
  MicroCheckQuestion,
  MisconceptionPayload,
  ModelDiagramPayload,
  OverviewPayload,
  QuizRelevance,
  SubjectArea,
  WorkedExamplePayload,
  MaterialChunk,
} from "../../types";

export interface RetrievedChunkLike {
  chunkId: string;
  materialId: string;
  title: string;
  section?: string;
  text: string;
}

function genId(stepType: LearningStepType, i: number): string {
  return `step_${stepType}_${i}_${Math.random().toString(36).slice(2, 6)}`;
}

const STEP_TITLES: Record<LearningStepType, string> = {
  overview: "模型概览",
  model_diagram: "模型图解",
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

export function buildMockLearningStep(params: {
  branch: MapBranch;
  stepType: LearningStepType;
  subjectArea: SubjectArea;
  learningModes: LearningMode[];
  chunks: RetrievedChunkLike[];
  weakConcepts: string[];
  index: number;
}): LearningStep {
  const { branch, stepType, chunks, weakConcepts, index } = params;
  const id = genId(stepType, index);
  const title = STEP_TITLES[stepType] ?? stepType;
  const evidence = toEvidence(chunks);

  const baseQuizRelevance = quizRelevanceFor(stepType);

  switch (stepType) {
    case "overview":
      return finalize({
        id,
        type: stepType,
        title,
        objective: `理解「${branch.modelName}」解决什么问题，以及适合处理哪类题。`,
        content: buildOverviewContent(branch),
        relatedConcepts: branch.coreConcepts.slice(0, 4),
        evidenceSources: evidence,
        quizRelevance: baseQuizRelevance,
        payload: {
          coreQuestion: branch.coreQuestion,
          modelSummary: branch.modelSummary,
          useCases: branch.coreConcepts.slice(0, 3),
          failureModes: branch.commonMisconceptions.slice(0, 3),
        } satisfies OverviewPayload,
      });

    case "concept_chain":
      return finalize({
        id,
        type: stepType,
        title,
        objective: `把「${branch.modelName}」拆成前置知识与核心概念链。`,
        content: buildConceptChainContent(branch),
        relatedConcepts: branch.coreConcepts,
        evidenceSources: evidence,
        quizRelevance: baseQuizRelevance,
        payload: {
          prerequisites: branch.prerequisites,
          coreConcepts: branch.coreConcepts.map((name, i) => ({
            name,
            explanation: `${name} 是「${branch.modelName}」的第 ${i + 1} 个核心概念。`,
            dependsOn: i > 0 ? [branch.coreConcepts[i - 1]] : [],
          })),
        } satisfies ConceptChainPayload,
      });

    case "core_mechanism":
      return finalize({
        id,
        type: stepType,
        title,
        objective: `讲清楚「${branch.modelName}」为什么成立、内部机制是什么。`,
        content: buildCoreMechanismContent(branch, weakConcepts),
        relatedConcepts: branch.coreConcepts,
        evidenceSources: evidence,
        quizRelevance: baseQuizRelevance,
        payload: {
          items: [
            {
              mechanism: `${branch.modelName} 的核心机制：${branch.modelSummary}`,
              useCases: branch.coreConcepts.slice(0, 3),
              limits: branch.commonMisconceptions.slice(0, 2),
            },
          ],
        } satisfies ExtensionStepPayload,
      });

    case "worked_example":
      return finalize({
        id,
        type: stepType,
        title,
        objective: `用一个最小例子说明「${branch.modelName}」怎么用。`,
        content: buildWorkedExampleContent(branch),
        relatedConcepts: branch.coreConcepts.slice(0, 3),
        evidenceSources: evidence,
        quizRelevance: baseQuizRelevance,
        payload: {
          exampleStem: `围绕「${branch.coreConcepts[0] ?? branch.modelName}」的一道典型问题。`,
          solutionSteps: [
            `识别问题类型：${branch.coreQuestion}`,
            `套用「${branch.modelName}」的核心步骤。`,
            `得出结论并对照核心概念。`,
          ],
          keyTakeaway: `这道题体现了「${branch.modelName}」的适用场景。`,
        } satisfies WorkedExamplePayload,
      });

    case "misconceptions":
      return finalize({
        id,
        type: stepType,
        title,
        objective: `把「${branch.modelName}」的常见误区做成纠错卡片。`,
        content: buildMisconceptionsContent(branch, weakConcepts),
        relatedConcepts: branch.coreConcepts.slice(0, 3),
        evidenceSources: evidence,
        quizRelevance: baseQuizRelevance,
        payload: {
          cards: buildMisconceptionCards(branch, weakConcepts),
        } satisfies MisconceptionPayload,
      });

    case "micro_check": {
      const questions = buildMockMicroCheck(branch);
      return finalize({
        id,
        type: stepType,
        title,
        objective: `正式 Quiz 前的 2–3 道轻量检测题。`,
        content: `请完成以下 ${questions.length} 道检测题，检测你对「${branch.modelName}」核心概念的掌握程度。`,
        relatedConcepts: branch.coreConcepts.slice(0, 3),
        evidenceSources: evidence,
        quizRelevance: baseQuizRelevance,
        payload: { questions } satisfies MicroCheckPayload,
      });
    }

    case "visual_diagram":
    case "model_diagram": {
      // LLM 失败时的最简兜底：把 coreConcepts 排成卡片网格，标注模型核心
      const cards = branch.coreConcepts
        .map(
          (c, i) =>
            `<div class="node node-${i + 1}"><div class="node-label">${escapeHtml(c)}</div></div>`,
        )
        .join("\n");
      const html = `<div class="diagram"><div class="core">${escapeHtml(branch.modelName)}</div><div class="nodes">${cards}</div></div>`;
      const css = `.diagram{font-family:system-ui,sans-serif;padding:16px}.core{display:inline-block;padding:10px 18px;border-radius:999px;background:#1f2937;color:#fff;font-weight:600;margin-bottom:16px}.nodes{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px}.node{padding:12px;border:2px solid #1f2937;border-radius:8px;background:#f9fafb}.node-label{font-size:13px;line-height:1.4}`;
      return finalize({
        id,
        type: stepType,
        title,
        objective: `一眼看穿「${branch.modelName}」的结构与核心知识点连接。`,
        content: `（LLM 未生成图示，以下为兜底结构图。核心问题：${branch.coreQuestion}）`,
        relatedConcepts: branch.coreConcepts,
        evidenceSources: evidence,
        quizRelevance: baseQuizRelevance,
        payload: {
          html,
          css,
          legend: "中心节点为模型本身，外围节点为核心知识点。",
        } satisfies ModelDiagramPayload,
      });
    }

    case "quiz_ready":
      return finalize({
        id,
        type: stepType,
        title,
        objective: `总结学习结果，准备进入 Quiz。`,
        content: buildQuizReadyContent(branch, weakConcepts),
        relatedConcepts: branch.coreConcepts,
        evidenceSources: evidence,
        quizRelevance: baseQuizRelevance,
        payload: {
          items: [
            {
              summary: `已完成「${branch.modelName}」的 7 步学习。`,
              weakConcepts,
            },
          ],
        } satisfies ExtensionStepPayload,
      });

    default:
      // 扩展步骤的通用渲染
      return finalize({
        id,
        type: stepType,
        title,
        objective: `针对「${branch.modelName}」的${title}训练。`,
        content: buildExtensionContent(branch, stepType),
        relatedConcepts: branch.coreConcepts.slice(0, 3),
        evidenceSources: evidence,
        quizRelevance: baseQuizRelevance,
        payload: {
          items: buildExtensionItems(branch, stepType),
        } satisfies ExtensionStepPayload,
      });
  }
}

// ---- helpers ----

function finalize(p: {
  id: string;
  type: LearningStepType;
  title: string;
  objective: string;
  content: string;
  relatedConcepts: string[];
  evidenceSources: EvidenceSource[];
  quizRelevance: QuizRelevance;
  payload: unknown;
}): LearningStep {
  return {
    id: p.id,
    type: p.type,
    title: p.title,
    objective: p.objective,
    content: p.content,
    relatedConcepts: p.relatedConcepts,
    evidenceSources: p.evidenceSources,
    quizRelevance: p.quizRelevance,
    payload: p.payload as LearningStep["payload"],
  };
}

function quizRelevanceFor(t: LearningStepType): QuizRelevance {
  if (
    t === "formula_derivation" ||
    t === "calculation_drill"
  ) {
    return {
      canGenerateChoice: false,
      canGenerateBlank: true,
      canGenerateCalculation: true,
      relatedQuestionTemplates: ["计算题"],
    };
  }
  if (t === "code_walkthrough" || t === "debugging_task") {
    return {
      canGenerateChoice: true,
      canGenerateBlank: true,
      canGenerateCalculation: false,
      relatedQuestionTemplates: ["代码阅读", "调试"],
    };
  }
  return {
    canGenerateChoice: true,
    canGenerateBlank: true,
    canGenerateCalculation: false,
    relatedQuestionTemplates: ["选择题", "填空题"],
  };
}

function toEvidence(chunks: RetrievedChunkLike[]): EvidenceSource[] {
  return chunks.slice(0, 3).map((c) => ({
    materialId: c.materialId,
    title: c.title,
    section: c.section,
    quote: c.text.slice(0, 120),
  }));
}

function buildOverviewContent(branch: MapBranch): string {
  return [
    `## ${branch.modelName}`,
    ``,
    `**核心问题**：${branch.coreQuestion}`,
    ``,
    `**一句话解释**：${branch.modelSummary}`,
    ``,
    `**适用场景**：${branch.coreConcepts.slice(0, 3).join("、")}`,
    ``,
    `**不掌握的后果**：${branch.commonMisconceptions[0] ?? "容易在相关题目上失分"}`,
  ].join("\n");
}

function buildConceptChainContent(branch: MapBranch): string {
  const concepts = branch.coreConcepts
    .map((c, i) => `${i + 1}. **${c}**`)
    .join("\n");
  return [
    `## 前置知识`,
    branch.prerequisites.length
      ? branch.prerequisites.map((p) => `- ${p}`).join("\n")
      : "- （本模型暂无强前置知识）",
    ``,
    `## 核心概念链`,
    concepts,
  ].join("\n");
}

function buildCoreMechanismContent(
  branch: MapBranch,
  weak: string[],
): string {
  return [
    `## 学习目标`,
    `理解「${branch.modelName}」的内部机制与适用范围。`,
    ``,
    `## 核心机制`,
    branch.modelSummary,
    ``,
    `## 适用 / 不适用`,
    `- 适用：${branch.coreConcepts.slice(0, 2).join("、")}`,
    `- 不适用 / 易错：${branch.commonMisconceptions[0] ?? "概念混淆"}`,
    ...(weak.length ? [``, `## 你的薄弱点`, weak.map((w) => `- ${w}`).join("\n")] : []),
  ].join("\n");
}

function buildWorkedExampleContent(branch: MapBranch): string {
  return [
    `## 例题`,
    `围绕「${branch.coreConcepts[0] ?? branch.modelName}」的典型问题。`,
    ``,
    `## 解题过程`,
    `1. 识别问题：${branch.coreQuestion}`,
    `2. 套用「${branch.modelName}」`,
    `3. 对照核心概念得出答案`,
  ].join("\n");
}

function buildMisconceptionsContent(
  branch: MapBranch,
  weak: string[],
): string {
  const cards = buildMisconceptionCards(branch, weak);
  return [
    `## 常见误区纠错卡`,
    ...cards.map(
      (c, i) =>
        `### 卡片 ${i + 1}\n- ❌ ${c.wrongStatement}\n- 为什么错：${c.whyWrong}\n- ✅ ${c.correctUnderstanding}`,
    ),
  ].join("\n\n");
}

function buildMisconceptionCards(
  branch: MapBranch,
  weak: string[],
): MisconceptionPayload["cards"] {
  const raw =
    branch.commonMisconceptions.length > 0
      ? branch.commonMisconceptions
      : ["对核心概念理解不到位"];
  const combined = Array.from(new Set([...raw, ...weak])).slice(0, 3);
  return combined.map((m) => ({
    wrongStatement: `误以为：${m}`,
    whyWrong: `这种理解偏离了「${branch.modelName}」的核心机制。`,
    correctUnderstanding: `正确理解应回到：${branch.modelSummary}`,
    howToDetectInQuestions: `题目中出现「${branch.coreConcepts[0] ?? branch.modelName}」相关描述时要特别警惕。`,
  }));
}

function buildQuizReadyContent(
  branch: MapBranch,
  weak: string[],
): string {
  return [
    `## 学习总结`,
    `你已经完成「${branch.modelName}」的学习流程。`,
    ``,
    `## 建议重点训练`,
    weak.length
      ? weak.map((w) => `- ${w}`).join("\n")
      : branch.coreConcepts.slice(0, 3).map((w) => `- ${w}`).join("\n"),
    ``,
    `点击下方进入 Quiz Setup，系统会自动带上推荐配置。`,
  ].join("\n");
}

function buildExtensionContent(
  branch: MapBranch,
  stepType: LearningStepType,
): string {
  return [
    `## ${STEP_TITLES[stepType]}`,
    `针对「${branch.modelName}」的${STEP_TITLES[stepType]}训练。`,
    ``,
    `围绕核心概念：${branch.coreConcepts.slice(0, 3).join("、")}。`,
  ].join("\n");
}

function buildExtensionItems(
  branch: MapBranch,
  stepType: LearningStepType,
): unknown[] {
  if (stepType === "comparison") {
    const [a, b] = branch.coreConcepts.slice(0, 2);
    return [{ a: a ?? "概念A", b: b ?? "概念B", dimensions: ["定义", "适用场景"] }];
  }
  if (stepType === "case_analysis") {
    return [{ caseTitle: `「${branch.modelName}」典型案例`, analysisSteps: ["识别", "套用", "验证"] }];
  }
  if (stepType === "claim_evidence_reasoning") {
    return [{ claim: branch.coreQuestion, evidence: branch.coreConcepts.slice(0, 2), reasoning: branch.modelSummary }];
  }
  return [{ title: STEP_TITLES[stepType], points: branch.coreConcepts.slice(0, 3) }];
}

function buildMockMicroCheck(branch: MapBranch): MicroCheckQuestion[] {
  const concepts = branch.coreConcepts.slice(0, 2);
  const qs: MicroCheckQuestion[] = [];

  // 1 道选择题
  qs.push({
    id: `mc_choice_${Math.random().toString(36).slice(2, 6)}`,
    type: "choice",
    stem: `关于「${branch.modelName}」，下列说法正确的是？`,
    options: [
      { id: "A", text: branch.modelSummary.slice(0, 40) },
      { id: "B", text: branch.commonMisconceptions[0] ?? "错误选项" },
      { id: "C", text: "以上都不对" },
      { id: "D", text: "无法判断" },
    ],
    correctAnswer: "A",
    explanation: `「${branch.modelName}」：${branch.modelSummary}`,
    targetConcepts: [branch.coreConcepts[0] ?? branch.modelName],
    totalPoints: 10,
  });

  // 1 道填空题（或计算题，如果 branch.questionTypes 含 calculation）
  if (branch.questionTypes.includes("calculation")) {
    qs.push({
      id: `mc_calc_${Math.random().toString(36).slice(2, 6)}`,
      type: "calculation",
      stem: `围绕「${concepts[0] ?? branch.modelName}」的简单计算题，请给出数值答案。`,
      correctAnswer: 0,
      tolerance: 0.01,
      explanation: `请按「${branch.modelName}」的核心公式计算。`,
      targetConcepts: [concepts[0] ?? branch.modelName],
      totalPoints: 10,
    });
  } else {
    qs.push({
      id: `mc_blank_${Math.random().toString(36).slice(2, 6)}`,
      type: "blank",
      stem: `「${branch.modelName}」要解决的核心问题是 ______。`,
      correctAnswer: branch.coreQuestion,
      acceptableVariants: [branch.coreQuestion.slice(0, 10)],
      explanation: `核心问题：${branch.coreQuestion}`,
      targetConcepts: [concepts[0] ?? branch.modelName],
      totalPoints: 10,
    });
  }

  return qs;
}

// 给 microCheckScorer 用：从 chunks 中提取前 N 个供 mock 引用
export function materialChunksFromRetrieved(
  retrieved: RetrievedChunkLike[],
): MaterialChunk[] {
  return retrieved.slice(0, 4).map((r) => ({
    id: r.chunkId,
    materialId: r.materialId,
    text: r.text,
    sourceTitle: r.title,
    sectionTitle: r.section,
  }));
}

/** HTML 转义：model_diagram mock 用 coreConcepts 等不可信字符串拼 HTML 时防注入 */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
