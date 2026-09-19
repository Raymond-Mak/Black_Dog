// =====================================================
// PLAN §18 — Learning Session 总构建器
//  1. 读 MapBranch + LearnerProfile
//  2. inferSubjectAndModes
//  3. buildStepSkeleton（基础 7 步 + 1–2 扩展）
//  4. 为每步 retrieve → generateLearningStep
//  5. 持久化 session
// =====================================================
import {
  findMapByBranch,
  getBranchForUser,
  getProfile,
  saveLearningSession,
} from "../../db/repository";
import type { LearningSession } from "../../types";
import { inferSubjectAndModes } from "./subjectModeInferer";
import { buildStepSkeleton } from "./stepSkeletonBuilder";
import { retrieveForLearningStep } from "./learningRetriever";
import { generateLearningStep } from "./learningStepGenerator";
import {
  validateStepFormat,
  buildFormatErrorFeedback,
  checkSessionCoverage,
  pickStepForExamPoint,
  type CoverageReport,
} from "./learningValidator";

export interface BuildSessionOptions {
  /** 每完成一步时回调（i 从 1 开始），用于进度展示 */
  onStepProgress?: (
    current: number,
    total: number,
    stepType: string,
  ) => void;
}

export async function buildLearningSession(
  userId: string,
  branchId: string,
  opts: BuildSessionOptions = {},
): Promise<LearningSession | null> {
  const branch = getBranchForUser(userId, branchId);
  if (!branch) return null;

  const profile = getProfile(userId);
  const weakConcepts =
    profile?.branchStats.find((b) => b.branchId === branchId)
      ?.recentWeakConcepts ?? [];

  // 1. 推断 subjectArea + learningModes
  const inferred = inferSubjectAndModes(branch);
  const subjectArea = branch.subjectArea ?? inferred.subjectArea;
  const learningModes = branch.learningModes?.length
    ? branch.learningModes
    : inferred.learningModes;

  // 2. 构建步骤骨架
  const skeleton = buildStepSkeleton(subjectArea, learningModes);
  opts.onStepProgress?.(0, skeleton.length, "skeleton");

  // 考试模式检测：若 parent map 的 mode === "exam"，读取 branch.examPoints
  const parentMap = findMapByBranch(userId, branchId);
  const examPoints =
    parentMap?.mode === "exam" && branch.examPoints?.trim()
      ? branch.examPoints
      : undefined;
  const folderId = parentMap?.folderId ?? null;

  // 3. 逐步骤检索 + 生成
  const steps = [];
  for (let i = 0; i < skeleton.length; i++) {
    const stepType = skeleton[i];
    opts.onStepProgress?.(i, skeleton.length, stepType);
    const chunks = await retrieveForLearningStep({
      userId,
      branch,
      stepType,
      learnerProfile: profile,
      topK: 50,
      examPoints,
      folderId,
    });
    // PLAN §17：单个 step 失败不应让整个 session 崩，
    // generateLearningStep 内部已做 mock fallback
    const step = await generateLearningStep({
      branch,
      stepType,
      subjectArea,
      learningModes,
      chunks,
      weakConcepts,
      index: i,
      examPoints,
      previousSteps: steps.length > 0 ? [...steps] : undefined,
    });
    steps.push(step);
  }
  opts.onStepProgress?.(skeleton.length, skeleton.length, "generated");

  // 4. 格式校验 + 修复循环（每个 step 最多重试 3 次）
  // 漏围栏 / 裸寄存器这类问题 LLM 第二、三次基本能修对，多给几次机会避免坏数据入库
  const MAX_REPAIR_ATTEMPTS = 3;
  let repairedCount = 0;
  for (let i = 0; i < steps.length; i++) {
    let current = steps[i];
    let currentIssues = validateStepFormat(current);
    if (currentIssues.length === 0) continue;

    console.log(
      `[sessionBuilder] step ${i} (${current.type}) 格式校验未通过（${currentIssues.length} 个问题），开始重试修复（最多 ${MAX_REPAIR_ATTEMPTS} 次）`,
    );

    let attempt = 0;
    let repaired = false;
    while (attempt < MAX_REPAIR_ATTEMPTS && currentIssues.length > 0) {
      attempt++;
      const feedback = buildFormatErrorFeedback(currentIssues);
      opts.onStepProgress?.(i, skeleton.length, `repair:${current.type}#${attempt}`);

      const candidate = await generateLearningStep({
        branch,
        stepType: current.type,
        subjectArea,
        learningModes,
        chunks: await retrieveForLearningStep({
          userId,
          branch,
          stepType: current.type,
          learnerProfile: profile,
          topK: 50,
          examPoints,
          folderId,
        }),
        weakConcepts,
        index: i,
        examPoints,
        previousSteps: i > 0 ? steps.slice(0, i) : undefined,
        formatErrorFeedback: feedback,
      });

      const candidateIssues = validateStepFormat(candidate);
      if (candidateIssues.length === 0) {
        steps[i] = candidate;
        current = candidate;
        currentIssues = [];
        repaired = true;
        console.log(`[sessionBuilder] step ${i} 修复成功（第 ${attempt} 次重试）`);
        break;
      }

      // 这次没修干净，但如果问题数明显减少了，用更好的版本作为下次重试的基线
      if (candidateIssues.length < currentIssues.length) {
        current = candidate;
        currentIssues = candidateIssues;
      }
      console.log(
        `[sessionBuilder] step ${i} 第 ${attempt} 次重试后仍有 ${candidateIssues.length} 个格式问题`,
      );
    }

    if (repaired) {
      repairedCount++;
    } else {
      console.warn(
        `[sessionBuilder] step ${i} 经 ${MAX_REPAIR_ATTEMPTS} 次重试后仍有 ${currentIssues.length} 个格式问题，保留原版本`,
      );
    }
  }

  if (repairedCount > 0) {
    console.log(`[sessionBuilder] 格式修复完成：${repairedCount}/${steps.length} 个步骤被修复`);
  }

  // 5. 考试模式硬性覆盖检查：所有真考点必须被教学步骤提及；遗漏则补讲再生
  //    最多 MAX_COVERAGE_REGEN 轮，每轮把遗漏考点塞进 formatErrorFeedback 强制 LLM 讲
  if (examPoints) {
    const MAX_COVERAGE_REGEN = 2;
    for (let round = 1; round <= MAX_COVERAGE_REGEN; round++) {
      const report: CoverageReport = checkSessionCoverage(steps, examPoints);
      if (report.uncovered.length === 0) {
        if (round > 1) {
          console.log(
            `[sessionBuilder] 考点覆盖检查通过（第 ${round - 1} 轮补讲后全部命中 ${report.examPoints.length} 个考点）`,
          );
        }
        break;
      }

      console.warn(
        `[sessionBuilder] 考点覆盖检查未通过（第 ${round}/${MAX_COVERAGE_REGEN} 轮）：${report.uncovered.length} 个考点未被任何教学步骤提及 → ${report.uncovered.map((p) => `「${p}」`).join("、")}`,
      );
      opts.onStepProgress?.(skeleton.length, skeleton.length, `coverage-regen:${round}`);

      // 选一个最适合补讲的教学步骤重新生成；用 formatErrorFeedback 通道强制 LLM 覆盖遗漏考点
      const targetIdx = pickStepForExamPoint(steps);
      if (targetIdx < 0) break;

      const missingList = report.uncovered
        .map((p) => `「${p}」`)
        .join("、");
      const coverageFeedback =
        `本 session 的教学步骤遗漏了以下考点，**必须在本步骤中讲清楚**（不能只提名字，要展开讲机制 / 落到知识点 / 对应题型）：${missingList}。\n` +
        `本步骤的 relatedConcepts 必须显式列出这些考点名，content 必须包含对这些考点的实质讲解。\n` +
        `不要为了塞入这些考点而砍掉之前已讲好的内容；如果本步骤容量有限，优先把这些考点的核心机制讲透，细节可以放到后续步骤。`;

      const targetStepType = steps[targetIdx].type;
      const candidate = await generateLearningStep({
        branch,
        stepType: targetStepType,
        subjectArea,
        learningModes,
        chunks: await retrieveForLearningStep({
          userId,
          branch,
          stepType: targetStepType,
          learnerProfile: profile,
          topK: 50,
          examPoints,
          folderId,
        }),
        weakConcepts,
        index: targetIdx,
        examPoints,
        previousSteps: targetIdx > 0 ? steps.slice(0, targetIdx) : undefined,
        formatErrorFeedback: coverageFeedback,
      });

      // 校验再生结果：格式合格 + 至少命中一个原本遗漏的考点，才接受
      const candidateIssues = validateStepFormat(candidate);
      const candidateReport = checkSessionCoverage(
        targetIdx === 0
          ? [candidate, ...steps.slice(1)]
          : [...steps.slice(0, targetIdx), candidate, ...steps.slice(targetIdx + 1)],
        examPoints,
      );
      const improved = candidateIssues.length === 0 &&
        candidateReport.covered.length > report.covered.length;

      if (improved) {
        steps[targetIdx] = candidate;
        console.log(
          `[sessionBuilder] 第 ${round} 轮补讲：${targetStepType} 重新生成，覆盖 ${report.covered.length} → ${candidateReport.covered.length}`,
        );
      } else {
        console.warn(
          `[sessionBuilder] 第 ${round} 轮补讲未改善（covered ${report.covered.length} → ${candidateReport.covered.length}），保留原步骤`,
        );
        // 仍继续下一轮，尝试换其他步骤
      }
    }

    // 最终状态：仍有遗漏则记录但不再阻塞（用户至少能拿到一个可学的 session）
    const finalReport = checkSessionCoverage(steps, examPoints);
    if (finalReport.uncovered.length > 0) {
      console.warn(
        `[sessionBuilder] ⚠ 经 ${MAX_COVERAGE_REGEN} 轮补讲仍有 ${finalReport.uncovered.length} 个考点未被覆盖：${finalReport.uncovered.join("、")}（保留 session，不再阻塞）`,
      );
    } else {
      console.log(
        `[sessionBuilder] ✓ 考点覆盖检查最终通过：${finalReport.examPoints.length} 个考点全部覆盖`,
      );
    }
  }

  opts.onStepProgress?.(skeleton.length, skeleton.length, "done");

  const now = new Date().toISOString();
  const session: LearningSession = {
    id: `learn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    branchId,
    modelName: branch.modelName,
    subjectArea,
    learningModes,
    steps,
    currentStepIndex: 0,
    microCheckResults: [],
    startedAt: now,
    updatedAt: now,
  };

  saveLearningSession(userId, session);
  return session;
}
