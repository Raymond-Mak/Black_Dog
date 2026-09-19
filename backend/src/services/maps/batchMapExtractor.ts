// =====================================================
// 批量 Map 抽取（处理大量 materials，如 25 个 PPT）
//  Plan B Stage 1：每批自由生成候选（不设配额），合并后交 Stage 2 过滤
//  - 把 materials 分批（默认每批 5 个）
//  - 每批调一次 extractThinkingMap（Stage 1 候选生成，数量不限）
//  - 合并所有 batches 的 branches，重新分配 id，包成候选 ThinkingMap
//  - 跨批去重 / 批判过滤由调用方在 Stage 2 (mapFilter) 完成
//  - 失败自适应：单批失败时把该批二分 + branch 配额减半，递归直到每个子批成功；
//    最深退到单资料仍失败时记录到 failures 并跳过（保证流程不阻塞）
// =====================================================
import type { MapBranch, ThinkingMap } from "../../types";
import { extractThinkingMap, type ExtractOptions } from "./mapExtractor";

export interface BatchExtractOptions extends ExtractOptions {
  /** 每批 materials 数量，默认 5 */
  batchSize?: number;
  /** 保留参数位（Plan B 后 Stage 1 不再用配额），仅为兼容旧调用 */
  targetBranchCount?: number;
  /** 每批完成时的进度回调（i 从 1 开始）*/
  onBatchProgress?: (current: number, total: number, titles: string[]) => void;
}

export async function extractThinkingMapBatched(
  materials: { id: string; title: string; rawText: string }[],
  opts: BatchExtractOptions = {},
): Promise<ThinkingMap> {
  if (materials.length === 0) {
    throw new Error("Materials 为空，无法生成可靠 Thinking Map");
  }

  const batchSize = opts.batchSize ?? 5;
  const extractOpts: ExtractOptions = {
    mode: opts.mode,
    examFocus: opts.examFocus,
  };

  // 小规模数据 → 直接走单次抽取（Stage 1）
  if (materials.length <= batchSize) {
    return extractThinkingMap(materials, opts.targetBranchCount, extractOpts);
  }

  const batches = chunk(materials, batchSize);

  console.log(
    `[batchMapExtractor] ${materials.length} materials → ${batches.length} 批（Stage 1 自由生成）`,
  );

  // 顺序执行（GLM 限流风险，避免并发；用户可观察进度）
  const allBranches: MapBranch[] = [];
  const failures: { batch: string; titles: string[]; error: string }[] = [];
  // branchId 后缀计数器，保证跨批（含递归子批）唯一
  let branchSuffix = 0;

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i];
    const titles = batch.map((m) => m.title);
    console.log(
      `[batchMapExtractor] 批 ${i + 1}/${batches.length} 处理：${titles.join("，").slice(0, 120)}`,
    );
    opts.onBatchProgress?.(i + 1, batches.length, titles);
    const label = `${i + 1}`;
    const branches = await extractBatchRecursive(
      batch,
      label,
      opts.targetBranchCount,
      extractOpts,
      failures,
      0,
    );
    for (const b of branches) {
      allBranches.push({ ...b, id: `${b.id}_b${branchSuffix++}` });
    }
  }

  // 注意：即使所有批都失败（allBranches 为空），也不抛错——
  // Stage 2 (mapFilter) 能优雅处理 0 候选（buildMap 直接返回空 map）。
  // 让 Stage 2 始终执行，比在上游 throw 更可控：用户拿到一个可观察的「失败结果」
  // 而不是一个挂掉的 job。
  if (allBranches.length === 0) {
    console.warn(
      `[batchMapExtractor] 所有 ${batches.length} 批均失败（已递归到单资料），Stage 1 返回 0 候选，继续交 Stage 2 处理。首个错误：${failures[0]?.error ?? "unknown"}`,
    );
  }

  // 合并所有候选 branch → 候选 ThinkingMap（等 Stage 2 过滤）
  const now = new Date().toISOString();
  const failureNote =
    failures.length > 0
      ? `${failures.length} 个叶子批失败（已递归到底）。`
      : "";
  const map: ThinkingMap = {
    id: `map_llm_batch_${Date.now()}`,
    title: `课程 Thinking Map（${materials.length} 份资料合并）`,
    description: `Stage 1 从 ${materials.length} 份资料分 ${batches.length} 批抽出 ${allBranches.length} 个候选。${failureNote}`,
    branches: allBranches,
    createdAt: now,
    updatedAt: now,
  };
  return map;
}

// ---- helpers ----

type MaterialRef = { id: string; title: string; rawText: string };
type FailureSink = { batch: string; titles: string[]; error: string }[];

/**
 * 递归抽取：当前批失败 → 二分 + branch 配额减半 → 子批各自重试，直到成功或退到单资料。
 *  - depth=0 时 label 即批号（如「7」），子批 label 追加字母（如「7a」「7ab」）便于追踪
 *  - targetBranchCount 在每次拆分时 floor(n/2)，最少 1；undefined 保持 undefined
 *  - 基线：batch.length===1 仍失败 → 写入 failures 并返回空数组（无法再分）
 *  - 成功：返回该批所有 branches（已合并子批）
 */
async function extractBatchRecursive(
  batch: MaterialRef[],
  label: string,
  targetBranchCount: number | undefined,
  extractOpts: ExtractOptions,
  failures: FailureSink,
  depth: number,
): Promise<MapBranch[]> {
  const titles = batch.map((m) => m.title);
  const depthTag = depth > 0 ? `（递归深度 ${depth}）` : "";
  console.log(
    `[batchMapExtractor] 批 ${label} 处理（${batch.length} 份）${depthTag}：${titles.join("，").slice(0, 120)}`,
  );
  try {
    const partial = await extractThinkingMap(batch, targetBranchCount, extractOpts);
    console.log(
      `[batchMapExtractor] 批 ${label} 完成，得到 ${partial.branches.length} 个候选`,
    );
    return partial.branches;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // 基线：只剩一份资料仍失败，无法再拆，记录后放弃
    if (batch.length <= 1) {
      console.warn(
        `[batchMapExtractor] 批 ${label} 单资料仍失败，放弃：${msg}`,
      );
      failures.push({ batch: label, titles, error: msg });
      return [];
    }
    // 拆分：前半 + 后半（奇数时前半多一份）
    const half = Math.ceil(batch.length / 2);
    const subA = batch.slice(0, half);
    const subB = batch.slice(half);
    // 配额减半（最少 1；undefined 保持 undefined 表示无配额）
    const subTarget =
      targetBranchCount === undefined
        ? undefined
        : Math.max(1, Math.floor(targetBranchCount / 2));
    console.warn(
      `[batchMapExtractor] 批 ${label} 失败（${msg.slice(0, 80)}），拆成 ${subA.length}+${subB.length} 重试，配额 ${targetBranchCount ?? "—"} → ${subTarget ?? "—"}`,
    );
    const a = await extractBatchRecursive(
      subA,
      `${label}a`,
      subTarget,
      extractOpts,
      failures,
      depth + 1,
    );
    const b = await extractBatchRecursive(
      subB,
      `${label}b`,
      subTarget,
      extractOpts,
      failures,
      depth + 1,
    );
    return [...a, ...b];
  }
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}
