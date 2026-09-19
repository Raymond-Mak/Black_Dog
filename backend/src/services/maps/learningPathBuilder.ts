// =====================================================
// 文件夹学习顺序生成（Plan B 后追加）
//  - 取文件夹下所有 Map 的所有 branch
//  - 调 LLM 编排成 stages（同 stage = 可并行学习）
//  - 失败 → 抛错，由 route 层返回 500（用户可重试）
// =====================================================
import {
  getFolder,
  listMaps,
  saveFolderLearningPath,
} from "../../db/repository";
import { isLlmAvailable, llmForLearning as llmClient } from "../llm";
import {
  LEARNING_PATH_SYSTEM_PROMPT,
  buildLearningPathUserPrompt,
} from "../llm/prompts";
import type {
  FolderLearningPath,
  LearningPathStage,
  MapBranch,
} from "../../types";

export interface BuildLearningPathResult {
  path: FolderLearningPath;
  /** 涉及的 branch 数（供前端展示）*/
  branchCount: number;
}

export async function buildFolderLearningPath(
  userId: string,
  folderId: string,
): Promise<BuildLearningPathResult> {
  const folder = getFolder(userId, folderId);
  if (!folder) {
    throw new Error("folder not found");
  }
  if (!isLlmAvailable()) {
    throw new Error("BIGMODEL_API_KEY 未配置，无法生成学习顺序");
  }

  // 1. 收集该文件夹下所有 branch
  const maps = listMaps(userId, folderId);
  const branches: {
    branchId: string;
    mapTitle: string;
    branch: MapBranch;
  }[] = [];
  for (const m of maps) {
    for (const b of m.branches) {
      branches.push({ branchId: b.id, mapTitle: m.title, branch: b });
    }
  }
  if (branches.length === 0) {
    throw new Error("该文件夹下暂无思维模型，请先从资料生成 Thinking Map");
  }

  // 2. 调 LLM 编排
  const raw = await llmClient.completeJson(
    LEARNING_PATH_SYSTEM_PROMPT,
    buildLearningPathUserPrompt({
      folderName: folder.name,
      branches: branches.map((b) => ({
        branchId: b.branchId,
        mapTitle: b.mapTitle,
        modelName: b.branch.modelName,
        coreQuestion: b.branch.coreQuestion,
        modelSummary: b.branch.modelSummary,
        coreConcepts: b.branch.coreConcepts,
        prerequisites: b.branch.prerequisites,
      })),
    }),
  );

  // 3. 校验 + 规整
  const validIds = new Set(branches.map((b) => b.branchId));
  const parsed = parsePathResponse(raw, validIds);
  if (!parsed) {
    throw new Error("LLM 返回的学习顺序结构非法");
  }

  // 4. 持久化
  const now = new Date().toISOString();
  const path: FolderLearningPath = {
    folderId,
    stages: parsed.stages,
    rationale: parsed.rationale,
    createdAt: now,
    updatedAt: now,
  };
  saveFolderLearningPath(userId, path);

  return { path, branchCount: branches.length };
}

// ---- parse + validate ----
function parsePathResponse(
  raw: unknown,
  validIds: Set<string>,
): { stages: LearningPathStage[]; rationale?: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const rationale =
    typeof o.rationale === "string" ? o.rationale.trim() : undefined;
  const stagesRaw = Array.isArray(o.stages) ? o.stages : [];
  if (stagesRaw.length === 0) return null;

  const seenIds = new Set<string>();
  const stages: LearningPathStage[] = [];
  for (let i = 0; i < stagesRaw.length; i++) {
    const s = stagesRaw[i];
    if (!s || typeof s !== "object") return null;
    const so = s as Record<string, unknown>;
    const idsRaw = Array.isArray(so.branchIds) ? so.branchIds : [];
    const ids = idsRaw
      .map((x) => (typeof x === "string" ? x.trim() : ""))
      .filter((x) => x !== "");
    // 校验：所有 id 都在输入集合内、未重复
    const cleanIds: string[] = [];
    for (const id of ids) {
      if (!validIds.has(id)) return null;
      if (seenIds.has(id)) return null;
      seenIds.add(id);
      cleanIds.push(id);
    }
    if (cleanIds.length === 0) return null;
    const note = typeof so.note === "string" ? so.note.trim() : undefined;
    stages.push({ stage: i + 1, branchIds: cleanIds, note: note || undefined });
  }

  // 覆盖校验：所有输入 branchId 都被排进 stages
  if (seenIds.size !== validIds.size) return null;
  for (const id of validIds) {
    if (!seenIds.has(id)) return null;
  }
  return { stages, rationale };
}
