// =====================================================
// 数据访问层（取代原 db/store.ts）
//  - 所有函数以 userId 为首参，天然 per-user 隔离
//  - 复杂嵌套结构（chunks / branches / profile / record 字段）存 JSON 列
//  - 同步 API（better-sqlite3），无需 async
// =====================================================
import { getDb } from "./database";
import type {
  AnswerRecord,
  AnyQuestion,
  BranchMastery,
  FolderLearningPath,
  LearnerProfile,
  LearningSession,
  MapBranch,
  Material,
  MaterialChunk,
  PdfReaderItem,
  PdfTypography,
  QuizSession,
  ThinkingMap,
  TutorChatMessage,
} from "../types";

// ---- 用户 ----
export interface User {
  id: string;
  username: string;
  passwordHash: string;
  createdAt: string;
}

interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  created_at: string;
}

export function createUser(input: {
  username: string;
  passwordHash: string;
}): User {
  const id = `usr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const createdAt = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO users (id, username, password_hash, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(id, input.username, input.passwordHash, createdAt);
  return { id, username: input.username, passwordHash: input.passwordHash, createdAt };
}

export function getUserByUsername(username: string): User | null {
  const row = getDb()
    .prepare(`SELECT * FROM users WHERE username = ?`)
    .get(username) as UserRow | undefined;
  return row ? rowToUser(row) : null;
}

export function getUserById(id: string): User | null {
  const row = getDb()
    .prepare(`SELECT * FROM users WHERE id = ?`)
    .get(id) as UserRow | undefined;
  return row ? rowToUser(row) : null;
}

function rowToUser(r: UserRow): User {
  return {
    id: r.id,
    username: r.username,
    passwordHash: r.password_hash,
    createdAt: r.created_at,
  };
}

// ---- materials ----
interface MaterialRow {
  id: string;
  user_id: string;
  title: string;
  type: string;
  raw_text: string;
  chunks: string;
  folder_id: string | null;
  reader_supported: number;
  source_filename: string | null;
  source_size: number | null;
  created_at: string;
  updated_at: string;
}

export function listMaterials(userId: string, folderId?: string): Material[] {
  let sql = `SELECT * FROM materials WHERE user_id = ?`;
  const params: (string | null)[] = [userId];
  if (folderId === "__none__") {
    sql += ` AND folder_id IS NULL`;
  } else if (folderId) {
    sql += ` AND folder_id = ?`;
    params.push(folderId);
  }
  sql += ` ORDER BY created_at DESC`;
  const rows = getDb().prepare(sql).all(...params) as MaterialRow[];
  return rows.map(rowToMaterial);
}

export function getMaterial(userId: string, id: string): Material | null {
  const row = getDb()
    .prepare(`SELECT * FROM materials WHERE id = ? AND user_id = ?`)
    .get(id, userId) as MaterialRow | undefined;
  return row ? rowToMaterial(row) : null;
}

export function insertMaterial(userId: string, mat: Material): void {
  getDb()
    .prepare(
      `INSERT INTO materials (id, user_id, title, type, raw_text, chunks, folder_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      mat.id,
      userId,
      mat.title,
      mat.type,
      mat.rawText,
      JSON.stringify(mat.chunks),
      mat.folderId ?? null,
      mat.createdAt,
      mat.updatedAt,
    );
}

export function deleteMaterial(userId: string, id: string): boolean {
  const info = getDb()
    .prepare(`DELETE FROM materials WHERE id = ? AND user_id = ?`)
    .run(id, userId);
  return info.changes > 0;
}

export function moveMaterial(
  userId: string,
  materialId: string,
  folderId: string | null,
): boolean {
  const info = getDb()
    .prepare(
      `UPDATE materials SET folder_id = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
    )
    .run(folderId, new Date().toISOString(), materialId, userId);
  return info.changes > 0;
}

export function updateMaterialSourceInfo(
  userId: string,
  materialId: string,
  input: { readerSupported: boolean; sourceFilename: string; sourceSize: number },
): void {
  getDb()
    .prepare(
      `UPDATE materials
       SET reader_supported = ?, source_filename = ?, source_size = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    )
    .run(
      input.readerSupported ? 1 : 0,
      input.sourceFilename,
      input.sourceSize,
      new Date().toISOString(),
      materialId,
      userId,
    );
}

function rowToMaterial(r: MaterialRow): Material {
  return {
    id: r.id,
    title: r.title,
    type: r.type as Material["type"],
    rawText: r.raw_text,
    chunks: parseJSON<MaterialChunk[]>(r.chunks, []),
    folderId: r.folder_id ?? undefined,
    readerSupported: r.reader_supported === 1,
    hasSourceFile: !!r.source_filename,
    sourceFilename: r.source_filename ?? undefined,
    sourceSize: r.source_size ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

interface PdfReaderItemRow {
  id: string;
  material_id: string;
  kind: "annotation" | "translation";
  selected_text: string;
  translation: string | null;
  target_language: "zh" | "en" | null;
  page_number: number;
  rects: string;
  typography: string;
  color: string;
  created_at: string;
}

export function listPdfReaderItems(userId: string, materialId: string): PdfReaderItem[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM pdf_reader_items
       WHERE user_id = ? AND material_id = ? ORDER BY created_at ASC`,
    )
    .all(userId, materialId) as PdfReaderItemRow[];
  return rows.map(rowToPdfReaderItem);
}

export function findPdfReaderTranslation(
  userId: string,
  materialId: string,
  sourceHash: string,
): PdfReaderItem | null {
  const row = getDb()
    .prepare(
      `SELECT * FROM pdf_reader_items
       WHERE user_id = ? AND material_id = ? AND kind = 'translation' AND source_hash = ?
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(userId, materialId, sourceHash) as PdfReaderItemRow | undefined;
  return row ? rowToPdfReaderItem(row) : null;
}

export function insertPdfReaderItem(
  userId: string,
  item: PdfReaderItem,
  sourceHash?: string,
): void {
  getDb()
    .prepare(
      `INSERT INTO pdf_reader_items
       (id, user_id, material_id, kind, selected_text, translation, page_number, rects, typography, color, source_hash, created_at, target_language)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      item.id,
      userId,
      item.materialId,
      item.kind,
      item.selectedText,
      item.translation ?? null,
      item.pageNumber,
      JSON.stringify(item.rects),
      JSON.stringify(item.typography),
      item.color,
      sourceHash ?? null,
      item.createdAt,
      item.targetLanguage ?? (item.kind === "translation" ? "zh" : null),
    );
}

export function deletePdfReaderItem(userId: string, materialId: string, id: string): boolean {
  return getDb()
    .prepare(`DELETE FROM pdf_reader_items WHERE id = ? AND material_id = ? AND user_id = ?`)
    .run(id, materialId, userId).changes > 0;
}

function rowToPdfReaderItem(r: PdfReaderItemRow): PdfReaderItem {
  const defaultTypography: PdfTypography = {
    fontFamily: "serif",
    fontSize: 16,
    fontWeight: 400,
    lineHeight: 1.7,
  };
  return {
    id: r.id,
    materialId: r.material_id,
    kind: r.kind,
    selectedText: r.selected_text,
    translation: r.translation ?? undefined,
    targetLanguage: r.target_language ?? (r.kind === "translation" ? "zh" : undefined),
    pageNumber: r.page_number,
    rects: parseJSON(r.rects, []),
    typography: parseJSON(r.typography, defaultTypography),
    color: r.color,
    createdAt: r.created_at,
  };
}

// ---- thinking map（多 map per user，按文件夹分类）----
interface MapRow {
  id: string;
  user_id: string;
  title: string;
  description: string;
  branches: string;
  created_at: string;
  updated_at: string;
  folder_id: string | null;
  subject_area: string;
}

export function listMaps(
  userId: string,
  folderId?: string,
): ThinkingMap[] {
  const rows = (folderId === undefined
    ? (getDb()
        .prepare(`SELECT * FROM thinking_maps WHERE user_id = ? ORDER BY updated_at DESC`)
        .all(userId) as MapRow[])
    : (getDb()
        .prepare(
          `SELECT * FROM thinking_maps WHERE user_id = ? AND folder_id IS ? ORDER BY updated_at DESC`,
        )
        .all(userId, folderId) as MapRow[]));
  return rows.map(rowToMap);
}

export function getMap(userId: string, mapId: string): ThinkingMap | null {
  const row = getDb()
    .prepare(`SELECT * FROM thinking_maps WHERE id = ? AND user_id = ?`)
    .get(mapId, userId) as MapRow | undefined;
  return row ? rowToMap(row) : null;
}

/**
 * 返回用户最近更新的 map（兼容老调用方；新代码应使用 getMap(userId, mapId)）。
 * 用于"无 mapId 上下文"的兜底，例如 updateBranch 未指定 map 时。
 */
export function getThinkingMap(userId: string): ThinkingMap | null {
  const row = getDb()
    .prepare(`SELECT * FROM thinking_maps WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1`)
    .get(userId) as MapRow | undefined;
  return row ? rowToMap(row) : null;
}

export function saveThinkingMap(userId: string, map: ThinkingMap): void {
  const folderId = map.folderId ?? null;
  const subjectArea = map.subjectArea ?? "general";
  getDb()
    .prepare(
      `INSERT INTO thinking_maps (id, user_id, title, description, branches, created_at, updated_at, folder_id, subject_area)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         description = excluded.description,
         branches = excluded.branches,
         updated_at = excluded.updated_at,
         folder_id = excluded.folder_id,
         subject_area = excluded.subject_area`,
    )
    .run(
      map.id,
      userId,
      map.title,
      map.description,
      JSON.stringify(map.branches),
      map.createdAt,
      map.updatedAt,
      folderId,
      subjectArea,
    );
}

export function deleteMap(userId: string, mapId: string): void {
  getDb().prepare(`DELETE FROM thinking_maps WHERE id = ? AND user_id = ?`).run(
    mapId,
    userId,
  );
}

export function moveMap(
  userId: string,
  mapId: string,
  folderId: string | null,
): void {
  getDb()
    .prepare(`UPDATE thinking_maps SET folder_id = ? WHERE id = ? AND user_id = ?`)
    .run(folderId, mapId, userId);
}

export function renameMap(userId: string, mapId: string, title: string): void {
  getDb()
    .prepare(`UPDATE thinking_maps SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
    .run(title, new Date().toISOString(), mapId, userId);
}

/** 找到包含某 branch 的 map（跨用户所有 map 扫描） */
export function findMapByBranch(
  userId: string,
  branchId: string,
): ThinkingMap | null {
  const maps = listMaps(userId);
  return maps.find((m) => m.branches.some((b) => b.id === branchId)) ?? null;
}

export function updateBranch(
  userId: string,
  branchId: string,
  patch: Partial<MapBranch>,
): void {
  // 跨 map 找到包含该 branch 的 map
  const map = findMapByBranch(userId, branchId);
  if (!map) return;
  map.branches = map.branches.map((b) =>
    b.id === branchId ? { ...b, ...patch, id: branchId } : b,
  );
  map.updatedAt = new Date().toISOString();
  saveThinkingMap(userId, map);
}

function rowToMap(r: MapRow): ThinkingMap {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    branches: parseJSON<MapBranch[]>(r.branches, []),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    folderId: r.folder_id ?? undefined,
    subjectArea: r.subject_area as ThinkingMap["subjectArea"],
  };
}

// ---- map folders（用户自建命名文件夹）----
export interface MapFolder {
  id: string;
  userId: string;
  name: string;
  subjectArea: string;
  sortOrder: number;
  mapCount: number;
  createdAt: string;
  updatedAt: string;
}

interface FolderRow {
  id: string;
  user_id: string;
  name: string;
  subject_area: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
  map_count: number;
}

function rowToFolder(r: FolderRow): MapFolder {
  return {
    id: r.id,
    userId: r.user_id,
    name: r.name,
    subjectArea: r.subject_area,
    sortOrder: r.sort_order,
    mapCount: r.map_count ?? 0,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listFolders(userId: string): MapFolder[] {
  const rows = getDb()
    .prepare(
      `SELECT f.*, (
         SELECT COUNT(*) FROM thinking_maps m WHERE m.folder_id = f.id AND m.user_id = f.user_id
       ) AS map_count
       FROM map_folders f
       WHERE f.user_id = ?
       ORDER BY f.sort_order ASC, f.created_at ASC`,
    )
    .all(userId) as FolderRow[];
  return rows.map(rowToFolder);
}

export function getFolder(
  userId: string,
  folderId: string,
): MapFolder | null {
  const row = getDb()
    .prepare(
      `SELECT f.*, (
         SELECT COUNT(*) FROM thinking_maps m WHERE m.folder_id = f.id AND m.user_id = f.user_id
       ) AS map_count
       FROM map_folders f
       WHERE f.id = ? AND f.user_id = ?`,
    )
    .get(folderId, userId) as FolderRow | undefined;
  return row ? rowToFolder(row) : null;
}

export function createFolder(
  userId: string,
  input: { id: string; name: string; subjectArea?: string },
): MapFolder {
  const now = new Date().toISOString();
  const subjectArea = input.subjectArea ?? "general";
  const sortOrder = nextFolderOrder(userId);
  getDb()
    .prepare(
      `INSERT INTO map_folders (id, user_id, name, subject_area, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(input.id, userId, input.name, subjectArea, sortOrder, now, now);
  return getFolder(userId, input.id)!;
}

function nextFolderOrder(userId: string): number {
  const row = getDb()
    .prepare(`SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM map_folders WHERE user_id = ?`)
    .get(userId) as { next: number } | undefined;
  return row?.next ?? 0;
}

export function renameFolder(
  userId: string,
  folderId: string,
  name: string,
): void {
  getDb()
    .prepare(`UPDATE map_folders SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
    .run(name, new Date().toISOString(), folderId, userId);
}

export function reorderFolder(
  userId: string,
  folderId: string,
  sortOrder: number,
): void {
  getDb()
    .prepare(`UPDATE map_folders SET sort_order = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
    .run(sortOrder, new Date().toISOString(), folderId, userId);
}

/**
 * 删除文件夹：把内部 maps 的 folder_id 置空（移到"未分类"），不级联删 maps。
 * 返回被移到未分类的 map 数。
 */
export function deleteFolder(userId: string, folderId: string): number {
  const moved = getDb()
    .prepare(`UPDATE thinking_maps SET folder_id = NULL WHERE folder_id = ? AND user_id = ?`)
    .run(folderId, userId).changes;
  getDb().prepare(`DELETE FROM map_folders WHERE id = ? AND user_id = ?`).run(
    folderId,
    userId,
  );
  return moved;
}

/** "未分类" 虚拟文件夹的 map 数（folder_id IS NULL） */
export function countUncategorizedMaps(userId: string): number {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS n FROM thinking_maps WHERE user_id = ? AND folder_id IS NULL`)
    .get(userId) as { n: number } | undefined;
  return row?.n ?? 0;
}

// ---- 文件夹学习顺序（Plan B 后追加）----
export function getFolderLearningPath(
  userId: string,
  folderId: string,
): FolderLearningPath | null {
  const row = getDb()
    .prepare(
      `SELECT data FROM folder_learning_paths WHERE folder_id = ? AND user_id = ?`,
    )
    .get(folderId, userId) as { data: string } | undefined;
  if (!row) return null;
  return parseJSON<FolderLearningPath | null>(row.data, null);
}

export function saveFolderLearningPath(
  userId: string,
  path: FolderLearningPath,
): void {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO folder_learning_paths (folder_id, user_id, data, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(folder_id) DO UPDATE SET
         data = excluded.data,
         updated_at = excluded.updated_at`,
    )
    .run(path.folderId, userId, JSON.stringify(path), now, now);
}

// ---- profile（整条 JSON blob）----
interface ProfileRow {
  id: string;
  user_id: string;
  data: string;
  updated_at: string;
}

export function getProfile(userId: string): LearnerProfile | null {
  const row = getDb()
    .prepare(`SELECT * FROM learner_profiles WHERE user_id = ?`)
    .get(userId) as ProfileRow | undefined;
  if (!row) return null;
  const data = parseJSON<Omit<LearnerProfile, "id">>(row.data, {
    branchStats: [],
    updatedAt: row.updated_at,
  });
  return { id: row.id, ...data };
}

export function saveProfile(userId: string, profile: LearnerProfile): void {
  const { id, ...rest } = profile;
  getDb()
    .prepare(
      `INSERT INTO learner_profiles (id, user_id, data, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         data = excluded.data,
         updated_at = excluded.updated_at`,
    )
    .run(id, userId, JSON.stringify(rest), profile.updatedAt);
}

// ---- answer records ----
interface RecordRow {
  id: string;
  user_id: string;
  quiz_session_id: string;
  question_id: string;
  branch_id: string;
  model_name: string;
  question_type: string;
  target_concepts: string;
  user_answer: string;
  correct_answer: string;
  score: number;
  total_points: number;
  scoring_reason: string;
  detected_errors: string;
  created_at: string;
  map_id: string;
  folder_id: string;
}

export function listRecords(userId: string): AnswerRecord[] {
  const rows = getDb()
    .prepare(`SELECT * FROM answer_records WHERE user_id = ? ORDER BY created_at DESC`)
    .all(userId) as RecordRow[];
  return rows.map(rowToRecord);
}

export function listRecordsByBranch(
  userId: string,
  branchId: string,
): AnswerRecord[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM answer_records WHERE user_id = ? AND branch_id = ? ORDER BY created_at DESC`,
    )
    .all(userId, branchId) as RecordRow[];
  return rows.map(rowToRecord);
}

export interface AnswerRecordWithMeta extends AnswerRecord {
  mapTitle?: string;
  folderName?: string;
}

/**
 * 列出 answer_records 并 JOIN thinking_maps / map_folders 取标题。
 * 可按 folderId / mapId 过滤（folderId="__none__" 表示未分类）。
 */
export function listRecordsEnriched(
  userId: string,
  filter?: { folderId?: string; mapId?: string },
): AnswerRecordWithMeta[] {
  const where: string[] = ["r.user_id = ?"];
  const params: (string | null)[] = [userId];
  if (filter?.folderId) {
    if (filter.folderId === "__none__") {
      where.push("r.folder_id = ''");
    } else {
      where.push("r.folder_id = ?");
      params.push(filter.folderId);
    }
  }
  if (filter?.mapId) {
    where.push("r.map_id = ?");
    params.push(filter.mapId);
  }
  const rows = getDb()
    .prepare(
      `SELECT r.*, m.title AS map_title, f.name AS folder_name
       FROM answer_records r
       LEFT JOIN thinking_maps m ON m.id = r.map_id AND m.user_id = r.user_id
       LEFT JOIN map_folders f ON f.id = r.folder_id AND f.user_id = r.user_id
       WHERE ${where.join(" AND ")}
       ORDER BY r.created_at DESC`,
    )
    .all(...params) as (RecordRow & {
      map_title: string | null;
      folder_name: string | null;
    })[];
  return rows.map((r) => ({
    ...rowToRecord(r),
    mapTitle: r.map_title ?? undefined,
    folderName: r.folder_name ?? undefined,
  }));
}

export function insertRecords(userId: string, records: AnswerRecord[]): void {
  const stmt = getDb().prepare(
    `INSERT INTO answer_records
      (id, user_id, quiz_session_id, question_id, branch_id, model_name, question_type,
       target_concepts, user_answer, correct_answer, score, total_points, scoring_reason,
       detected_errors, created_at, map_id, folder_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const tx = getDb().transaction((items: AnswerRecord[]) => {
    for (const r of items) {
      stmt.run(
        r.id,
        userId,
        r.quizSessionId,
        r.questionId,
        r.branchId,
        r.modelName,
        r.questionType,
        JSON.stringify(r.targetConcepts),
        JSON.stringify(r.userAnswer),
        JSON.stringify(r.correctAnswer),
        r.score,
        r.totalPoints,
        r.scoringReason,
        JSON.stringify(r.detectedErrors),
        r.createdAt,
        r.mapId ?? "",
        r.folderId ?? "",
      );
    }
  });
  tx(records);
}

function rowToRecord(r: RecordRow): AnswerRecord {
  return {
    id: r.id,
    quizSessionId: r.quiz_session_id,
    questionId: r.question_id,
    branchId: r.branch_id,
    modelName: r.model_name,
    questionType: r.question_type as AnswerRecord["questionType"],
    targetConcepts: parseJSON<string[]>(r.target_concepts, []),
    userAnswer: parseJSON<AnswerRecord["userAnswer"]>(r.user_answer, {
      type: "choice",
      selectedOptionIds: [],
    }),
    correctAnswer: parseJSON<unknown>(r.correct_answer, null),
    score: r.score,
    totalPoints: r.total_points,
    scoringReason: r.scoring_reason,
    detectedErrors: parseJSON<AnswerRecord["detectedErrors"]>(
      r.detected_errors,
      [],
    ),
    createdAt: r.created_at,
    mapId: r.map_id || undefined,
    folderId: r.folder_id || undefined,
  };
}

// ---- quiz sessions ----
interface SessionRow {
  id: string;
  user_id: string;
  branch_id: string;
  model_name: string;
  plan_id: string;
  questions: string;
  created_at: string;
  map_id: string;
  folder_id: string;
}

export function getSession(
  userId: string,
  id: string,
): QuizSession | null {
  const row = getDb()
    .prepare(`SELECT * FROM quiz_sessions WHERE id = ? AND user_id = ?`)
    .get(id, userId) as SessionRow | undefined;
  return row ? rowToSession(row) : null;
}

export function insertSession(userId: string, session: QuizSession): void {
  getDb()
    .prepare(
      `INSERT INTO quiz_sessions (id, user_id, branch_id, model_name, plan_id, questions, created_at, map_id, folder_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      session.id,
      userId,
      session.branchId,
      session.modelName,
      session.planId,
      JSON.stringify(session.questions),
      session.createdAt,
      session.mapId ?? "",
      session.folderId ?? "",
    );
}

// 轻量列表（PLAN §32 历史记录 UI 用）：不返回 questions 大块内容
export interface QuizSessionSummary {
  id: string;
  branchId: string;
  modelName: string;
  planId: string;
  questionCount: number;
  createdAt: string;
  mapId?: string;
  folderId?: string;
  mapTitle?: string;
  folderName?: string;
  // 是否已提交（有 answer_records）+ 得分摘要
  submitted: boolean;
  totalScore?: number;
  maxScore?: number;
}

export function listSessionSummaries(userId: string): QuizSessionSummary[] {
  const rows = getDb()
    .prepare(
      `SELECT s.id, s.branch_id, s.model_name, s.plan_id, s.questions, s.created_at,
              s.map_id, s.folder_id, m.title AS map_title, f.name AS folder_name
       FROM quiz_sessions s
       LEFT JOIN thinking_maps m ON m.id = s.map_id AND m.user_id = s.user_id
       LEFT JOIN map_folders f ON f.id = s.folder_id AND f.user_id = s.user_id
       WHERE s.user_id = ?
       ORDER BY s.created_at DESC`,
    )
    .all(userId) as (SessionRow & {
      questions: string;
      map_title: string | null;
      folder_name: string | null;
    })[];

  if (rows.length === 0) return [];

  // 一次性查所有该用户的 answer_records，按 session 聚合
  const recRows = getDb()
    .prepare(
      `SELECT quiz_session_id, SUM(score) as total, SUM(total_points) as max
       FROM answer_records WHERE user_id = ?
       GROUP BY quiz_session_id`,
    )
    .all(userId) as {
      quiz_session_id: string;
      total: number | null;
      max: number | null;
    }[];
  const scoreMap = new Map(
    recRows.map((r) => [
      r.quiz_session_id,
      { total: r.total ?? 0, max: r.max ?? 0 },
    ]),
  );

  return rows.map((r) => {
    const questions = parseJSON<unknown[]>(r.questions, []);
    const score = scoreMap.get(r.id);
    return {
      id: r.id,
      branchId: r.branch_id,
      modelName: r.model_name,
      planId: r.plan_id,
      questionCount: questions.length,
      createdAt: r.created_at,
      mapId: r.map_id || undefined,
      folderId: r.folder_id || undefined,
      mapTitle: r.map_title ?? undefined,
      folderName: r.folder_name ?? undefined,
      submitted: !!score,
      totalScore: score?.total,
      maxScore: score?.max,
    };
  });
}

function rowToSession(r: SessionRow): QuizSession {
  return {
    id: r.id,
    branchId: r.branch_id,
    modelName: r.model_name,
    planId: r.plan_id,
    questions: parseJSON<AnyQuestion[]>(r.questions, []),
    createdAt: r.created_at,
    mapId: r.map_id || undefined,
    folderId: r.folder_id || undefined,
  };
}

// ---- branch helpers（替代 store.getBranch / getBranchStat）----
export function getBranchForUser(
  userId: string,
  branchId: string,
): MapBranch | null {
  const map = findMapByBranch(userId, branchId);
  if (!map) return null;
  return map.branches.find((b) => b.id === branchId) ?? null;
}

/** 返回 branch 所属的 mapId / folderId（供 quiz/history 冗余字段写入） */
export function getBranchLineage(
  userId: string,
  branchId: string,
): { mapId: string; folderId: string } | null {
  const map = findMapByBranch(userId, branchId);
  if (!map) return null;
  return { mapId: map.id, folderId: map.folderId ?? "" };
}

export function getBranchStatForUser(
  userId: string,
  branchId: string,
): BranchMastery | null {
  const profile = getProfile(userId);
  if (!profile) return null;
  return profile.branchStats.find((b) => b.branchId === branchId) ?? null;
}

// ---- helpers ----
function parseJSON<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// =====================================================
// Learning Session（PLAN §8 / §19）—— JSON blob 持久化
// =====================================================
interface LearningSessionRow {
  id: string;
  user_id: string;
  branch_id: string;
  data: string;
  created_at: string;
  updated_at: string;
}

export function getLearningSession(
  userId: string,
  sessionId: string,
): LearningSession | null {
  const row = getDb()
    .prepare(
      `SELECT * FROM learning_sessions WHERE id = ? AND user_id = ?`,
    )
    .get(sessionId, userId) as LearningSessionRow | undefined;
  return row ? rowToLearningSession(row) : null;
}

export function listLearningSessions(userId: string): LearningSession[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM learning_sessions WHERE user_id = ? ORDER BY updated_at DESC`,
    )
    .all(userId) as LearningSessionRow[];
  return rows.map(rowToLearningSession);
}

export function deleteLearningSession(userId: string, sessionId: string): void {
  // tutor_chat_messages.session_id 没有 FK CASCADE，需要先手动清理
  getDb()
    .prepare(
      `DELETE FROM tutor_chat_messages WHERE session_id = ? AND user_id = ?`,
    )
    .run(sessionId, userId);
  getDb()
    .prepare(`DELETE FROM learning_sessions WHERE id = ? AND user_id = ?`)
    .run(sessionId, userId);
}

// 轻量列表（PLAN §32 历史记录 UI 用）：不返回 steps 大块内容
export interface LearningSessionSummary {
  id: string;
  branchId: string;
  modelName: string;
  subjectArea: LearningSession["subjectArea"];
  learningModes: LearningSession["learningModes"];
  currentStepIndex: number;
  stepsCount: number;
  steps: { id: string; type: string; title: string }[];
  microCheckDone: boolean;
  hasRecommendation: boolean;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
}

export function listLearningSessionSummaries(
  userId: string,
): LearningSessionSummary[] {
  const rows = getDb()
    .prepare(
      `SELECT id, branch_id, data, created_at, updated_at
       FROM learning_sessions WHERE user_id = ?
       ORDER BY updated_at DESC`,
    )
    .all(userId) as (LearningSessionRow & { data: string })[];
  return rows.map((r) => {
    const d = parseJSON<LearningSession>(r.data, {} as LearningSession);
    return {
      id: r.id,
      branchId: r.branch_id,
      modelName: d.modelName ?? "",
      subjectArea: d.subjectArea ?? "general",
      learningModes: d.learningModes ?? ["conceptual"],
      currentStepIndex: d.currentStepIndex ?? 0,
      stepsCount: d.steps?.length ?? 0,
      steps: (d.steps ?? []).map((s) => ({
        id: s.id,
        type: s.type,
        title: s.title,
      })),
      microCheckDone: (d.microCheckResults?.length ?? 0) > 0,
      hasRecommendation: !!d.recommendedQuizSetup,
      startedAt: d.startedAt ?? r.created_at,
      updatedAt: d.updatedAt ?? r.updated_at,
      completedAt: d.completedAt,
    };
  });
}

export function saveLearningSession(
  userId: string,
  session: LearningSession,
): void {
  const createdAt = session.startedAt;
  const updatedAt = session.updatedAt;
  // 把 id / startedAt 从 data 中剥离，避免重复
  const { id, startedAt, updatedAt: _u, ...rest } = session;
  void _u;
  getDb()
    .prepare(
      `INSERT INTO learning_sessions (id, user_id, branch_id, data, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         branch_id = excluded.branch_id,
         data = excluded.data,
         updated_at = excluded.updated_at`,
    )
    .run(
      id,
      userId,
      session.branchId,
      JSON.stringify(rest),
      createdAt,
      updatedAt,
    );
}

function rowToLearningSession(r: LearningSessionRow): LearningSession {
  const data = parseJSON<Omit<LearningSession, "id" | "startedAt">>(
    r.data,
    {
      branchId: r.branch_id,
      modelName: "",
      subjectArea: "general",
      learningModes: ["conceptual"],
      steps: [],
      currentStepIndex: 0,
      microCheckResults: [],
      updatedAt: r.updated_at,
    } as Omit<LearningSession, "id" | "startedAt">,
  );
  return {
    id: r.id,
    startedAt: r.created_at,
    ...data,
  };
}

// =====================================================
// Tutor Chat Messages（PLAN §9 / §19）
// =====================================================
interface TutorMessageRow {
  id: string;
  user_id: string;
  session_id: string;
  branch_id: string;
  step_id: string;
  role: string;
  content: string;
  cited_chunks: string;
  created_at: string;
}

export function listTutorMessages(
  userId: string,
  sessionId: string,
): TutorChatMessage[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM tutor_chat_messages
       WHERE user_id = ? AND session_id = ?
       ORDER BY created_at ASC`,
    )
    .all(userId, sessionId) as TutorMessageRow[];
  return rows.map(rowToTutorMessage);
}

export function insertTutorMessage(
  userId: string,
  msg: TutorChatMessage,
): void {
  getDb()
    .prepare(
      `INSERT INTO tutor_chat_messages
        (id, user_id, session_id, branch_id, step_id, role, content, cited_chunks, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      msg.id,
      userId,
      msg.sessionId,
      msg.branchId,
      msg.stepId,
      msg.role,
      msg.content,
      JSON.stringify(msg.citedChunks ?? []),
      msg.createdAt,
    );
}

function rowToTutorMessage(r: TutorMessageRow): TutorChatMessage {
  return {
    id: r.id,
    sessionId: r.session_id,
    branchId: r.branch_id,
    stepId: r.step_id,
    role: r.role as "user" | "assistant",
    content: r.content,
    citedChunks: parseJSON<TutorChatMessage["citedChunks"]>(
      r.cited_chunks,
      [],
    ),
    createdAt: r.created_at,
  };
}
