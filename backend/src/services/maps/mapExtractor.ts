// =====================================================
// Phase 4: Thinking Map LLM extraction (plan §6.1)
//  - 调用 GLM 从 Materials 抽取 8-12 个思维模型
//  - 对返回 JSON 做基本校验（branches 数量、字段非空）
//  - 失败/不可用 → 抛错，由 route 层降级到 mock map
//  - 6.6 exam 模式：围绕 ExamFocus 构建考前复习地图
// =====================================================
import type {
  DifficultyLevel,
  ExamFocus,
  MapBranch,
  MapMode,
  QuestionType,
  ThinkingMap,
} from "../../types";
import { llmForMaps as llmClient } from "../llm";
import {
  buildExamMapUserPrompt,
  buildMapUserPrompt,
  EXAM_MAP_SYSTEM_PROMPT,
  MAP_SYSTEM_PROMPT,
} from "../llm/prompts";

const VALID_QTYPES: QuestionType[] = [
  "choice",
  "short_answer",
  "analysis",
  "calculation",
];
const VALID_DIFFS: DifficultyLevel[] = ["easy", "medium", "hard"];

export interface ExtractOptions {
  mode?: MapMode;
  examFocus?: ExamFocus;
}

export async function extractThinkingMap(
  materials: { id: string; title: string; rawText: string }[],
  targetBranchCount = 10,
  options: ExtractOptions = {},
): Promise<ThinkingMap> {
  if (materials.length === 0) {
    throw new Error("Materials 为空，无法生成可靠 Thinking Map");
  }

  const mode = options.mode ?? "thinking";
  let raw: unknown;
  if (mode === "exam") {
    if (!options.examFocus || !options.examFocus.outline.trim()) {
      throw new Error("exam 模式必须提供非空的考点大纲 (outline)");
    }
    raw = await llmClient.completeJson(
      EXAM_MAP_SYSTEM_PROMPT,
      buildExamMapUserPrompt({ materials, examFocus: options.examFocus }),
    );
  } else {
    raw = await llmClient.completeJson(
      MAP_SYSTEM_PROMPT,
      buildMapUserPrompt(materials, targetBranchCount),
    );
  }
  const parsed = parseMapResponse(raw, mode);
  if (!parsed) {
    throw new Error(
      `LLM 返回的 Thinking Map 结构非法（${describeMapResponseShape(raw)}）`,
    );
  }
  const attached = attachMaterialIds(parsed, materials);
  if (mode === "exam") {
    attached.mode = "exam";
    attached.examFocus = options.examFocus;
  }
  return attached;
}

// ---- parse + validate ----
export function parseMapResponse(
  raw: unknown,
  mode: MapMode = "thinking",
): ThinkingMap | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const title = typeof o.title === "string" ? o.title : "课程 Thinking Map";
  const description =
    typeof o.description === "string"
      ? o.description
      : mode === "exam"
        ? "由 LLM 围绕用户考点构建的期末复习地图"
        : "由 LLM 从课程资料中抽取的核心思维模型";
  const branchesRaw = Array.isArray(o.branches) ? o.branches : [];
  const branches: MapBranch[] = branchesRaw
    .map((b) => parseBranch(b, mode))
    .filter((b): b is MapBranch => b !== null);

  // 小体量或单主题资料可能天然只有 1–2 个合格模型；这里不应为了数量拒绝有效结果。
  // Stage 2 会在候选 >2 时继续做批判过滤与去重。
  const minBranches = 1;
  if (branches.length < minBranches) {
    // plan §13.3: 资料 / 模型太少，不硬生成
    return null;
  }

  const now = new Date().toISOString();
  return {
    id: `map_llm_${Date.now()}`,
    title,
    description,
    branches,
    createdAt: now,
    updatedAt: now,
  };
}

/** 仅输出键名和数量，用于诊断模型结构偏差；不记录课程正文或生成内容。 */
function describeMapResponseShape(raw: unknown): string {
  if (!raw || typeof raw !== "object") return `root=${typeof raw}`;
  const root = raw as Record<string, unknown>;
  const topKeys = Object.keys(root).slice(0, 12).join(",") || "none";
  const branches = Array.isArray(root.branches) ? root.branches : [];
  const first = branches[0];
  const branchKeys =
    first && typeof first === "object"
      ? Object.keys(first as Record<string, unknown>).slice(0, 16).join(",")
      : "none";
  return `topKeys=[${topKeys}], branches=${branches.length}, firstBranchKeys=[${branchKeys}]`;
}

function parseBranch(raw: unknown, mode: MapMode = "thinking"): MapBranch | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const modelName = str(o.modelName);
  // 兼容新旧字段名：coreProblem（新，思维模型模式）→ coreQuestion（旧，考试模式）
  const coreQuestion = str(o.coreProblem) || str(o.coreQuestion);
  const modelSummary = str(o.modelSummary);
  if (!modelName || !coreQuestion) return null;

  const prerequisites = strArray(o.prerequisites);

  // 核心概念：优先从新格式 knowledgeAnchors 或 keyVariables 提取
  const knowledgeAnchors = parseKeyValueArray(o.knowledgeAnchors, "concept", "whyNeeded");
  const keyVars = parseKeyValueArray(o.keyVariables, "name", "role");
  const coreConcepts =
    knowledgeAnchors.length > 0
      ? knowledgeAnchors.map((kv) => kv.concept)
      : keyVars.length > 0
        ? keyVars.map((kv) => kv.name)
        : strArray(o.coreConcepts);
  if (coreConcepts.length < 1) return null;

  // 常见误区：兼容新旧格式
  const rawMisconceptions = parseCommonMisconceptions(o.commonMisconceptions);
  const commonMisconceptions =
    rawMisconceptions.length > 0
      ? rawMisconceptions.map((mc) => mc.misconception)
      : strArray(o.commonMisconceptions);

  const questionTypes = (strArray(o.questionTypes) as string[])
    .filter((t): t is QuestionType => VALID_QTYPES.includes(t as QuestionType));

  // difficultyLadder：兼容 string[]（旧）和 {level,canDo}[]（新）
  const difficultyLadder = parseDifficultyLadder(o.difficultyLadder);

  // exam 模式专属字段
  let examPoints: string | undefined;
  if (mode === "exam") {
    if (typeof o.examPoints === "string") {
      examPoints = o.examPoints.trim() || undefined;
    } else if (Array.isArray(o.examPoints)) {
      const joined = o.examPoints
        .map((v) => (typeof v === "string" ? v.trim() : ""))
        .filter(Boolean)
        .join("\n");
      examPoints = joined || undefined;
    }
  }

  // 思维模型模式新字段
  const painPoints = parseKeyValueArray(o.painPoints, "painPoint", "whyItAppears");
  const relationStructure = strArray(o.relationStructure);
  const mechanismChain = strArray(o.mechanismChain);
  const solvingProcedure = strArray(o.solvingProcedure);
  const transferBoundary = strArray(o.transferBoundary);
  const coreProblem = mode === "thinking" ? coreQuestion : str(o.coreProblem);
  const problemClass = str(o.problemClass);

  return {
    id: `branch_${slugify(modelName)}_${Math.random().toString(36).slice(2, 7)}`,
    modelName,
    coreQuestion,
    modelSummary: modelSummary || coreQuestion,
    prerequisites,
    coreConcepts,
    commonMisconceptions:
      commonMisconceptions.length > 0
        ? commonMisconceptions
        : ["对核心概念理解不到位"],
    questionTypes:
      questionTypes.length > 0 ? questionTypes : [...VALID_QTYPES],
    difficultyLadder:
      difficultyLadder.length > 0 ? difficultyLadder : [...VALID_DIFFS],
    evidenceSources: parseEvidence(o.evidenceSources),
    ...(examPoints ? { examPoints } : {}),
    ...(coreProblem ? { coreProblem } : {}),
    ...(problemClass ? { problemClass } : {}),
    ...(keyVars.length > 0 ? { keyVariables: keyVars } : {}),
    ...(relationStructure.length > 0 ? { relationStructure } : {}),
    ...(mechanismChain.length > 0 ? { mechanismChain } : {}),
    ...(painPoints.length > 0 ? { painPoints } : {}),
    ...(knowledgeAnchors.length > 0 ? { knowledgeAnchors } : {}),
    ...(solvingProcedure.length > 0 ? { solvingProcedure } : {}),
    ...(transferBoundary.length > 0 ? { transferBoundary } : {}),
  };
}

/** 解析 { keyField, valueField } 数组，如 keyVariables / knowledgeAnchors / painPoints */
function parseKeyValueArray<K extends string, V extends string>(
  raw: unknown,
  keyField: K,
  valueField: V,
): Array<Record<K | V, string>> {
  if (!Array.isArray(raw)) return [];
  const result: Array<Record<K | V, string>> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const i = item as Record<string, unknown>;
    const key = str(i[keyField]);
    if (!key) continue;
    const val = str(i[valueField]);
    result.push({ [keyField]: key, [valueField]: val } as Record<K | V, string>);
  }
  return result;
}

/** 解析 commonMisconceptions：支持 string[]（旧）和 {misconception,correction}[]（新） */
function parseCommonMisconceptions(
  raw: unknown,
): { misconception: string; correction: string }[] {
  if (!Array.isArray(raw)) return [];
  const result: { misconception: string; correction: string }[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      result.push({ misconception: item, correction: "" });
    } else if (item && typeof item === "object") {
      const i = item as Record<string, unknown>;
      const misconception = str(i.misconception);
      if (misconception) {
        result.push({ misconception, correction: str(i.correction) });
      }
    }
  }
  return result;
}

/** 解析 difficultyLadder：兼容 string[]（旧）和 {level,canDo}[]（新） */
function parseDifficultyLadder(raw: unknown): DifficultyLevel[] {
  const levels: DifficultyLevel[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" && VALID_DIFFS.includes(item as DifficultyLevel)) {
        levels.push(item as DifficultyLevel);
      } else if (item && typeof item === "object") {
        const lvl = (item as Record<string, unknown>).level;
        if (typeof lvl === "string" && VALID_DIFFS.includes(lvl as DifficultyLevel)) {
          levels.push(lvl as DifficultyLevel);
        }
      }
    }
  }
  return levels.length > 0 ? levels : [...VALID_DIFFS];
}

function parseEvidence(raw: unknown): MapBranch["evidenceSources"] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .map((x) => ({
      title: str(x.title) || "未命名",
      section: str(x.section) || undefined,
      quote: str(x.quote) || undefined,
    }));
}

export function attachMaterialIds(
  map: ThinkingMap,
  materials: { id: string; title: string }[],
): ThinkingMap {
  const byTitle = new Map(materials.map((m) => [m.title, m.id]));
  map.branches = map.branches.map((b) => ({
    ...b,
    evidenceSources: b.evidenceSources.map((e) => ({
      ...e,
      materialId: byTitle.get(e.title),
    })),
  }));
  return map;
}

// ---- helpers ----
function str(x: unknown): string {
  return typeof x === "string" ? x.trim() : "";
}
function strArray(x: unknown): string[] {
  if (!Array.isArray(x)) return [];
  return x.map((v) => (typeof v === "string" ? v.trim() : "")).filter(Boolean);
}
function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "_")
    .slice(0, 24);
}
