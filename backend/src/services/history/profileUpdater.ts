// =====================================================
// Phase 3: LearnerProfile 更新 (plan §9)
//  - 概念掌握度：newMastery = oldMastery*0.7 + scoreRatio*0.3
//  - 弱点判定：mastery < 0.6 标记 weak；最近 3 次中 2 次低于 60% 标记 recentWeak
//  - branch overallMastery = 平均 conceptMastery
// =====================================================

import type {
  AnswerRecord,
  BranchMastery,
  ConceptMastery,
  LearnerProfile,
  MapBranch,
} from "../../types";

const WEAK_MASTERY_THRESHOLD = 0.6;

/**
 * 创建空 profile（新用户 / 首次做题时使用）。
 */
export function createEmptyProfile(userId: string): LearnerProfile {
  const now = new Date().toISOString();
  return {
    id: `profile_${userId}_${Date.now()}`,
    branchStats: [],
    updatedAt: now,
  };
}

/**
 * 把本批 records 合并进 currentProfile，返回新的 profile（纯函数，不读写任何 store）。
 * EWMA 算法：newMastery = oldMastery*0.7 + scoreRatio*0.3；阈值 0.6。
 * 若该 branch 在 profile 中不存在，则新建一个 BranchMastery。
 */
export function computeUpdatedProfile(
  currentProfile: LearnerProfile,
  records: AnswerRecord[],
  branch: MapBranch,
): LearnerProfile {
  const profile: LearnerProfile = JSON.parse(JSON.stringify(currentProfile));
  const now = new Date().toISOString();
  profile.updatedAt = now;

  let statIdx = profile.branchStats.findIndex(
    (b) => b.branchId === branch.id,
  );
  if (statIdx === -1) {
    const fresh: BranchMastery = {
      branchId: branch.id,
      modelName: branch.modelName,
      overallMastery: 0.5,
      conceptMastery: branch.coreConcepts.map((c) => ({
        concept: c,
        mastery: 0.5,
        attempts: 0,
        correctCount: 0,
        averageScore: 0,
        recentErrors: [],
      })),
      recentWeakConcepts: [],
    };
    profile.branchStats.push(fresh);
    statIdx = profile.branchStats.length - 1;
  }

  const stat = profile.branchStats[statIdx];

  // group records by concept（一题可能考多个 concept，每个都更新）
  for (const rec of records) {
    const ratio = rec.totalPoints > 0 ? rec.score / rec.totalPoints : 0;
    const passed = ratio >= 0.6;
    for (const concept of rec.targetConcepts) {
      stat.conceptMastery = upsertConceptMastery(
        stat.conceptMastery,
        concept,
        ratio,
        passed,
        rec.detectedErrors,
      );
    }
  }

  // branch overall = 平均 concept mastery（取所有被考过的 concept）
  const tested = stat.conceptMastery.filter((c) => c.attempts > 0);
  if (tested.length > 0) {
    stat.overallMastery =
      tested.reduce((s, c) => s + c.mastery, 0) / tested.length;
  }

  // recent weak concepts
  stat.recentWeakConcepts = computeRecentWeak(stat.conceptMastery);

  profile.branchStats[statIdx] = stat;

  return profile;
}

function upsertConceptMastery(
  list: ConceptMastery[],
  concept: string,
  ratio: number,
  passed: boolean,
  detectedErrors: AnswerRecord["detectedErrors"],
): ConceptMastery[] {
  const idx = list.findIndex((c) => c.concept === concept);
  if (idx === -1) {
    const fresh: ConceptMastery = {
      concept,
      mastery: Math.max(0, Math.min(1, 0.5 * 0.7 + ratio * 0.3)),
      attempts: 1,
      correctCount: passed ? 1 : 0,
      averageScore: ratio,
      recentErrors: detectedErrors.map((e) => e.errorType),
    };
    return [...list, fresh];
  }
  const old = list[idx];
  const next: ConceptMastery = {
    ...old,
    mastery: Math.max(0, Math.min(1, old.mastery * 0.7 + ratio * 0.3)),
    attempts: old.attempts + 1,
    correctCount: old.correctCount + (passed ? 1 : 0),
    averageScore:
      (old.averageScore * old.attempts + ratio) / (old.attempts + 1),
    recentErrors: [
      ...detectedErrors.map((e) => e.errorType),
      ...old.recentErrors,
    ].slice(0, 5),
  };
  const out = [...list];
  out[idx] = next;
  return out;
}

function computeRecentWeak(concepts: ConceptMastery[]): string[] {
  return concepts
    .filter((c) => c.mastery < WEAK_MASTERY_THRESHOLD && c.attempts > 0)
    .sort((a, b) => a.mastery - b.mastery)
    .slice(0, 6)
    .map((c) => c.concept);
}

/**
 * 给 Result 页生成"下一轮推荐"（plan §4.5 / §9）：
 * 取本批错题 concept ∪ branch.recentWeakConcepts，去重截 5。
 */
export function buildRecommendations(
  records: AnswerRecord[],
  stat: BranchMastery | null,
): string[] {
  const fromRecords = Array.from(
    new Set(
      records
        .filter((r) => r.score < r.totalPoints)
        .flatMap((r) => r.targetConcepts),
    ),
  );
  const fromProfile = stat?.recentWeakConcepts ?? [];
  return Array.from(new Set([...fromRecords, ...fromProfile])).slice(0, 5);
}
