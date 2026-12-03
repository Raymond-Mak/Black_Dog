import { tr } from "../../i18n/language";
// =====================================================
// Learning Session 构建任务（异步化，对齐 Map 的 job 模式）
//  - POST /session 立即返回 jobId，后台逐步构建
//  - GET  /session-jobs/:jobId 轮询：status + progress + session
//  - 内存维护，后端重启会丢失（dev 阶段够用）
// =====================================================
import type { LearningSession } from "../../types";
export type LearningJobStatus = "pending" | "done" | "error";
export interface LearningJobProgress {
    /** 当前阶段人话描述 */
    stage: string;
    /** 已完成步骤数 */
    current?: number;
    /** 总步骤数 */
    total?: number;
}
export interface LearningJob {
    id: string;
    userId: string;
    branchId: string;
    status: LearningJobStatus;
    session?: LearningSession;
    progress: LearningJobProgress;
    error?: string;
    createdAt: string;
    updatedAt: string;
}
const jobs = new Map<string, LearningJob>();
export function createLearningJob(userId: string, branchId: string): LearningJob {
    const id = `learnjob_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date().toISOString();
    const job: LearningJob = {
        id,
        userId,
        branchId,
        status: "pending",
        progress: { stage: tr("准备构建学习流程…") },
        createdAt: now,
        updatedAt: now,
    };
    jobs.set(id, job);
    return job;
}
export function getLearningJob(userId: string, id: string): LearningJob | undefined {
    const job = jobs.get(id);
    if (!job || job.userId !== userId)
        return undefined;
    return job;
}
export function updateLearningJobProgress(userId: string, jobId: string, progress: LearningJobProgress): void {
    const job = jobs.get(jobId);
    if (!job || job.userId !== userId)
        return;
    job.progress = progress;
    job.updatedAt = new Date().toISOString();
}
export function completeLearningJob(userId: string, jobId: string, session: LearningSession | null): void {
    const job = jobs.get(jobId);
    if (!job || job.userId !== userId)
        return;
    if (!session) {
        job.status = "error";
        job.error = tr("branch not found 或构建失败");
    }
    else {
        job.status = "done";
        job.session = session;
        job.progress = { stage: tr("完成"), current: 1, total: 1 };
    }
    job.updatedAt = new Date().toISOString();
}
export function failLearningJob(userId: string, jobId: string, error: string): void {
    const job = jobs.get(jobId);
    if (!job || job.userId !== userId)
        return;
    job.status = "error";
    job.error = error;
    job.updatedAt = new Date().toISOString();
}
/** stepType → 友好中文标签（用于进度展示） */
export const STEP_TYPE_LABELS: Record<string, string> = {
    overview: "总览",
    model_diagram: "模型图示",
    concept_chain: "核心概念链",
    core_mechanism: "核心机制",
    worked_example: "典型例题",
    misconceptions: "常见误区",
    micro_check: "微检测",
    quiz_ready: "Quiz 准备",
    formula_derivation: "公式推导",
    calculation_drill: "计算训练",
    extension: "扩展",
    skeleton: "构建骨架",
    done: "完成",
};
