// =====================================================
// SQLite 持久化（plan §13 — 替换原内存 store）
//  - 嵌入式文件 DB（better-sqlite3），无需独立服务
//  - DB 文件：backend/data/app.db（首启自动创建）
//  - 全 schema 一次建全（含 users + user_id 列），
//    Phase A 用占位 dev 用户；Phase B 加 JWT 后无需改表
// =====================================================
import Database from "better-sqlite3";
import type { Database as DB } from "better-sqlite3";
import { mkdirSync } from "fs";
import { dirname, join } from "path";

const DB_PATH = join(process.cwd(), "data", "app.db");

let _db: DB | null = null;

/** 打开（或复用）DB 单例，建表 */
export function getDb(): DB {
  if (_db) return _db;
  mkdirSync(dirname(DB_PATH), { recursive: true });
  const db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  migrate(db);
  _db = db;
  return db;
}

/** 服务器启动时调用，确保 DB 就绪 */
export function initDatabase(): void {
  getDb();
}

function migrate(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id            TEXT PRIMARY KEY,
      username      TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at    TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS materials (
      id         TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title      TEXT NOT NULL,
      type       TEXT NOT NULL,
      raw_text   TEXT NOT NULL,
      chunks     TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_materials_user ON materials(user_id);

    CREATE TABLE IF NOT EXISTS thinking_maps (
      id          TEXT PRIMARY KEY,
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title       TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      branches    TEXT NOT NULL,
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_maps_user ON thinking_maps(user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS learner_profiles (
      id         TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      data       TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS answer_records (
      id              TEXT PRIMARY KEY,
      user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      quiz_session_id TEXT NOT NULL,
      question_id     TEXT NOT NULL,
      branch_id       TEXT NOT NULL,
      model_name      TEXT NOT NULL,
      question_type   TEXT NOT NULL,
      target_concepts TEXT NOT NULL,
      user_answer     TEXT NOT NULL,
      correct_answer  TEXT NOT NULL,
      score           INTEGER NOT NULL,
      total_points    INTEGER NOT NULL,
      scoring_reason  TEXT NOT NULL,
      detected_errors TEXT NOT NULL,
      created_at      TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_records_user ON answer_records(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_records_user_branch ON answer_records(user_id, branch_id);

    CREATE TABLE IF NOT EXISTS quiz_sessions (
      id         TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      branch_id  TEXT NOT NULL,
      model_name TEXT NOT NULL,
      plan_id    TEXT NOT NULL,
      questions  TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON quiz_sessions(user_id);

    -- Learning Session（PLAN §8 / §19）—— 整条 JSON blob，类似 learner_profiles
    CREATE TABLE IF NOT EXISTS learning_sessions (
      id         TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      branch_id  TEXT NOT NULL,
      data       TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_learning_user ON learning_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_learning_user_branch ON learning_sessions(user_id, branch_id);

    -- AI Tutor 聊天记录（PLAN §9 / §19）
    CREATE TABLE IF NOT EXISTS tutor_chat_messages (
      id         TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      branch_id  TEXT NOT NULL,
      step_id    TEXT NOT NULL,
      role       TEXT NOT NULL,
      content    TEXT NOT NULL,
      cited_chunks TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tutor_user_session ON tutor_chat_messages(user_id, session_id, created_at);
  `);

  // ---- 文件夹分类管理（多 map per user）的增量迁移 ----
  applyFolderMigrations(db);

  // ---- Materials 文件夹 ----
  applyMaterialFolderMigration(db);

  // ---- 文本型 PDF Reader ----
  applyPdfReaderMigrations(db);

  // ---- 文件夹学习顺序模块 ----
  applyLearningPathMigrations(db);
}

/** 探测列是否存在 */
function columnExists(db: DB, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return rows.some((r) => r.name === column);
}

/** 探测 thinking_maps.user_id 是否仍是 UNIQUE（老 schema） */
function mapsUserIdIsUnique(db: DB): boolean {
  const sql = db
    .prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='thinking_maps'`)
    .get() as { sql: string } | undefined;
  return !!sql && /user_id[^,]*UNIQUE/i.test(sql.sql);
}

function applyFolderMigrations(db: DB): void {
  // 1. 新建 map_folders 表
  db.exec(`
    CREATE TABLE IF NOT EXISTS map_folders (
      id           TEXT PRIMARY KEY,
      user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name         TEXT NOT NULL,
      subject_area TEXT NOT NULL DEFAULT 'general',
      sort_order   INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT NOT NULL,
      updated_at   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_folders_user ON map_folders(user_id, sort_order);
  `);

  // 2. thinking_maps 加 folder_id / subject_area 列
  if (!columnExists(db, "thinking_maps", "folder_id")) {
    db.exec(`ALTER TABLE thinking_maps ADD COLUMN folder_id TEXT`);
  }
  if (!columnExists(db, "thinking_maps", "subject_area")) {
    db.exec(
      `ALTER TABLE thinking_maps ADD COLUMN subject_area TEXT NOT NULL DEFAULT 'general'`,
    );
  }

  // 3. 去掉 thinking_maps.user_id 的 UNIQUE 约束（rebuild-table 模式）
  if (mapsUserIdIsUnique(db)) {
    db.exec(`
      ALTER TABLE thinking_maps RENAME TO thinking_maps_old;
      CREATE TABLE thinking_maps (
        id          TEXT PRIMARY KEY,
        user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title       TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        branches    TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL,
        folder_id   TEXT,
        subject_area TEXT NOT NULL DEFAULT 'general'
      );
      CREATE INDEX IF NOT EXISTS idx_maps_user ON thinking_maps(user_id, updated_at DESC);
      INSERT INTO thinking_maps (id, user_id, title, description, branches, created_at, updated_at, folder_id, subject_area)
        SELECT id, user_id, title, description, branches, created_at, updated_at, NULL, 'general' FROM thinking_maps_old;
      DROP TABLE thinking_maps_old;
    `);
  }

  // 4. quiz_sessions 加 map_id / folder_id
  if (!columnExists(db, "quiz_sessions", "map_id")) {
    db.exec(`ALTER TABLE quiz_sessions ADD COLUMN map_id TEXT NOT NULL DEFAULT ''`);
  }
  if (!columnExists(db, "quiz_sessions", "folder_id")) {
    db.exec(`ALTER TABLE quiz_sessions ADD COLUMN folder_id TEXT NOT NULL DEFAULT ''`);
  }

  // 5. answer_records 加 map_id / folder_id
  if (!columnExists(db, "answer_records", "map_id")) {
    db.exec(`ALTER TABLE answer_records ADD COLUMN map_id TEXT NOT NULL DEFAULT ''`);
  }
  if (!columnExists(db, "answer_records", "folder_id")) {
    db.exec(`ALTER TABLE answer_records ADD COLUMN folder_id TEXT NOT NULL DEFAULT ''`);
  }
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_records_user_folder ON answer_records(user_id, folder_id)`,
  );
}

/** Materials 文件夹：复用 map_folders 表，给 materials 加 folder_id */
function applyMaterialFolderMigration(db: DB): void {
  if (!columnExists(db, "materials", "folder_id")) {
    db.exec(`ALTER TABLE materials ADD COLUMN folder_id TEXT`);
  }
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_materials_folder ON materials(folder_id)`,
  );
}

function applyPdfReaderMigrations(db: DB): void {
  if (!columnExists(db, "materials", "reader_supported")) {
    db.exec(`ALTER TABLE materials ADD COLUMN reader_supported INTEGER NOT NULL DEFAULT 0`);
  }
  if (!columnExists(db, "materials", "source_filename")) {
    db.exec(`ALTER TABLE materials ADD COLUMN source_filename TEXT`);
  }
  if (!columnExists(db, "materials", "source_size")) {
    db.exec(`ALTER TABLE materials ADD COLUMN source_size INTEGER`);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS pdf_reader_items (
      id            TEXT PRIMARY KEY,
      user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      material_id   TEXT NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
      kind          TEXT NOT NULL CHECK(kind IN ('annotation', 'translation')),
      selected_text TEXT NOT NULL,
      translation   TEXT,
      page_number   INTEGER NOT NULL,
      rects         TEXT NOT NULL DEFAULT '[]',
      typography    TEXT NOT NULL DEFAULT '{}',
      color         TEXT NOT NULL DEFAULT '#f59e0b',
      source_hash   TEXT,
      created_at    TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pdf_reader_items_material
      ON pdf_reader_items(user_id, material_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_pdf_reader_translation_hash
      ON pdf_reader_items(user_id, material_id, source_hash);
  `);
  const readerColumns = db.prepare("PRAGMA table_info(pdf_reader_items)").all() as { name: string }[];
  if (!readerColumns.some(column => column.name === "target_language")) {
    db.exec("ALTER TABLE pdf_reader_items ADD COLUMN target_language TEXT");
  }

}

/** 文件夹学习顺序：一个文件夹一条记录，data 存 JSON */
function applyLearningPathMigrations(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS folder_learning_paths (
      folder_id  TEXT PRIMARY KEY,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      data       TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_learning_path_user ON folder_learning_paths(user_id);
  `);
}
