// =====================================================
// Token 预算工具
//  - estimateTokenCount: 粗略估计混合文本的 token 数
//  - trimChunksToBudget: 按 token 预算裁剪 chunk 列表
// =====================================================

export interface ChunkWithMeta {
  title?: string;
  section?: string;
  text: string;
}

/**
 * 估计混合中英文文本的 token 数量。
 * 启发式算法：CJK 字符 ~1.5 tokens/字，英文/其他 ~0.3 tokens/字。
 * 精度目标：±20%，足以用于保证不超出 128K 上下文窗口。
 */
export function estimateTokenCount(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    if (/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/.test(ch)) {
      cjk++;
    } else {
      other++;
    }
  }
  return Math.ceil(cjk * 1.5 + other * 0.3);
}

/**
 * 按 token 预算裁剪 chunk 列表。
 * 总是保留至少第一个 chunk（即使它超出预算）。
 * 不修改入参数组，返回新数组。
 */
export function trimChunksToBudget(
  chunks: ChunkWithMeta[],
  maxTokens: number,
): ChunkWithMeta[] {
  if (chunks.length === 0) return [];
  const result: ChunkWithMeta[] = [];
  let total = 0;
  for (const chunk of chunks) {
    const tokens = estimateTokenCount(chunk.text);
    if (result.length > 0 && total + tokens > maxTokens) break;
    result.push(chunk);
    total += tokens;
  }
  return result;
}
