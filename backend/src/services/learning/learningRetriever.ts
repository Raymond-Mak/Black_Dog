// =====================================================
// PLAN §14 — Learning 检索器
//  当前项目尚无向量库，先做关键词检索 fallback。
//  从 listMaterials(userId) 的 chunks 中按 query 相关性排序取 topK。
// =====================================================
import { listMaterials } from "../../db/repository";
import type {
  EvidenceSource,
  LearningStepType,
  LearnerProfile,
  MapBranch,
  MaterialChunk,
} from "../../types";

export interface RetrievedChunk {
  chunkId: string;
  materialId: string;
  title: string;
  section?: string;
  text: string;
  score: number;
}

export interface RetrieveParams {
  userId: string;
  branch: MapBranch;
  stepType: LearningStepType;
  learnerProfile?: LearnerProfile | null;
  topK?: number;
  /** 考试模式：本 branch 的完整考点大纲 */
  examPoints?: string;
  /** 限定只在指定文件夹的材料中检索 */
  folderId?: string | null;
}

export async function retrieveForLearningStep(
  params: RetrieveParams,
): Promise<RetrievedChunk[]> {
  const query = buildLearningQuery(params);
  return searchMaterialChunks(params.userId, query, params.topK ?? 6, params.folderId);
}

// PLAN §14 query 构造
export function buildLearningQuery(
  params: Omit<RetrieveParams, "userId" | "topK">,
): string {
  const { branch, stepType, learnerProfile, examPoints } = params;
  const weakConcepts =
    learnerProfile?.branchStats.find((b) => b.branchId === branch.id)
      ?.recentWeakConcepts ?? [];
  return [
    branch.modelName,
    branch.coreQuestion,
    branch.modelSummary,
    ...branch.coreConcepts,
    ...branch.prerequisites,
    ...weakConcepts,
    stepTypeLabel(stepType),
    examPoints ?? "",
  ]
    .filter(Boolean)
    .join(" ");
}

function stepTypeLabel(t: LearningStepType): string {
  const map: Partial<Record<LearningStepType, string>> = {
    overview: "概览",
    concept_chain: "概念链 前置知识",
    core_mechanism: "核心机制 原理",
    worked_example: "例题 示例",
    misconceptions: "常见误区 错误",
    micro_check: "检测 练习",
    quiz_ready: "总结",
    formula_derivation: "公式推导",
    calculation_drill: "计算练习",
    visual_diagram: "图示 结构",
    step_by_step_trace: "流程 步骤",
    code_walkthrough: "代码 实现",
    debugging_task: "调试",
    case_analysis: "案例分析",
    comparison: "对比",
    claim_evidence_reasoning: "论证 证据",
    experiment_design: "实验设计",
    data_interpretation: "数据解读",
    memory_anchor: "记忆",
    retrieval_practice: "回忆",
  };
  return map[t] ?? "";
}

/**
 * 关键词检索：把 query 切成 token，统计每个 chunk 命中的 token 频次。
 * chunk 来源于用户的所有 materials。
 */
export function searchMaterialChunks(
  userId: string,
  query: string,
  topK: number,
  folderId?: string | null,
): RetrievedChunk[] {
  const materials = listMaterials(userId, folderId ?? undefined);
  if (materials.length === 0) return [];

  const tokens = tokenize(query);
  const scored: RetrievedChunk[] = [];

  for (const mat of materials) {
    for (const chunk of mat.chunks ?? []) {
      const score = scoreChunk(chunk, tokens);
      if (score <= 0) continue;
      scored.push({
        chunkId: chunk.id,
        materialId: mat.id,
        title: mat.title,
        section: chunk.sectionTitle,
        text: chunk.text,
        score,
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

function tokenize(query: string): string[] {
  // 简易分词：英文按非字母数字切，中文按 2-gram
  const cleaned = query.toLowerCase();
  const tokens = new Set<string>();
  // 英文 token
  const en = cleaned.match(/[a-z][a-z0-9_]{1,}/g) ?? [];
  for (const t of en) tokens.add(t);
  // 中文 bigram
  const cjk = cleaned.match(/[\u4e00-\u9fa5]{2,}/g) ?? [];
  for (const seg of cjk) {
    for (let i = 0; i < seg.length - 1; i++) {
      tokens.add(seg.slice(i, i + 2));
    }
    // 也把整段作为一个 token
    tokens.add(seg);
  }
  return Array.from(tokens);
}

function scoreChunk(chunk: MaterialChunk, tokens: string[]): number {
  if (tokens.length === 0) return 0;
  const text = chunk.text.toLowerCase();
  let score = 0;
  for (const tk of tokens) {
    if (text.includes(tk)) score += 1;
  }
  return score;
}

export function toEvidenceSources(chunks: RetrievedChunk[]): EvidenceSource[] {
  return chunks.slice(0, 4).map((c) => ({
    materialId: c.materialId,
    title: c.title,
    section: c.section,
    quote: c.text.slice(0, 120),
  }));
}
