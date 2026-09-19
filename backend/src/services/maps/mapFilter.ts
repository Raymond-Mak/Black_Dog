// =====================================================
// Plan B Stage 2 — Thinking Model 批判过滤
//  - 接收 Stage 1 产出的候选 MapBranch 池（可能来自单次抽取或跨批合并）
//  - 调用 LLM 用最严苛标准审视每个候选：代表性 / 必要性 / 重叠度
//  - 砍掉凑数与冗余，合并 90% 重叠的变体
//  - exam 模式下注入原始 outline，让 LLM 真正按大纲对齐度筛选
//  - 失败/不可用 → 返回输入候选（不阻塞流程，至少保留 Stage 1 结果）
// =====================================================
import type { MapBranch, MapMode, ThinkingMap } from "../../types";
import { llmForMaps as llmClient } from "../llm";
import {
  EXAM_FILTER_ADDENDUM,
  MAP_FILTER_SYSTEM_PROMPT,
  buildMapFilterUserPrompt,
} from "../llm/prompts";
import { attachMaterialIds, parseMapResponse } from "./mapExtractor";

export interface FilterOptions {
  /** Stage 2 开始/失败的回调（用于进度展示）*/
  onProgress?: () => void;
  /** 生成模式（thinking / exam），影响 Stage 2 评判维度 */
  mode?: MapMode;
  /** exam 模式下的原始考点大纲（Markdown），注入 prompt 让 LLM 真正按大纲对齐度筛选 */
  outline?: string;
}

/**
 * 对 Stage 1 产出的候选池做批判过滤。
 * 返回新的 ThinkingMap（branches 已筛选+去重+合并）。
 */
export async function filterAndMergeCandidates(
  candidates: MapBranch[],
  context: { title: string; description: string },
  materials: { id: string; title: string }[],
  opts: FilterOptions = {},
): Promise<ThinkingMap> {
  const mode = opts.mode ?? "thinking";

  // 兜底：候选太少（≤2），无过滤意义，直接返回 Stage 1 结果
  if (candidates.length <= 2) {
    return buildMap(candidates, context, materials, mode);
  }

  opts.onProgress?.();

  try {
    const systemPrompt =
      mode === "exam"
        ? MAP_FILTER_SYSTEM_PROMPT + EXAM_FILTER_ADDENDUM
        : MAP_FILTER_SYSTEM_PROMPT;
    const raw = await llmClient.completeJson(
      systemPrompt,
      buildMapFilterUserPrompt({
        title: context.title,
        description: context.description,
        candidates,
        outline: opts.outline,
      }),
    );
    const parsed = parseMapResponse(raw, mode);
    if (!parsed || parsed.branches.length === 0) {
      // LLM 返回非法或空 → 退回候选池
      return buildMap(candidates, context, materials, mode);
    }
    // 重新挂 materialId（parseMapResponse 出来的 evidenceSources 没带 materialId）
    return attachMaterialIds(parsed, materials);
  } catch {
    // LLM 调用失败 → 退回候选池
    return buildMap(candidates, context, materials, mode);
  }
}

function buildMap(
  branches: MapBranch[],
  context: { title: string; description: string },
  materials: { id: string; title: string }[],
  mode: MapMode = "thinking",
): ThinkingMap {
  const now = new Date().toISOString();
  const map: ThinkingMap = {
    id: `map_llm_${Date.now()}`,
    title: context.title,
    description: context.description,
    branches,
    createdAt: now,
    updatedAt: now,
  };
  return attachMaterialIds(map, materials);
}
