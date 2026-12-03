import { tr } from "../../i18n/language";
// =====================================================
// Map 生成任务状态（plan §13.1 异步化）
//  - POST /generate 立即返回 jobId，后台执行 LLM 抽取
//  - GET  /jobs/:jobId 轮询任务状态
//  - 内存维护，后端重启会丢失（dev 阶段够用）
// =====================================================
import type { ThinkingMap } from "../../types";
export type MapJobStatus = "pending" | "done" | "error";
/** 进度信息：让前端知道"现在跑到哪一步" */
export interface JobProgress {
    /** 当前阶段的人话描述，如 "调用 GLM 抽取思维模型" */
    stage: string;
    /** 当前子步（如 分批抽取的第 i 批）*/
    current?: number;
    /** 总子步数 */
    total?: number;
}
export interface MapJob {
    id: string;
    userId: string;
    status: MapJobStatus;
    map?: ThinkingMap;
    note?: string;
    error?: string;
    progress?: JobProgress;
    createdAt: string;
    updatedAt: string;
}
const jobs = new Map<string, MapJob>();
export function createMapJob(userId: string): MapJob {
    const id = `mapjob_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const now = new Date().toISOString();
    const job: MapJob = {
        id,
        userId,
        status: "pending",
        progress: { stage: tr("排队中…") },
        createdAt: now,
        updatedAt: now,
    };
    jobs.set(id, job);
    return job;
}
/** 按 (userId, jobId) 取 job，跨用户隔离 */
export function getMapJob(userId: string, id: string): MapJob | undefined {
    const job = jobs.get(id);
    if (!job || job.userId !== userId)
        return undefined;
    return job;
}
/** 更新 job 进度（仅同 user 才生效；用于后台任务打点） */
export function updateMapJobProgress(userId: string, jobId: string, progress: JobProgress): void {
    const job = jobs.get(jobId);
    if (!job || job.userId !== userId)
        return;
    job.progress = progress;
    job.updatedAt = new Date().toISOString();
}
