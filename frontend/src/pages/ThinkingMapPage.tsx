import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import type {
  ExamFocus,
  FolderLearningPath,
  LearningSessionSummary,
  MapBranch,
  MapFolder,
  MapMode,
  ThinkingMap,
} from "../types";
import { Icon, PageHeader, Alert, Spinner, ProgressIndicator } from "../components/ui";
import ExamFocusEditor from "../components/ExamFocusEditor";
import type { JobProgress } from "../types";

const MAP_JOB_KEY = "mapGenerationJobId";
const ACTIVE_FOLDER_KEY = "tmActiveFolder";
const POLL_INTERVAL_MS = 2000;

type FolderFilter = "all" | "__none__" | string; // "all" | 未分类 | folder.id

export default function ThinkingMapPage() {
  const navigate = useNavigate();

  const [folders, setFolders] = useState<MapFolder[]>([]);
  const [maps, setMaps] = useState<ThinkingMap[]>([]);
  const [activeFolder, setActiveFolder] = useState<FolderFilter>(
    () => (sessionStorage.getItem(ACTIVE_FOLDER_KEY) as FolderFilter) || "all",
  );
  const [selectedMapId, setSelectedMapId] = useState<string | null>(null);

  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);

  const [generating, setGenerating] = useState(false);
  const [genFolderId, setGenFolderId] = useState<string>("");
  const [genMsg, setGenMsg] = useState<string | null>(null);
  const [genError, setGenError] = useState(false);
  const [genProgress, setGenProgress] = useState<JobProgress | null>(null);

  // ---- 期末考试模式 ----
  const [genMode, setGenMode] = useState<MapMode>("thinking");
  const [examFocus, setExamFocus] = useState<ExamFocus>({
    outline: "",
    questionTypes: [
      { type: "choice", count: 3 },
      { type: "short_answer", count: 2 },
      { type: "analysis", count: 2 },
      { type: "calculation", count: 2 },
    ],
  });

  const [learnHistory, setLearnHistory] = useState<LearningSessionSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ---- 学习顺序（文件夹级）----
  const isRealFolder =
    activeFolder !== "all" && activeFolder !== "__none__";
  const [learningPath, setLearningPath] = useState<FolderLearningPath | null>(
    null,
  );
  const [pathBusy, setPathBusy] = useState(false);
  const [pathError, setPathError] = useState<string | null>(null);

  const reloadLearningPath = useCallback(async (folderId: string) => {
    try {
      const { path } = await api.getFolderLearningPath(folderId);
      setLearningPath(path);
      setPathError(null);
    } catch (e) {
      setPathError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const handleGeneratePath = async () => {
    if (!isRealFolder) return;
    setPathBusy(true);
    setPathError(null);
    try {
      const { path } = await api.generateFolderLearningPath(activeFolder);
      setLearningPath(path);
    } catch (e) {
      setPathError(e instanceof Error ? e.message : String(e));
    } finally {
      setPathBusy(false);
    }
  };

  // 切换文件夹时加载已有学习顺序
  useEffect(() => {
    setLearningPath(null);
    setPathError(null);
    if (isRealFolder) {
      void reloadLearningPath(activeFolder);
    }
  }, [activeFolder, isRealFolder, reloadLearningPath]);

  // ---- data loaders ----
  const reloadFolders = useCallback(async () => {
    try {
      setFolders(await api.listFolders());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const reloadMaps = useCallback(async () => {
    try {
      const list =
        activeFolder === "all"
          ? await api.listMaps()
          : await api.listMaps(activeFolder);
      setMaps(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setMaps([]);
    }
  }, [activeFolder]);

  const reloadLearnHistory = useCallback(async () => {
    try {
      setLearnHistory(await api.listLearningSessions());
    } catch {
      setLearnHistory([]);
    }
  }, []);

  useEffect(() => {
    void reloadFolders();
    void reloadLearnHistory();
  }, [reloadFolders, reloadLearnHistory]);

  useEffect(() => {
    void reloadMaps();
    setSelectedMapId(null);
  }, [reloadMaps]);

  // 未分类计数（"all" 视图下用 maps 里 folderId 为空的数量；非 all 视图直接是 maps.length）
  const uncategorizedCount = useMemo(
    () => maps.filter((m) => !m.folderId).length,
    [maps],
  );

  // ---- folder actions ----
  const switchFolder = (f: FolderFilter) => {
    setActiveFolder(f);
    sessionStorage.setItem(ACTIVE_FOLDER_KEY, f);
  };

  const handleCreateFolder = async () => {
    const name = window.prompt("新建文件夹名称（如：高等数学、有机化学）");
    if (!name || !name.trim()) return;
    try {
      const created = await api.createFolder(name.trim());
      await reloadFolders();
      switchFolder(created.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleRenameFolder = async (f: MapFolder) => {
    const name = window.prompt("重命名文件夹", f.name);
    if (!name || !name.trim() || name.trim() === f.name) return;
    try {
      await api.renameFolder(f.id, name.trim());
      await reloadFolders();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDeleteFolder = async (f: MapFolder) => {
    if (
      !window.confirm(
        `删除文件夹「${f.name}」？内部 ${f.mapCount} 份 Map 会移到「未分类」，不会删除。`,
      )
    )
      return;
    try {
      await api.deleteFolder(f.id);
      await reloadFolders();
      if (activeFolder === f.id) switchFolder("all");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // ---- map actions ----
  const openMap = (m: ThinkingMap) => {
    setSelectedMapId(m.id);
    setSelectedBranchId(null);
    setExpanded({});
  };

  const handleDeleteMap = async (m: ThinkingMap) => {
    if (
      !window.confirm(
        `删除 Map「${m.title}」？其下 ${m.branches.length} 个分支与相关 Quiz 追溯将失效。`,
      )
    )
      return;
    try {
      await api.deleteMap(m.id);
      if (selectedMapId === m.id) setSelectedMapId(null);
      await reloadMaps();
      await reloadFolders();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleMoveMap = async (m: ThinkingMap) => {
    const opts = [
      { id: "__none__", name: "未分类" },
      ...folders.map((f) => ({ id: f.id, name: f.name })),
    ];
    const lines = opts.map((o, i) => `${i + 1}. ${o.name}`).join("\n");
    const pick = window.prompt(`移动 Map「${m.title}」到：\n${lines}\n\n输入序号`, "1");
    if (!pick) return;
    const idx = parseInt(pick, 10) - 1;
    if (isNaN(idx) || idx < 0 || idx >= opts.length) return;
    const target = opts[idx];
    try {
      await api.patchMap(m.id, {
        folderId: target.id === "__none__" ? null : target.id,
      });
      await reloadMaps();
      await reloadFolders();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // ---- generation ----
  const stopPolling = useCallback(() => {
    if (pollTimer.current) {
      clearTimeout(pollTimer.current);
      pollTimer.current = null;
    }
  }, []);

  const pollJob = useCallback(
    async (jobId: string) => {
      try {
        const job = await api.getMapJob(jobId);
        if (job.progress) setGenProgress(job.progress);
        if (job.status === "done") {
          sessionStorage.removeItem(MAP_JOB_KEY);
          setGenProgress(null);
          setGenMsg(
            job.note ?? "已通过 LLM 生成新的 Thinking Map，已加入当前文件夹。",
          );
          setGenError(false);
          setGenerating(false);
          await reloadMaps();
          await reloadFolders();
          return;
        }
        if (job.status === "error") {
          sessionStorage.removeItem(MAP_JOB_KEY);
          setGenProgress(null);
          setGenMsg(`生成失败：${job.error ?? "未知错误"}`);
          setGenError(true);
          setGenerating(false);
          return;
        }
        pollTimer.current = setTimeout(() => void pollJob(jobId), POLL_INTERVAL_MS);
      } catch (e) {
        sessionStorage.removeItem(MAP_JOB_KEY);
        setGenProgress(null);
        setGenMsg(`轮询失败：${e instanceof Error ? e.message : String(e)}`);
        setGenError(true);
        setGenerating(false);
      }
    },
    [reloadMaps, reloadFolders],
  );

  const handleGenerate = async () => {
    const folderId =
      genFolderId ||
      (activeFolder !== "all" && activeFolder !== "__none__"
        ? activeFolder
        : "");
    if (!folderId) {
      setGenMsg("请先选择一个目标文件夹（或在左侧新建一个）。");
      setGenError(true);
      return;
    }
    if (genMode === "exam" && !examFocus.outline.trim()) {
      setGenMsg("期末考试模式必须提供非空的考点大纲（outline）。");
      setGenError(true);
      return;
    }
    setGenerating(true);
    setGenMsg(null);
    setGenError(false);
    setGenProgress({ stage: "排队中…" });
    setBusy(true);
    try {
      // 按目标文件夹加载材料，只用本文件夹的材料生成 Map
      const folderMats = await api.listMaterials(folderId);
      const materialIds = folderMats.map((m) => m.id);
      if (materialIds.length === 0) {
        setGenMsg("目标文件夹中没有课程资料，请先在 Materials 页面上传。");
        setGenError(true);
        setGenerating(false);
        return;
      }
      const res = await api.startMapGeneration(materialIds, {
        targetBranchCount: 8,
        folderId,
        mode: genMode,
        ...(genMode === "exam" ? { examFocus } : {}),
      });
      sessionStorage.setItem(MAP_JOB_KEY, res.jobId);
      await pollJob(res.jobId);
    } catch (e) {
      setGenMsg(`启动失败：${e instanceof Error ? e.message : String(e)}`);
      setGenError(true);
      setGenerating(false);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const jobId = sessionStorage.getItem(MAP_JOB_KEY);
    if (jobId) {
      setGenerating(true);
      void pollJob(jobId);
    }
    return () => stopPolling();
  }, [pollJob, stopPolling]);

  // ---- branch actions ----
  const toggle = (id: string) => setExpanded((p) => ({ ...p, [id]: !p[id] }));
  const handleSelect = (b: MapBranch) => {
    setSelectedBranchId(b.id);
    sessionStorage.setItem("selectedBranchId", b.id);
  };
  const handleStartLearning = (b: MapBranch) => {
    handleSelect(b);
    sessionStorage.removeItem("learningSessionId");
    sessionStorage.removeItem("learningRecommendedQuizSetup");
    navigate(`/learn/${b.id}`);
  };
  const handleDirectQuiz = (b: MapBranch) => {
    handleSelect(b);
    sessionStorage.removeItem("learningSessionId");
    sessionStorage.removeItem("learningRecommendedQuizSetup");
    navigate("/quiz-setup");
  };
  const handleResumeLearning = (s: LearningSessionSummary) => {
    sessionStorage.setItem("learningSessionId", s.id);
    sessionStorage.setItem("selectedBranchId", s.branchId);
    navigate(`/learn/${s.branchId}`);
  };
  const handleDeleteLearningSession = async (s: LearningSessionSummary) => {
    if (
      !window.confirm(
        `删除该历史学习模块？（分支：${s.branchId}，${s.stepsCount} 步）此操作不可撤销。`,
      )
    )
      return;
    try {
      await api.deleteLearningSession(s.id);
      // 若删的是当前 sessionStorage 里指向的 session，清掉以免串台
      if (sessionStorage.getItem("learningSessionId") === s.id) {
        sessionStorage.removeItem("learningSessionId");
      }
      await reloadLearnHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // ---- derived ----
  const selectedMap = useMemo(
    () => maps.find((m) => m.id === selectedMapId) ?? null,
    [maps, selectedMapId],
  );
  // 当选中 map 不在当前文件夹列表（例如切换文件夹后），退回列表视图
  useEffect(() => {
    if (selectedMapId && !selectedMap) setSelectedMapId(null);
  }, [selectedMapId, selectedMap]);

  const branches = selectedMap?.branches ?? [];
  const selectedBranch = selectedBranchId
    ? branches.find((b) => b.id === selectedBranchId)
    : null;

  const folderName =
    activeFolder === "all"
      ? "全部"
      : activeFolder === "__none__"
        ? "未分类"
        : folders.find((f) => f.id === activeFolder)?.name ?? "—";

  // branchId → 展示信息（供学习顺序模块映射 stage 内的 branchId）
  const branchLookup = useMemo(() => {
    const m = new Map<
      string,
      { modelName: string; mapTitle: string; coreQuestion: string }
    >();
    for (const map of maps) {
      for (const b of map.branches) {
        m.set(b.id, {
          modelName: b.modelName,
          mapTitle: map.title,
          coreQuestion: b.coreQuestion,
        });
      }
    }
    return m;
  }, [maps]);

  return (
    <div>
      <PageHeader
        title="Thinking Map"
        subtitle="按学科文件夹管理你的思维模型 · 一个文件夹可装多份 Map"
        actions={
          selectedMap ? (
            <button
              className="secondary"
              onClick={() => setSelectedMapId(null)}
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <Icon name="chevron-left" size={14} /> 返回 Map 列表
            </button>
          ) : (
            <button
              className="secondary"
              disabled={!selectedBranchId}
              onClick={() => navigate("/quiz-setup")}
              style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              <Icon name="edit" size={16} /> 直接出题
            </button>
          )
        }
      />

      {error && (
        <div className="row" style={{ alignItems: "center", gap: 8 }}>
          <Alert tone="danger">{error}</Alert>
          <button className="secondary" onClick={() => setError(null)}>
            关闭
          </button>
        </div>
      )}

      <div className="tm-layout">
        {/* 左：文件夹列表 */}
        <aside className="tm-folders" aria-label="文件夹列表">
          <div className="row" style={{ justifyContent: "space-between", padding: "0 4px 8px" }}>
            <strong style={{ fontSize: 13 }}>文件夹</strong>
            <button
              className="secondary"
              onClick={handleCreateFolder}
              style={{ fontSize: 12, padding: "4px 8px", display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              <Icon name="plus" size={12} /> 新建
            </button>
          </div>
          <FolderRow
            label="全部"
            count={folders.reduce((s, f) => s + f.mapCount, 0) + uncategorizedCount}
            active={activeFolder === "all"}
            onClick={() => switchFolder("all")}
          />
          {folders.map((f) => (
            <FolderRow
              key={f.id}
              label={f.name}
              count={f.mapCount}
              active={activeFolder === f.id}
              onClick={() => switchFolder(f.id)}
              onRename={() => handleRenameFolder(f)}
              onDelete={() => handleDeleteFolder(f)}
            />
          ))}
          <FolderRow
            label="未分类"
            count={uncategorizedCount}
            active={activeFolder === "__none__"}
            onClick={() => switchFolder("__none__")}
            muted
          />
        </aside>

        {/* 右：内容区 */}
        <section className="tm-content">
          {selectedMap ? (
            <>
              <Breadcrumb
                items={[
                  { label: folderName, onClick: () => setSelectedMapId(null) },
                  { label: selectedMap.title },
                ]}
              />
              <div className="summary-grid">
                <div className="stat">
                  <div className="label">Map 标题</div>
                  <div className="value" style={{ fontSize: 14, paddingTop: 6 }}>
                    {selectedMap.title}
                  </div>
                </div>
                <div className="stat">
                  <div className="label">分支总数</div>
                  <div className="value">{branches.length}</div>
                </div>
                <div className="stat">
                  <div className="label">已选分支</div>
                  <div className="value" style={{ fontSize: 14, paddingTop: 6 }}>
                    {selectedBranch?.modelName ?? "—"}
                  </div>
                </div>
              </div>

              {branches.map((b) => (
                <BranchCard
                  key={b.id}
                  branch={b}
                  selected={selectedBranchId === b.id}
                  expanded={!!expanded[b.id]}
                  onToggle={() => toggle(b.id)}
                  onSelect={() => handleSelect(b)}
                  onLearn={() => handleStartLearning(b)}
                  onQuiz={() => handleDirectQuiz(b)}
                />
              ))}

              {selectedBranchId && (
                <div className="alert info" style={{ marginTop: 8 }}>
                  已选择分支，默认推荐先学习再 Quiz。
                </div>
              )}

              <LearnHistorySection
                sessions={learnHistory.filter((s) =>
                  branches.some((b) => b.id === s.branchId),
                )}
                branches={branches}
                onResume={handleResumeLearning}
                onDelete={handleDeleteLearningSession}
                onRefresh={() => void reloadLearnHistory()}
              />
            </>
          ) : (
            <>
              <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
                  <Icon name="map" size={16} /> {folderName}
                  <span className="tag">{maps.length} 份 Map</span>
                </h3>
              </div>

              {/* 生成新 Map */}
              <div className="card" style={{ marginTop: 12 }}>
                <h4 style={{ margin: "0 0 4px", display: "flex", alignItems: "center", gap: 8 }}>
                  <Icon name="sparkles" size={15} /> 从 Materials 生成新 Map
                </h4>
                <p className="muted" style={{ margin: "0 0 8px", fontSize: 13 }}>
                  调用 GLM 从已上传 Materials 抽取思维模型，放入指定文件夹。无 BIGMODEL_API_KEY 时返回 mock。
                </p>

                {/* Mode 切换器 */}
                <div
                  className="row"
                  style={{
                    gap: 8,
                    flexWrap: "wrap",
                    marginBottom: 8,
                    alignItems: "center",
                  }}
                >
                  <span className="muted" style={{ fontSize: 13 }}>
                    生成模式：
                  </span>
                  <div className="row" style={{ gap: 4 }}>
                    <button
                      className={genMode === "thinking" ? "" : "secondary"}
                      onClick={() => setGenMode("thinking")}
                      style={{
                        fontSize: 13,
                        padding: "6px 12px",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                      }}
                      title="从资料中提炼核心思维模型"
                    >
                      <Icon name="brain" size={13} /> 思维模型模式
                    </button>
                    <button
                      className={genMode === "exam" ? "" : "secondary"}
                      onClick={() => setGenMode("exam")}
                      style={{
                        fontSize: 13,
                        padding: "6px 12px",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                      }}
                      title="围绕用户给的考点构建考前复习地图"
                    >
                      <Icon name="edit" size={13} /> 期末考试知识模型模式
                    </button>
                  </div>
                </div>

                {/* exam 模式专属：重点考点与考试题型 */}
                {genMode === "exam" && (
                  <ExamFocusEditor
                    value={examFocus}
                    onChange={setExamFocus}
                    folderId={genFolderId || (activeFolder !== "all" && activeFolder !== "__none__" ? activeFolder : undefined)}
                  />
                )}

                <div className="row" style={{ alignItems: "center", flexWrap: "wrap", marginTop: 10 }}>
                  <label className="muted" style={{ fontSize: 13 }}>目标文件夹：</label>
                  <select
                    value={genFolderId || (activeFolder !== "all" ? activeFolder : "")}
                    onChange={(e) => setGenFolderId(e.target.value)}
                    style={{ width: "auto" }}
                  >
                    <option value="" disabled>
                      选择文件夹…
                    </option>
                    <option value="__none__">未分类</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={handleGenerate}
                    disabled={
                      generating ||
                      busy ||
                      (genMode === "exam" && !examFocus.outline.trim())
                    }
                    style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
                  >
                    {generating ? (
                      <>
                        <Spinner label="生成中" />{" "}
                        {genMode === "exam" ? "黑狗构建考试地图中…" : "LLM 抽取中…"}
                      </>
                    ) : (
                      <>
                        <Icon name="refresh" size={15} />{" "}
                        {genMode === "exam"
                          ? "生成期末考试 Map"
                          : "生成 Thinking Map"}
                      </>
                    )}
                  </button>
                  {genMsg &&
                    (genError ? (
                      <Alert tone="danger">{genMsg}</Alert>
                    ) : (
                      <span className="tag success">{genMsg}</span>
                    ))}
                </div>
                {generating && genProgress && (
                  <div style={{ marginTop: 10 }}>
                    <ProgressIndicator progress={genProgress} label="Map 生成进度" />
                  </div>
                )}
              </div>

              {/* Map 卡片列表 */}
              {maps.length === 0 ? (
                <div className="empty" style={{ marginTop: 16 }}>
                  <div className="empty-title">该文件夹还没有 Thinking Map</div>
                  <div className="empty-hint">
                    点击上方「生成 Thinking Map」从课程资料抽取，或切换到其它文件夹。
                  </div>
                </div>
              ) : (
                <div className="tm-map-grid">
                  {maps.map((m) => (
                    <MapCard
                      key={m.id}
                      map={m}
                      folderName={
                        folders.find((f) => f.id === m.folderId)?.name ?? "未分类"
                      }
                      onOpen={() => openMap(m)}
                      onMove={() => handleMoveMap(m)}
                      onDelete={() => handleDeleteMap(m)}
                    />
                  ))}
                </div>
              )}

              {/* 文件夹学习顺序（仅真实文件夹、有分支时显示）*/}
              {isRealFolder && (
                <LearningPathSection
                  folderName={folderName}
                  path={learningPath}
                  branchLookup={branchLookup}
                  busy={pathBusy}
                  error={pathError}
                  onGenerate={handleGeneratePath}
                />
              )}

              {/* 全部学习历史（不分 map） */}
              <LearnHistorySection
                sessions={learnHistory}
                branches={maps.flatMap((m) => m.branches)}
                onResume={handleResumeLearning}
                onDelete={handleDeleteLearningSession}
                onRefresh={() => void reloadLearnHistory()}
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}

// =====================================================
// 子组件
// =====================================================

function FolderRow({
  label,
  count,
  active,
  onClick,
  onRename,
  onDelete,
  muted,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
  onRename?: () => void;
  onDelete?: () => void;
  muted?: boolean;
}) {
  return (
    <div
      className={`tm-folder-row${active ? " active" : ""}${muted ? " muted" : ""}`}
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
    >
      <Icon name="folder" size={15} />
      <span className="tm-folder-name">{label}</span>
      <span className="tm-folder-count">{count}</span>
      {(onRename || onDelete) && (
        <span className="tm-folder-actions" onClick={(e) => e.stopPropagation()}>
          {onRename && (
            <button
              className="icon-btn"
              title="重命名"
              onClick={onRename}
              aria-label={`重命名 ${label}`}
            >
              <Icon name="edit" size={12} />
            </button>
          )}
          {onDelete && (
            <button
              className="icon-btn"
              title="删除文件夹"
              onClick={onDelete}
              aria-label={`删除文件夹 ${label}`}
            >
              <Icon name="trash" size={12} />
            </button>
          )}
        </span>
      )}
    </div>
  );
}

function Breadcrumb({
  items,
}: {
  items: { label: string; onClick?: () => void }[];
}) {
  return (
    <div className="tm-breadcrumb">
      {items.map((it, i) => (
        <span key={i} className="tm-crumb">
          {it.onClick ? (
            <button className="link-btn" onClick={it.onClick}>
              {it.label}
            </button>
          ) : (
            <strong>{it.label}</strong>
          )}
          {i < items.length - 1 && <span className="muted"> › </span>}
        </span>
      ))}
    </div>
  );
}

function MapCard({
  map,
  folderName,
  onOpen,
  onMove,
  onDelete,
}: {
  map: ThinkingMap;
  folderName: string;
  onOpen: () => void;
  onMove: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="card tm-map-card">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
        <div style={{ minWidth: 0, flex: 1 }}>
          <h4 style={{ margin: 0, display: "flex", alignItems: "center", gap: 6 }}>
            <Icon name="map" size={14} /> {map.title}
          </h4>
          <div className="meta muted" style={{ marginTop: 4 }}>
            <span className="tag">{folderName}</span>
            <span className="tag">{map.branches.length} 分支</span>
            {map.subjectArea && <span className="tag">{map.subjectArea}</span>}
            {map.mode === "exam" && (
              <span
                className="tag"
                style={{ color: "var(--accent-hover)", fontWeight: 600 }}
                title="期末考试模式：围绕用户考点构建"
              >
                期末考试模式
              </span>
            )}
          </div>
          {map.description && (
            <p className="muted" style={{ margin: "6px 0 0", fontSize: 13, lineHeight: 1.5 }}>
              {map.description.slice(0, 120)}
              {map.description.length > 120 ? "…" : ""}
            </p>
          )}
        </div>
      </div>
      <div className="row" style={{ marginTop: 10, flexWrap: "wrap" }}>
        <button onClick={onOpen} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Icon name="chevron-right" size={14} /> 打开
        </button>
        <button className="secondary" onClick={onMove} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <Icon name="folder" size={13} /> 移动到…
        </button>
        <button
          className="secondary"
          onClick={onDelete}
          style={{ display: "inline-flex", alignItems: "center", gap: 6, marginLeft: "auto" }}
          aria-label="删除 Map"
        >
          <Icon name="trash" size={13} /> 删除
        </button>
      </div>
    </div>
  );
}

function BranchCard({
  branch: b,
  selected,
  expanded,
  onToggle,
  onSelect,
  onLearn,
  onQuiz,
}: {
  branch: MapBranch;
  selected: boolean;
  expanded: boolean;
  onToggle: () => void;
  onSelect: () => void;
  onLearn: () => void;
  onQuiz: () => void;
}) {
  return (
    <div className={`card${selected ? " tone-accent" : ""}`}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <h3
          style={{ cursor: "pointer", margin: 0, display: "flex", alignItems: "center", gap: 8 }}
          onClick={onToggle}
        >
          <Icon name={expanded ? "chevron-down" : "chevron-right"} size={16} />
          {b.modelName}
        </h3>
        <div className="row">
          <button className="secondary" onClick={onToggle} aria-expanded={expanded}>
            {expanded ? "收起" : "展开"}
          </button>
          <button className="secondary" onClick={onSelect}>
            {selected ? (
              <>
                <Icon name="check" size={14} /> 已选择
              </>
            ) : (
              "选择此分支"
            )}
          </button>
          <button
            onClick={onLearn}
            title="进入该模型的逐步学习页面"
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <Icon name="book" size={14} /> 开始学习
          </button>
          <button
            className="secondary"
            onClick={onQuiz}
            title="跳过学习，直接进入 Quiz Setup"
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <Icon name="edit" size={14} /> 直接出题
          </button>
        </div>
      </div>
      <div className="meta">{b.coreQuestion}</div>

      {expanded && (
        <div style={{ marginTop: 8 }}>
          {b.examPoints && b.examPoints.trim() && (
            <div style={{ marginTop: 4, marginBottom: 8 }}>
              <strong>本模块考点大纲片段：</strong>
              <pre
                style={{
                  marginTop: 4,
                  padding: 10,
                  background: "var(--bg-elevated, rgba(0,0,0,0.03))",
                  borderRadius: 6,
                  fontSize: 12,
                  lineHeight: 1.5,
                  fontFamily: "ui-monospace, Menlo, Consolas, monospace",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  maxHeight: 400,
                  overflow: "auto",
                }}
              >
                {b.examPoints}
              </pre>
            </div>
          )}
          <p>
            <strong>模型解释：</strong>
            {b.modelSummary}
          </p>
          <p>
            <strong>前置知识：</strong>
            {b.prerequisites.join("、")}
          </p>
          <p>
            <strong>核心知识点：</strong>
            {b.coreConcepts.map((c) => (
              <span key={c} className="tag">
                {c}
              </span>
            ))}
          </p>
          <p>
            <strong>常见误区：</strong>
          </p>
          <ul className="clean">
            {b.commonMisconceptions.map((m, i) => (
              <li key={i}>
                <Icon
                  name="alert"
                  size={13}
                  style={{ color: "var(--warn)", verticalAlign: -2, marginRight: 4 }}
                />
                {m}
              </li>
            ))}
          </ul>
          <p>
            <strong>题型策略 / 难度：</strong>
            {b.questionTypes.map((q) => (
              <span key={q} className={`tag ${q}`}>
                {q}
              </span>
            ))}
            {b.difficultyLadder.map((d) => (
              <span key={d} className={`tag ${d}`}>
                {d}
              </span>
            ))}
          </p>
          {b.evidenceSources.length > 0 && (
            <p className="muted">
              <strong>资料依据：</strong>
              {b.evidenceSources
                .map((e) => `${e.title} §${e.section ?? ""}`)
                .join("；")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function LearnHistorySection({
  sessions,
  branches,
  onResume,
  onDelete,
  onRefresh,
}: {
  sessions: LearningSessionSummary[];
  branches: MapBranch[];
  onResume: (s: LearningSessionSummary) => void;
  onDelete: (s: LearningSessionSummary) => void;
  onRefresh: () => void;
}) {
  if (sessions.length === 0) return null;

  const branchOrder = new Map(branches.map((b, i) => [b.id, i]));
  const groups = new Map<string, LearningSessionSummary[]>();
  for (const s of sessions) {
    const arr = groups.get(s.branchId) ?? [];
    arr.push(s);
    groups.set(s.branchId, arr);
  }
  const groupEntries = Array.from(groups.entries()).sort((a, b) => {
    const ia = branchOrder.get(a[0]) ?? 9999;
    const ib = branchOrder.get(b[0]) ?? 9999;
    return ia - ib;
  });

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <Icon name="history" size={16} /> 历史生成的学习模块（{sessions.length}）
        </h3>
        <button
          className="secondary"
          onClick={onRefresh}
          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          aria-label="刷新历史"
        >
          <Icon name="refresh" size={14} /> 刷新
        </button>
      </div>
      <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>
        点击可恢复已生成的 Learning Session，无需重新调用 LLM。
      </p>

      {groupEntries.map(([branchId, list]) => {
        const branch = branches.find((b) => b.id === branchId);
        const name = branch?.modelName ?? `分支 ${branchId}`;
        return (
          <div key={branchId} style={{ marginTop: 14 }}>
            <h4
              style={{
                margin: "0 0 8px",
                fontSize: 14,
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <Icon name="map" size={14} style={{ color: "var(--muted)" }} /> {name}
            </h4>
            <ul className="clean">
              {list.map((s) => {
                const pct =
                  s.stepsCount > 0
                    ? Math.round(((s.currentStepIndex + 1) / s.stepsCount) * 100)
                    : 0;
                return (
                  <li
                    key={s.id}
                    style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}
                  >
                    <span className="muted mono" style={{ fontSize: 11 }}>
                      {formatDate(s.startedAt)}
                    </span>
                    <span className="tag">{s.subjectArea}</span>
                    {s.learningModes.slice(0, 2).map((m) => (
                      <span key={m} className={`tag ${m}`}>
                        {m}
                      </span>
                    ))}
                    <span className="muted" style={{ fontSize: 12 }}>
                      步骤 {s.currentStepIndex + 1}/{s.stepsCount}（{pct}%）
                    </span>
                    {s.microCheckDone && (
                      <span className="tag success">✓ 检测</span>
                    )}
                    {s.completedAt && (
                      <span className="tag" style={{ color: "var(--accent-hover)" }}>
                        已完成
                      </span>
                    )}
                    <button
                      className="secondary"
                      style={{ marginLeft: "auto" }}
                      onClick={() => onResume(s)}
                    >
                      恢复学习 →
                    </button>
                    <button
                      className="secondary"
                      onClick={() => onDelete(s)}
                      title="删除该学习模块"
                      style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                      aria-label={`删除学习模块 ${s.id}`}
                    >
                      <Icon name="trash" size={13} /> 删除
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return iso;
  }
}

// =====================================================
// 文件夹学习顺序模块
// =====================================================
function LearningPathSection({
  folderName,
  path,
  branchLookup,
  busy,
  error,
  onGenerate,
}: {
  folderName: string;
  path: FolderLearningPath | null;
  branchLookup: Map<
    string,
    { modelName: string; mapTitle: string; coreQuestion: string }
  >;
  busy: boolean;
  error: string | null;
  onGenerate: () => void;
}) {
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
          <Icon name="map" size={16} /> {folderName} · 推荐学习顺序
        </h3>
        <button
          className="secondary"
          onClick={onGenerate}
          disabled={busy}
          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          title={path ? "重新生成（覆盖现有顺序）" : "调用 Black Dog 编排学习路径"}
        >
          {busy ? (
            <>
              <Spinner label="生成中" /> 黑狗编排中…
            </>
          ) : (
            <>
              <Icon name="sparkles" size={14} /> {path ? "重新生成" : "生成学习顺序"}
            </>
          )}
        </button>
      </div>

      {error && (
        <div style={{ marginTop: 10 }}>
          <Alert tone="danger">{error}</Alert>
        </div>
      )}

      {!path && !busy && !error && (
        <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
          还没有学习顺序。点击「生成学习顺序」，Black Dog 会根据思维模型之间的依赖关系和难度，把它们编排成由浅入深的阶段（同阶段的模型可以并行学）。
        </p>
      )}

      {path && (
        <div style={{ marginTop: 12 }}>
          {path.rationale && (
            <p className="muted" style={{ fontSize: 13, margin: "0 0 10px" }}>
              <strong>编排思路：</strong>
              {path.rationale}
            </p>
          )}
          <div className="learning-path-stages">
            {path.stages.map((s, idx) => {
              const isParallel = s.branchIds.length > 1;
              return (
                <div key={s.stage} className="learning-path-stage">
                  <div className="learning-path-stage-head">
                    <span className="learning-path-stage-num">{s.stage}</span>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {isParallel ? `${s.branchIds.length} 个模型可并行` : "单模型"}
                    </span>
                  </div>
                  <ul className="clean" style={{ margin: "6px 0 0", padding: 0 }}>
                    {s.branchIds.map((bid) => {
                      const info = branchLookup.get(bid);
                      return (
                        <li
                          key={bid}
                          className="learning-path-branch"
                          title={info?.coreQuestion}
                        >
                          <strong>{info?.modelName ?? bid}</strong>
                          {info && (
                            <span className="muted" style={{ fontSize: 11, marginLeft: 6 }}>
                              ({info.mapTitle})
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {s.note && (
                    <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>
                      {s.note}
                    </p>
                  )}
                  {idx < path.stages.length - 1 && (
                    <div className="learning-path-arrow" aria-hidden>
                      ↓
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
