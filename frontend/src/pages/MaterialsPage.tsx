import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppStore } from "../store/AppStore";
import { api } from "../api/client";
import type { MapFolder, Material } from "../types";
import { Icon, PageHeader, EmptyState, Alert, Spinner } from "../components/ui";

const SUPPORTED_EXTS = [
  ".txt", ".md", ".markdown",
  ".pptx", ".docx", ".doc",
  ".xlsx",
  ".pdf",
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tiff", ".tif",
];

interface UploadItem {
  filename: string;
  status: "pending" | "uploading" | "done" | "error";
  message?: string;
  chars?: number;
}

type FolderFilter = "all" | "__none__" | string;

export default function MaterialsPage() {
  const {
    materials,
    materialsLoading,
    materialsError,
    addMaterial,
    uploadMaterial,
    deleteMaterial,
    moveMaterial,
    reloadMaterials,
  } = useAppStore();
  const navigate = useNavigate();

  // ---- folder state ----
  const [activeFolder, setActiveFolder] = useState<FolderFilter>("all");
  const [folders, setFolders] = useState<MapFolder[]>([]);
  const [folderError, setFolderError] = useState<string | null>(null);

  // ---- material form ----
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [preview, setPreview] = useState<Material | null>(null);
  const [busy, setBusy] = useState(false);

  // ---- upload state ----
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLDetailsElement>(null);

  // ---- folder ops ----
  const reloadFolders = useCallback(async () => {
    try {
      setFolders(await api.listFolders());
      setFolderError(null);
    } catch (e) {
      setFolderError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => { void reloadFolders(); }, [reloadFolders]);

  // reload materials when folder changes
  useEffect(() => {
    void reloadMaterials(activeFolder === "all" ? undefined : activeFolder);
  }, [activeFolder, reloadMaterials]);

  const folderIdForUpload = activeFolder === "all" || activeFolder === "__none__" ? null : activeFolder;

  const handleCreateFolder = async () => {
    const name = window.prompt("新建文件夹名称（如：算法设计与分析）");
    if (!name || !name.trim()) return;
    try {
      const created = await api.createFolder(name.trim());
      await reloadFolders();
      setActiveFolder(created.id);
    } catch (e) {
      setFolderError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleRenameFolder = async (f: MapFolder) => {
    const name = window.prompt("重命名文件夹", f.name);
    if (!name || !name.trim() || name.trim() === f.name) return;
    try {
      await api.renameFolder(f.id, name.trim());
      await reloadFolders();
    } catch (e) {
      setFolderError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDeleteFolder = async (f: MapFolder) => {
    if (!window.confirm(`删除文件夹「${f.name}」？内部材料会移到「未分类」，不会删除。`)) return;
    try {
      await api.deleteFolder(f.id);
      if (activeFolder === f.id) setActiveFolder("all");
      await reloadFolders();
      void reloadMaterials();
    } catch (e) {
      setFolderError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleMoveMaterial = async (m: Material) => {
    const opts = [
      { id: "__none__", name: "未分类" },
      ...folders.map((f) => ({ id: f.id, name: f.name })),
    ];
    const lines = opts.map((o, i) => `${i + 1}. ${o.name}`).join("\n");
    const pick = window.prompt(`移动「${m.title}」到：\n${lines}\n\n输入序号`, "1");
    if (!pick) return;
    const idx = parseInt(pick, 10) - 1;
    if (idx < 0 || idx >= opts.length) return;
    const target = opts[idx];
    try {
      await moveMaterial(m.id, target.id === "__none__" ? null : target.id);
    } catch (e) {
      setFolderError(e instanceof Error ? e.message : String(e));
    }
  };

  // ---- material ops ----
  const handleAdd = async () => {
    if (!title.trim() || !content.trim()) return;
    setBusy(true);
    try {
      await addMaterial({ title: title.trim(), rawText: content.trim() }, folderIdForUpload);
      setTitle("");
      setContent("");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy(true);
    try {
      await deleteMaterial(id);
      if (preview?.id === id) setPreview(null);
    } finally {
      setBusy(false);
    }
  };

  const handleFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    const items: UploadItem[] = arr.map((f) => ({ filename: f.name, status: "pending" }));
    setUploads((prev) => [...items, ...prev]);

    for (let i = 0; i < arr.length; i++) {
      const file = arr[i];
      const idx = i;
      setUploads((prev) => updateAt(prev, idx, { status: "uploading", message: "处理中..." }));
      try {
        const ext = "." + (file.name.split(".").pop() ?? "").toLowerCase();
        if (!SUPPORTED_EXTS.includes(ext)) {
          throw new Error(`不支持的格式 ${ext}`);
        }
        const r = await uploadMaterial(file, (msg) => {
          setUploads((prev) => updateAt(prev, idx, { message: msg }));
        }, folderIdForUpload);
        setUploads((prev) =>
          updateAt(prev, idx, {
            status: "done",
            chars: r.chars,
            message: `完成：已提取 ${r.chars} 字` +
              (r.warnings.length ? ` · ${r.warnings.join("; ")}` : ""),
          }),
        );
      } catch (e) {
        setUploads((prev) =>
          updateAt(prev, idx, {
            status: "error",
            message: e instanceof Error ? e.message : String(e),
          }),
        );
      }
    }
  };

  // counts
  const uncategorizedCount = useMemo(
    () => materials.filter((m) => !m.folderId).length,
    [materials],
  );
  const materialCountByFolder = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of materials) {
      if (m.folderId) map.set(m.folderId, (map.get(m.folderId) ?? 0) + 1);
    }
    return map;
  }, [materials]);

  const activeLabel =
    activeFolder === "all"
      ? "全部"
      : activeFolder === "__none__"
        ? "未分类"
        : folders.find((f) => f.id === activeFolder)?.name ?? "—";

  return (
    <div className="materials-page">
      <PageHeader
        title={`课程资料 · ${activeLabel}`}
        subtitle="选择资料开始阅读，或整理成知识地图，进入分步学习。"
        actions={<button onClick={() => {
          if (importRef.current) {
            importRef.current.open = true;
            importRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
            importRef.current.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
          }
        }}><Icon name="plus" size={16} /> 添加资料</button>}
      />
      <div className="tm-layout">
      {/* ---- 左侧文件夹侧边栏 ---- */}
      <aside className="tm-folders">
        <div className="row" style={{ justifyContent: "space-between", padding: "0 4px 8px" }}>
          <strong style={{ fontSize: 13 }}>文件夹</strong>
          <button
            className="secondary"
            onClick={handleCreateFolder}
            style={{ fontSize: 12, padding: "4px 8px", display: "inline-flex", alignItems: "center", gap: 4 }}
            title="新建文件夹"
          >
            <Icon name="plus" size={12} /> 新建
          </button>
        </div>
        <MaterialFolderRow
          label="全部"
          count={materials.length}
          active={activeFolder === "all"}
          onClick={() => setActiveFolder("all")}
        />
        {folders.map((f) => (
          <MaterialFolderRow
            key={f.id}
            label={f.name}
            count={materialCountByFolder.get(f.id) ?? 0}
            active={activeFolder === f.id}
            onClick={() => setActiveFolder(f.id)}
            onRename={() => handleRenameFolder(f)}
            onDelete={() => handleDeleteFolder(f)}
          />
        ))}
        <MaterialFolderRow
          label="未分类"
          count={uncategorizedCount}
          active={activeFolder === "__none__"}
          onClick={() => setActiveFolder("__none__")}
          muted
        />
        {folderError && (
          <div style={{ marginTop: 6 }}>
            <Alert tone="warn">{folderError}</Alert>
          </div>
        )}
        <div style={{ marginTop: 12 }}>
          <button
            className="secondary"
            onClick={() => navigate("/map")}
            style={{ width: "100%", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }}
          >
            <Icon name="map" size={14} />
            前往知识地图
          </button>
        </div>
      </aside>

      {/* ---- 右侧主内容 ---- */}
      <section className="tm-content">

        {/* 列表 */}
        {(materials.length > 0 || materialsLoading || materialsError) && (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h3 style={{ margin: 0 }}>已上传资料（{materials.length}）</h3>
            {materialsLoading && <span className="muted"><Spinner label="加载中" /> 加载中...</span>}
          </div>
          {materialsError && (
            <div style={{ marginTop: 8 }}>
              <Alert tone="warn">后端不可用：{materialsError}</Alert>
            </div>
          )}
          {!materialsLoading && materials.length === 0 ? (
            <div style={{ marginTop: 12 }}>
              <EmptyState
                icon="materials"
                title="暂无资料"
                hint="上传文件或粘贴课程正文。"
              />
            </div>
          ) : materials.length > 0 ? (
            <ul className="clean" style={{ marginTop: 12 }}>
              {materials.map((m) => (
                <li key={m.id} className="material-row">
                  <div className="material-row-title">
                    <strong>{m.title}</strong>
                    <span className="muted" style={{ marginLeft: 8 }}>
                      [{m.type}] · {m.rawText.length} 字
                    </span>
                    {m.folderId && (
                      <span className="tag" style={{ marginLeft: 6, fontSize: 11 }}>
                        {folders.find((f) => f.id === m.folderId)?.name ?? "—"}
                      </span>
                    )}
                  </div>
                  <div className="material-actions">
                    {m.type === "pdf" && (
                      <button
                        type="button"
                        disabled={!m.hasSourceFile || !m.readerSupported}
                        onClick={() => navigate(`/reader/${m.id}`)}
                        title={m.readerSupported
                          ? "进入三栏 PDF Reader"
                          : "当前 Reader 只支持带原生文字层的 PDF"}
                        style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                      >
                        <Icon name="book" size={14} /> 阅读
                      </button>
                    )}
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => handleMoveMaterial(m)}
                      style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12 }}
                      title="移动到文件夹"
                    >
                      <Icon name="folder" size={14} />
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setPreview(m)}
                      style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                    >
                      <Icon name="eye" size={14} /> 预览
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => handleDelete(m.id)}
                      style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                    >
                      <Icon name="trash" size={14} /> 删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        )}

        <details ref={importRef} className="card material-import" open={!materialsLoading && materials.length === 0}>
          <summary>添加资料 <span className="muted">上传文件或粘贴课程正文</span></summary>
          <div className="details-content">
        {/* 上传 */}
        <div
          className={`card dropzone${dragOver ? " active" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (e.dataTransfer.files?.length) handleFiles(e.dataTransfer.files);
          }}
        >
          <h3 style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Icon name="upload" size={16} /> 上传本地文件
            {activeFolder !== "all" && activeFolder !== "__none__" && (
              <span className="tag" style={{ fontSize: 11 }}>→ {activeLabel}</span>
            )}
          </h3>
          <p className="muted" style={{ marginTop: 0 }}>
            支持 txt / md / pptx / docx / doc / xlsx / pdf / png / jpg 等。
          </p>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={SUPPORTED_EXTS.join(",")}
            style={{ display: "none" }}
            onChange={(e) => {
              if (e.target.files?.length) handleFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <div className="row">
            <button onClick={() => fileInputRef.current?.click()}>选择文件...</button>
            <span className="muted">或将文件拖到这里</span>
          </div>
          {uploads.length > 0 && (
            <ul className="clean" style={{ marginTop: 12 }}>
              {uploads.map((u, i) => (
                <li key={i} className="upload-item">
                  <span className="upload-name">
                    {u.status === "done" ? (
                      <Icon name="check" size={14} style={{ color: "var(--success)" }} />
                    ) : u.status === "error" ? (
                      <Icon name="x" size={14} style={{ color: "var(--danger)" }} />
                    ) : (
                      <Spinner label="上传中" />
                    )}
                    <strong>{u.filename}</strong>
                  </span>
                  <span className={`upload-status ${u.status}`}>{u.message}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* 录入 */}
        <div className="card">
          <h3>粘贴课程正文</h3>
          <div className="field">
            <label htmlFor="m-title">标题</label>
            <input
              id="m-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：Computer Organization - Chapter 1"
            />
          </div>
          <div className="field">
            <label htmlFor="m-content">正文（Markdown / 纯文本）</label>
            <textarea
              id="m-content"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="粘贴课程资料正文..."
              style={{ minHeight: 140 }}
            />
          </div>
          <div className="row">
            <button onClick={handleAdd} disabled={!title.trim() || !content.trim() || busy}>
              {busy ? "处理中..." : "添加资料"}
            </button>
          </div>
        </div>


          </div>
        </details>

        {preview && (
          <div className="card">
            <h3>{preview.title}</h3>
            <div className="meta">
              {preview.type} · {preview.folderId && folders.find((f) => f.id === preview.folderId)?.name + " · "}
              创建于 {preview.createdAt.slice(0, 10)}
            </div>
            <pre
              style={{
                whiteSpace: "pre-wrap",
                background: "var(--bg)",
                padding: 12,
                borderRadius: 8,
                border: "1px solid var(--border)",
                fontSize: 13,
                maxHeight: "50vh",
                overflow: "auto",
                fontFamily: "var(--font-mono, ui-monospace, monospace)",
              }}
            >
              {preview.rawText}
            </pre>
            <button className="secondary" onClick={() => setPreview(null)}>
              关闭预览
            </button>
          </div>
        )}
      </section>
      </div>
    </div>
  );
}

function MaterialFolderRow({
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

function updateAt<T>(arr: T[], idx: number, patch: Partial<T>): T[] {
  const out = [...arr];
  out[idx] = { ...out[idx], ...patch };
  return out;
}
