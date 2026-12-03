import { getLanguage } from "../../i18n/language";
// =====================================================
// PLAN §15 — Learning Step 生成器
//  1. GLM JSON 输出
//  2. validateLearningStep
//  3. 失败 → buildMockLearningStep（PLAN §29）
// =====================================================
import type {
  LearningMode,
  LearningStep,
  LearningStepType,
  MapBranch,
  SubjectArea,
} from "../../types";
import { isLlmAvailable, llmForLearning as llmClient } from "../llm";
import {
  LEARNING_STEP_SYSTEM_PROMPT,
  buildLearningStepUserPrompt,
  type PreviousStepSummary,
} from "./learningPrompts";
import { validateLearningStep } from "./learningValidator";
import { buildMockLearningStep, type RetrievedChunkLike } from "./mockLearning";
import { toEvidenceSources, type RetrievedChunk } from "./learningRetriever";

export interface GenerateStepParams {
  branch: MapBranch;
  stepType: LearningStepType;
  subjectArea: SubjectArea;
  learningModes: LearningMode[];
  chunks: RetrievedChunk[];
  weakConcepts: string[];
  index: number;
  /** 考试模式：本 branch 的完整考点大纲（Markdown） */
  examPoints?: string;
  /** 前面已生成的步骤，用于保持内容连续性 */
  previousSteps?: LearningStep[];
  /** 格式校验失败后的重试反馈，非空时触发修复模式 */
  formatErrorFeedback?: string;
}

export async function generateLearningStep(
  params: GenerateStepParams,
): Promise<LearningStep> {
  if (isLlmAvailable()) {
    const llmStep = await tryLlmStep(params);
    if (llmStep && validateLearningStep(llmStep, { examPoints: params.examPoints }))
      return llmStep;
    // PLAN §17：LLM 失败重试一次
    if (llmStep === null) {
      const retry = await tryLlmStep(params);
      if (retry && validateLearningStep(retry, { examPoints: params.examPoints }))
        return retry;
    }
  }
  if (getLanguage() === "en") throw new Error("Could not generate a valid lesson. Check your model configuration and try again.");
  // fallback mock（PLAN §29）
  return buildMockLearningStep({
    branch: params.branch,
    stepType: params.stepType,
    subjectArea: params.subjectArea,
    learningModes: params.learningModes,
    chunks: toChunkLike(params.chunks),
    weakConcepts: params.weakConcepts,
    index: params.index,
  });
}

async function tryLlmStep(
  params: GenerateStepParams,
): Promise<LearningStep | null> {
  try {
    const userPrompt = buildLearningStepUserPrompt({
      branch: params.branch,
      stepType: params.stepType,
      subjectArea: params.subjectArea,
      learningModes: params.learningModes,
      chunks: params.chunks.map((c) => ({
        title: c.title,
        section: c.section,
        text: c.text,
      })),
      weakConcepts: params.weakConcepts,
      examPoints: params.examPoints,
      previousSteps: summarizePreviousSteps(params.previousSteps),
      formatErrorFeedback: params.formatErrorFeedback,
    });
    const raw = await llmClient.completeJson(
      LEARNING_STEP_SYSTEM_PROMPT,
      userPrompt,
    );
    return coerceLlmStep(raw, params);
  } catch {
    return null;
  }
}

function coerceLlmStep(
  raw: unknown,
  params: GenerateStepParams,
): LearningStep | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const type = String(o.type ?? "") as LearningStepType;
  if (type !== params.stepType) {
    // 允许 LLM 输出类型与期望不同时直接拒绝
    return null;
  }
  const title = str(o.title);
  const objective = str(o.objective);
  const content = str(o.content);
  const relatedConcepts = strArray(o.relatedConcepts);
  const quizRelevance = parseQuizRelevance(o.quizRelevance);
  const evidenceSources = mergeEvidence(
    Array.isArray(o.evidenceSources) ? o.evidenceSources : [],
    params.chunks,
  );
  const payload = o.payload ?? {};

  return {
    id: `step_${type}_${params.index}_${Math.random().toString(36).slice(2, 6)}`,
    type,
    title,
    objective,
    content,
    relatedConcepts,
    evidenceSources,
    quizRelevance,
    payload: payload as LearningStep["payload"],
  };
}

function mergeEvidence(
  raw: unknown[],
  chunks: RetrievedChunk[],
): ReturnType<typeof toEvidenceSources> {
  const fromLlm = raw
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .map((x) => ({
      title: str(x.title) || "未命名",
      section: str(x.section) || undefined,
      quote: str(x.quote) || undefined,
    }));
  if (fromLlm.length > 0) return fromLlm;
  return toEvidenceSources(chunks);
}

function parseQuizRelevance(raw: unknown): LearningStep["quizRelevance"] {
  if (!raw || typeof raw !== "object") {
    return {
      canGenerateChoice: true,
      canGenerateBlank: true,
      canGenerateCalculation: false,
      relatedQuestionTemplates: [],
    };
  }
  const o = raw as Record<string, unknown>;
  return {
    canGenerateChoice: Boolean(o.canGenerateChoice ?? true),
    canGenerateBlank: Boolean(o.canGenerateBlank ?? true),
    canGenerateCalculation: Boolean(o.canGenerateCalculation ?? false),
    relatedQuestionTemplates: strArray(o.relatedQuestionTemplates),
  };
}

function toChunkLike(chunks: RetrievedChunk[]): RetrievedChunkLike[] {
  return chunks.map((c) => ({
    chunkId: c.chunkId,
    materialId: c.materialId,
    title: c.title,
    section: c.section,
    text: c.text,
  }));
}

function str(x: unknown): string {
  return typeof x === "string" ? x.trim() : "";
}
function strArray(x: unknown): string[] {
  if (!Array.isArray(x)) return [];
  return x.map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean);
}

function summarizePreviousSteps(
  steps: LearningStep[] | undefined,
): PreviousStepSummary[] {
  if (!steps || steps.length === 0) return [];
  return steps.map((s) => {
    const payloadDigest = pickPayloadDigest(s.type, s.payload);
    return {
      type: s.type,
      title: s.title,
      objective: s.objective,
      contentAbridged: (s.content ?? "").slice(0, 600),
      relatedConcepts: s.relatedConcepts ?? [],
      payloadDigest,
    };
  });
}

/** 只提取 payload 中跟后续步骤对齐最相关的字段，避免把整个 payload 灌进去浪费 token */
function pickPayloadDigest(
  type: string,
  payload: object | undefined,
): Record<string, unknown> | undefined {
  if (!payload) return undefined;
  const payloadRecord = payload as Record<string, unknown>;
  const keys: string[] = (() => {
    switch (type) {
      case "overview":
        return ["coreQuestion", "modelSummary", "useCases", "failureModes"];
      case "concept_chain":
        return ["prerequisites", "coreConcepts"];
      case "core_mechanism":
        return ["useCases", "limits", "mechanism"];
      case "worked_example":
        return ["exampleStem", "solutionSteps", "keyTakeaway"];
      case "misconceptions":
        return ["cards"];
      case "micro_check":
        return ["questions"];
      case "formula_derivation":
      case "calculation_drill":
        return ["items"];
      case "code_walkthrough":
      case "debugging_task":
        return ["codeSnippets"];
      case "case_analysis":
      case "comparison":
        return ["items"];
      default:
        return [];
    }
  })();
  if (keys.length === 0) return undefined;
  const digest: Record<string, unknown> = {};
  for (const k of keys) {
    if (k in payloadRecord) digest[k] = payloadRecord[k];
  }
  return Object.keys(digest).length > 0 ? digest : undefined;
}
