import { useRef, useState } from "react";
import { api } from "../api/client";
import type { ExamFocus, QuestionType } from "../types";
import { Alert, Icon, Spinner } from "./ui";

const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  choice: "选择题",
  short_answer: "简答题",
  analysis: "分析题",
  calculation: "计算题",
};

const ALL_TYPES: QuestionType[] = [
  "choice",
  "short_answer",
  "analysis",
  "calculation",
];

const DEFAULT_TYPE_COUNTS: Record<QuestionType, number> = {
  choice: 3,
  short_answer: 2,
  analysis: 2,
  calculation: 2,
};

// 上传白名单（与 Materials 一致）
const ACCEPTED_EXTENSIONS =
  ".md,.markdown,.txt,.pdf,.pptx,.docx,.doc,.xlsx,.png,.jpg,.jpeg,.gif,.webp,.bmp,.tiff,.tif";

interface UploadedFile {
  filename: string;
  dataBase64: string;
  size: number;
}

interface Props {
  value: ExamFocus;
  onChange: (next: ExamFocus) => void;
  /** 可选：用于 AI 预提取的 materialIds（缺省则后端用所有资料）*/
  materialIds?: string[];
  /** 目标文件夹 ID（预提取的考点文件 + 大纲存入此文件夹） */
  folderId?: string;
}

export default function ExamFocusEditor({
  value,
  onChange,
  materialIds,
  folderId,
}: Props) {
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [extractMsg, setExtractMsg] = useState<string | null>(null);
  const [extractWarnings, setExtractWarnings] = useState<string[]>([]);

  // AI 提取的输入：Prompt + 其他资料文件（非 .md 大纲）
  const [prompt, setPrompt] = useState("");
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>([]);

  // .md 大纲文件上传（直接读为 outline）
  const outlineInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const setTypeCount = (type: QuestionType, count: number) => {
    const c = Math.max(0, Math.floor(count));
    const others = value.questionTypes.filter((t) => t.type !== type);
    onChange({
      ...value,
      questionTypes: c > 0 ? [...others, { type, count: c }] : others,
    });
  };

  const getTypeCount = (type: QuestionType): number =>
    value.questionTypes.find((t) => t.type === type)?.count ?? 0;

  const readFileAsText = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== "string")
          return reject(new Error("读取失败"));
        resolve(reader.result);
      };
      reader.onerror = () => reject(reader.error ?? new Error("读取失败"));
      reader.readAsText(file);
    });

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== "string")
          return reject(new Error("读取失败"));
        resolve(reader.result);
      };
      reader.onerror = () => reject(reader.error ?? new Error("读取失败"));
      reader.readAsDataURL(file);
    });

  // 直接读 .md 文件为 outline（不走 LLM）
  const handleOutlineFile = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const additions: string[] = [];
    for (const f of Array.from(files)) {
      if (f.size > 50 * 1024 * 1024) {
        setExtractError(`文件 ${f.name} 超过 50MB 限制`);
        continue;
      }
      try {
        const text = await readFileAsText(f);
        if (text.trim()) additions.push(text);
      } catch (e) {
        setExtractError(
          `读取 ${f.name} 失败：${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
    if (additions.length > 0) {
      const merged =
        value.outline.trim() +
        (value.outline.trim() ? "\n\n---\n\n" : "") +
        additions.join("\n\n---\n\n");
      onChange({ ...value, outline: merged.trim() });
    }
    if (outlineInputRef.current) outlineInputRef.current.value = "";
  };

  // 上传其他文件（用于 AI 提取，不直接读为 outline）
  const handleFileChange = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const additions: UploadedFile[] = [];
    for (const f of Array.from(files)) {
      if (f.size > 50 * 1024 * 1024) {
        setExtractError(`文件 ${f.name} 超过 50MB 限制`);
        continue;
      }
      try {
        const dataBase64 = await readFileAsBase64(f);
        additions.push({
          filename: f.name,
          dataBase64,
          size: f.size,
        });
      } catch (e) {
        setExtractError(
          `读取 ${f.name} 失败：${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
    if (additions.length > 0) {
      setUploadedFiles((prev) => [...prev, ...additions]);
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removeUploadedFile = (filename: string, size: number) => {
    setUploadedFiles((prev) =>
      prev.filter((f) => !(f.filename === filename && f.size === size)),
    );
  };

  const formatSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)}MB`;
  };

  const handlePreExtract = async () => {
    setExtracting(true);
    setExtractError(null);
    setExtractMsg(null);
    setExtractWarnings([]);
    try {
      const hasFiles = uploadedFiles.length > 0;
      const hasPrompt = prompt.trim().length > 0;
      const hasMats = (materialIds?.length ?? 0) > 0;
      if (!hasFiles && !hasPrompt && !hasMats) {
        setExtractError(
          "请至少提供一种来源：输入 Prompt、上传其他文件，或选择已有 Materials。",
        );
        return;
      }
      const suggestion = await api.preExtractExamFocus({
        materialIds: materialIds?.length ? materialIds : undefined,
        files: hasFiles
          ? uploadedFiles.map((f) => ({
              filename: f.filename,
              dataBase64: f.dataBase64,
            }))
          : undefined,
        prompt: hasPrompt ? prompt.trim() : undefined,
        folderId: folderId || undefined,
      });
      const meta = suggestion.meta;
      // 把 LLM 生成的大纲拼到现有 outline 之后（用户可继续编辑）
      const newOutline = suggestion.suggestedOutline?.trim() ?? "";
      if (!newOutline) {
        setExtractError("LLM 未返回有效大纲。");
        return;
      }
      const merged = value.outline.trim()
        ? `${value.outline.trim()}\n\n---\n\n${newOutline}`
        : newOutline;
      onChange({
        ...value,
        outline: merged,
        questionTypes:
          suggestion.suggestedTypes.length > 0
            ? suggestion.suggestedTypes
            : value.questionTypes,
      });
      const bits = [
        `黑狗生成 ${newOutline.length} 字大纲`,
        `${suggestion.suggestedTypes.reduce((s, t) => s + t.count, 0)} 题推荐配比`,
      ];
      if (meta) {
        if (meta.filesProcessed > 0)
          bits.push(`处理 ${meta.filesProcessed} 个上传文件`);
        if (meta.materialsUsed > 0)
          bits.push(`参考 ${meta.materialsUsed} 份 Materials`);
        if (meta.promptProvided) bits.push("已采纳 Prompt");
      }
      setExtractMsg(bits.join(" · ") + (suggestion.rationale ? `（${suggestion.rationale}）` : ""));
      const warns: string[] = [];
      if (meta) {
        warns.push(...(meta.fileWarnings ?? []));
        for (const fe of meta.fileErrors) {
          warns.push(`${fe.filename}: ${fe.error}`);
        }
      }
      setExtractWarnings(warns);
    } catch (e) {
      setExtractError(e instanceof Error ? e.message : String(e));
    } finally {
      setExtracting(false);
    }
  };

  const totalQuestions = value.questionTypes.reduce(
    (s, t) => s + t.count,
    0,
  );

  const outlineLines = value.outline ? value.outline.split("\n").length : 0;

  return (
    <div
      className="card tone-accent"
      style={{ marginTop: 10, padding: 14 }}
      aria-label="考点大纲与考试题型模块"
    >
      <div
        className="row"
        style={{
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <h4 style={{ margin: 0, display: "flex", alignItems: "center", gap: 6 }}>
          <Icon name="sparkles" size={15} /> 考点大纲与考试题型
        </h4>
        <div className="row" style={{ gap: 6 }}>
          {/* 直接上传 .md 大纲 → 读为 outline */}
          <input
            ref={outlineInputRef}
            type="file"
            multiple
            accept=".md,.markdown,.txt"
            onChange={(e) => void handleOutlineFile(e.target.files)}
            style={{ fontSize: 11 }}
            aria-label="直接上传 Markdown 大纲文件"
          />
          <button
            onClick={handlePreExtract}
            disabled={extracting}
            className="secondary"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 13,
            }}
            title="让黑狗从 Prompt + 其他文件 + Materials 综合生成地毯式大纲"
          >
            {extracting ? (
              <>
                <Spinner label="提取" /> 黑狗生成大纲中…
              </>
            ) : (
              <>
                <Icon name="sparkles" size={13} /> AI 生成大纲
              </>
            )}
          </button>
        </div>
      </div>

      <p className="muted" style={{ fontSize: 12, margin: "6px 0 8px" }}>
        支持两种方式填充大纲：
        <strong>① 直接上传 .md 文件</strong>（自动读为大纲内容，不走 LLM）；
        <strong>② 点「AI 生成大纲」</strong>（黑狗综合 Prompt + 上传的其他资料 + Materials 做地毯式提取，严禁凭空捏造）。
      </p>

      {/* AI 提取的输入来源：用户 Prompt + 其他资料文件 */}
      <div
        style={{
          padding: 10,
          background: "var(--bg-elevated, rgba(0,0,0,0.03))",
          borderRadius: 6,
          border: "1px dashed var(--border, #ccc)",
        }}
      >
        <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
          AI 生成大纲的输入来源（仅点「AI 生成大纲」时使用）
        </div>

        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="（可选，最高优先级）文字 Prompt，如『老师录音：傅里叶变换性质必考 + FFT 算法必考 + 上年真题偏计算…』"
          rows={3}
          style={{
            width: "100%",
            fontFamily: "inherit",
            fontSize: 13,
            resize: "vertical",
            boxSizing: "border-box",
            padding: 8,
          }}
        />

        <div
          className="row"
          style={{
            marginTop: 6,
            alignItems: "center",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_EXTENSIONS}
            onChange={(e) => void handleFileChange(e.target.files)}
            style={{ fontSize: 12, flex: "0 1 auto" }}
            aria-label="上传其他资料文件（用于 AI 提取）"
          />
          <span className="muted" style={{ fontSize: 11 }}>
            支持 md/pdf/pptx/docx/xlsx/png/jpg 等（≤50MB，与 Materials 同管线）
          </span>
        </div>

        {uploadedFiles.length > 0 && (
          <div
            className="row"
            style={{ marginTop: 6, gap: 6, flexWrap: "wrap" }}
          >
            {uploadedFiles.map((f, i) => (
              <span
                key={`${f.filename}-${f.size}-${i}`}
                className="tag"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  paddingRight: 4,
                }}
                title={`${f.filename} · ${formatSize(f.size)}`}
              >
                <Icon name="materials" size={11} />
                {f.filename}{" "}
                <span className="muted" style={{ fontSize: 10 }}>
                  {formatSize(f.size)}
                </span>
                <button
                  className="icon-btn"
                  onClick={() => removeUploadedFile(f.filename, f.size)}
                  aria-label={`移除文件 ${f.filename}`}
                  style={{ padding: 2 }}
                >
                  <Icon name="x" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        {materialIds && materialIds.length > 0 && (
          <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
            同时会参考 {materialIds.length} 份已选 Materials。
          </div>
        )}
      </div>

      {extractMsg && (
        <div style={{ marginTop: 8 }}>
          <span className="tag success">{extractMsg}</span>
        </div>
      )}
      {extractWarnings.length > 0 && (
        <div style={{ marginTop: 6 }}>
          {extractWarnings.map((w, i) => (
            <div key={i} className="muted" style={{ fontSize: 11 }}>
              <Icon
                name="alert"
                size={11}
                style={{
                  color: "var(--warn)",
                  verticalAlign: -1,
                  marginRight: 3,
                }}
              />
              {w}
            </div>
          ))}
        </div>
      )}
      {extractError && (
        <div style={{ marginTop: 8 }}>
          <Alert tone="danger">AI 生成失败：{extractError}</Alert>
        </div>
      )}

      {/* Markdown 大纲编辑区 */}
      <div style={{ marginTop: 12 }}>
        <div
          className="row"
          style={{
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 6,
          }}
        >
          <label
            htmlFor="exam-focus-outline"
            className="muted"
            style={{ fontSize: 13, fontWeight: 600 }}
          >
            考点大纲（Markdown · {outlineLines} 行 · {value.outline.length} 字）
          </label>
          {value.outline && (
            <button
              className="secondary"
              style={{ fontSize: 11, padding: "2px 8px" }}
              onClick={() => onChange({ ...value, outline: "" })}
              title="清空大纲"
            >
              清空
            </button>
          )}
        </div>
        <textarea
          id="exam-focus-outline"
          value={value.outline}
          onChange={(e) => onChange({ ...value, outline: e.target.value })}
          placeholder={`# 期末复习考点大纲 · 学科名\n\n> 上传 .md 文件 / 点 AI 生成大纲 / 手动编辑皆可\n\n### 模块一：xxx\n\n**1. 考点名**\n* **提取内容：** ...\n* **【考点具体考什么-踩分点】：**\n    * 填空/选择：...\n    * 陷阱：...\n`}
          rows={14}
          style={{
            width: "100%",
            fontFamily: "ui-monospace, Menlo, Consolas, monospace",
            fontSize: 12,
            lineHeight: 1.5,
            resize: "vertical",
            boxSizing: "border-box",
            padding: 10,
          }}
        />
      </div>

      {/* 题型配比 */}
      <div style={{ marginTop: 12 }}>
        <div className="muted" style={{ fontSize: 13, marginBottom: 6, fontWeight: 600 }}>
          题型与数量（共 {totalQuestions} 题）
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, 1fr)",
            gap: 6,
          }}
        >
          {ALL_TYPES.map((t) => {
            const count = getTypeCount(t);
            return (
              <label
                key={t}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  fontSize: 13,
                }}
              >
                <input
                  type="checkbox"
                  checked={count > 0}
                  onChange={(e) =>
                    setTypeCount(
                      t,
                      e.target.checked ? DEFAULT_TYPE_COUNTS[t] : 0,
                    )
                  }
                />
                <span style={{ flex: 1 }}>{QUESTION_TYPE_LABELS[t]}</span>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setTypeCount(t, Math.max(0, count - 1))}
                  disabled={count === 0}
                  aria-label={`减少${QUESTION_TYPE_LABELS[t]}`}
                >
                  <Icon name="x" size={11} />
                </button>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={count}
                  onChange={(e) =>
                    setTypeCount(t, Number(e.target.value) || 0)
                  }
                  style={{ width: 56 }}
                />
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setTypeCount(t, count + 1)}
                  aria-label={`增加${QUESTION_TYPE_LABELS[t]}`}
                >
                  <Icon name="plus" size={11} />
                </button>
              </label>
            );
          })}
        </div>
      </div>

      {/* 备注 */}
      <div
        className="row"
        style={{ marginTop: 10, alignItems: "center" }}
      >
        <label
          className="muted"
          style={{ fontSize: 13, flexShrink: 0 }}
          htmlFor="exam-focus-notes"
        >
          备注：
        </label>
        <input
          id="exam-focus-notes"
          type="text"
          value={value.notes ?? ""}
          onChange={(e) => onChange({ ...value, notes: e.target.value })}
          placeholder="如：老师强调过卷积性质必考 / 上年真题偏计算"
          style={{ flex: 1 }}
        />
      </div>

      {!value.outline.trim() && (
        <div style={{ marginTop: 8 }}>
          <Alert tone="warn">
            请先填充考点大纲（上传 .md 文件、点 AI 生成大纲、或手动编辑），否则无法生成期末考试 Map。
          </Alert>
        </div>
      )}
    </div>
  );
}
