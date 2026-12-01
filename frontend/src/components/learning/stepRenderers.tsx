// =====================================================
// PLAN §22 — 各 LearningStepType 的渲染组件
//  - overview / model_diagram / concept_chain / core_mechanism / worked_example
//  - misconceptions / micro_check / quiz_ready / 扩展步骤
// 互独立的纯展示组件；micro_check 是唯一交互组件。
// =====================================================
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import DOMPurify from "dompurify";
import katex from "katex";
import "katex/dist/katex.min.css";
import type {
  ConceptChainPayload,
  ExtensionStepPayload,
  LearningStep,
  MicroCheckAnswer,
  MicroCheckPayload,
  MicroCheckResult,
  MisconceptionPayload,
  ModelDiagramPayload,
  OverviewPayload,
  WorkedExamplePayload,
} from "../../types";
import { payloadLabel } from "./learningShared";
import { MarkdownBlock } from "./markdown";

// ---- 内联文本渲染（处理 $...$ / $$...$$ LaTeX） ----
function T({ text }: { text: string }): ReactNode {
  if (!text) return null;
  const parts = text.split(
    /(\$\$[\s\S]+?\$\$|\$[^\$\n]+?\$)/g,
  );
  if (parts.length <= 1) return text;
  return parts.map((part, i) => {
    if (!part) return null;
    // 块级 $$...$$
    const dm = part.match(/^\$\$([\s\S]+)\$\$$/);
    if (dm) {
      try {
        const html = katex.renderToString(dm[1].trim(), {
          displayMode: true,
          throwOnError: false,
          strict: false,
          output: "html",
          trust: false,
        });
        return (
          <span key={i} dangerouslySetInnerHTML={{ __html: html }} style={{ display: "block", margin: "4px 0", textAlign: "center" }} />
        );
      } catch {
        return <code key={i} className="math-error">{part}</code>;
      }
    }
    // 行内 $...$
    const im = part.match(/^\$([^\$\n]+)\$$/);
    if (im) {
      try {
        const html = katex.renderToString(im[1].trim(), {
          displayMode: false,
          throwOnError: false,
          strict: false,
          output: "html",
          trust: false,
        });
        return <span key={i} dangerouslySetInnerHTML={{ __html: html }} />;
      } catch {
        return <code key={i} className="math-error">{part}</code>;
      }
    }
    return part;
  });
}

// ---- §3.1 overview ----
export function OverviewStep({ step }: { step: LearningStep }) {
  const p = step.payload as Partial<OverviewPayload> | undefined;
  return (
    <div>
      <h3>{step.title}</h3>
      <p className="meta muted">{step.objective}</p>
      {p?.coreQuestion && (
        <p>
          <strong>核心问题：</strong>
          <T text={p.coreQuestion} />
        </p>
      )}
      <MarkdownBlock content={step.content} />
      {p?.useCases && p.useCases.length > 0 && (
        <p>
          <strong>适用场景：</strong>
          {p.useCases.map((c) => (
            <span key={c} className="tag">
              {c}
            </span>
          ))}
        </p>
      )}
      {p?.failureModes && p.failureModes.length > 0 && (
        <p>
          <strong>不掌握的后果：</strong>
          {p.failureModes.map((c) => (
            <span key={c} className="tag" style={{ color: "var(--danger)" }}>
              {c}
            </span>
          ))}
        </p>
      )}
      <EvidenceList step={step} />
    </div>
  );
}

// ---- §3.1b model_diagram（HTML+CSS，Shadow DOM 隔离渲染）----
export function ModelDiagramStep({ step }: { step: LearningStep }) {
  const p = step.payload as Partial<ModelDiagramPayload> | undefined;
  const hostRef = useRef<HTMLDivElement>(null);

  const html = p?.html ?? "";
  const css = p?.css ?? "";

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // 首次挂载时 attach shadow（mode: 'open' 便于调试；CSS 双向隔离）
    if (!host.shadowRoot) {
      host.attachShadow({ mode: "open" });
    }
    const root = host.shadowRoot;
    if (!root) return;

    // 第二层防御（后端 validator 是第一层）：
    // 1. DOMPurify 清洗 HTML —— 剥 script/事件属性/iframe/外部资源等
    const cleanHtml = DOMPurify.sanitize(html, {
      FORBID_TAGS: [
        "iframe",
        "object",
        "embed",
        "link",
        "meta",
        "base",
        "form",
        "input",
        "button",
        "textarea",
        "select",
      ],
      FORBID_ATTR: ["formaction", "action", "srcset", "xlink:href"],
      ALLOW_DATA_ATTR: false,
      // 禁止所有外部 URI（http/https/ftp/file）—— 只允许无 src 或 inline SVG
      ALLOWED_URI_REGEXP: /^(?!(?:https?|ftp|file):)/i,
    });
    // 2. CSS 内兜底：剥 @import 和 url(外部地址)
    const safeCss = css
      .replace(/@import\b[^;]*;/gi, "/* @import blocked */")
      .replace(/url\(\s*['"]?\s*(?:https?:|ftp:|file:)[^)]*\)/gi, "url()");

    root.innerHTML = `<style>${safeCss}</style>${cleanHtml}`;

    // LaTeX 渲染：扫描 shadow root 内的所有文本节点，
    // 把 $...$ / $$...$$ / \(...\) / \[...\] 替换成 KaTeX HTML。
    // KaTeX 的 @font-face 声明在主文档已加载（markdown.tsx + 这里都 import），
    // @font-face 是全局生效的，shadow DOM 也能用到字体。
    renderMathInShadowRoot(root);

    return () => {
      // 卸载/切换时清空 shadow 内容（shadowRoot 本身不能 detach）
      root.innerHTML = "";
    };
  }, [html, css]);

  return (
    <div>
      <h3>{step.title}</h3>
      <p className="meta muted">{step.objective}</p>
      <MarkdownBlock content={step.content} />
      {p?.legend && (
        <p className="muted" style={{ fontSize: 13 }}>
          <strong>图例：</strong>
          <T text={p.legend} />
        </p>
      )}
      <div
        ref={hostRef}
        className="model-diagram-host"
        style={{
          display: "block",
          minHeight: 120,
          padding: 12,
          border: "1px solid var(--border)",
          borderRadius: 8,
          background: "var(--bg)",
          overflow: "auto",
        }}
      />
      <EvidenceList step={step} />
    </div>
  );
}

// ---- §3.2 concept_chain ----
export function ConceptChainStep({ step }: { step: LearningStep }) {
  const p = step.payload as Partial<ConceptChainPayload> | undefined;
  const concepts = p?.coreConcepts ?? [];
  return (
    <div>
      <h3>{step.title}</h3>
      <p className="meta muted">{step.objective}</p>
      {p?.prerequisites && p.prerequisites.length > 0 && (
        <p>
          <strong>前置知识：</strong>
          <T text={p.prerequisites.join("、")} />
        </p>
      )}
      <MarkdownBlock content={step.content} />
      <h4>核心概念链</h4>
      <ul className="clean">
        {concepts.map((c, i) => {
          // 防御：LLM 偶尔把 dependsOn 吐成字符串而非数组
          const depsRaw = (c as { dependsOn?: unknown }).dependsOn;
          const deps = Array.isArray(depsRaw)
            ? depsRaw
            : typeof depsRaw === "string" && depsRaw.trim()
              ? [depsRaw]
              : [];
          return (
            <li key={i}>
              <strong><T text={c.name} /></strong>
              <span className="muted"> — <T text={c.explanation} /></span>
              {deps.length > 0 && (
                <span className="muted"> （依赖：<T text={deps.join("、")} />）</span>
              )}
            </li>
          );
        })}
      </ul>
      <EvidenceList step={step} />
    </div>
  );
}

// ---- §3.3 core_mechanism ----
export function CoreMechanismStep({ step }: { step: LearningStep }) {
  const p = step.payload as Partial<ExtensionStepPayload> | undefined;
  const items = p?.items ?? [];
  const first = items[0] as
    | { mechanism?: string; useCases?: string[]; limits?: string[] }
    | undefined;
  return (
    <div>
      <h3>{step.title}</h3>
      <p className="meta muted">{step.objective}</p>
      <MarkdownBlock content={step.content} />
      {first?.mechanism && (
        <p>
          <strong>核心机制：</strong>
          <T text={first.mechanism} />
        </p>
      )}
      {first?.useCases && first.useCases.length > 0 && (
        <p>
          <strong>适用范围：</strong>
          <T text={first.useCases.join("、")} />
        </p>
      )}
      {first?.limits && first.limits.length > 0 && (
        <p>
          <strong>不适用 / 易错：</strong>
          <T text={first.limits.join("、")} />
        </p>
      )}
      <EvidenceList step={step} />
    </div>
  );
}

// ---- §3.4 worked_example ----
export function WorkedExampleStep({ step }: { step: LearningStep }) {
  const p = step.payload as Partial<WorkedExamplePayload> | undefined;
  return (
    <div>
      <h3>{step.title}</h3>
      <p className="meta muted">{step.objective}</p>
      {p?.exampleStem && (
        <div
          className="card"
          style={{ background: "var(--bg)", margin: "8px 0 12px" }}
        >
          <strong>例题：</strong>
          <T text={p.exampleStem} />
        </div>
      )}
      <MarkdownBlock content={step.content} />
      {p?.solutionSteps && p.solutionSteps.length > 0 && (
        <div>
          <strong>解题过程：</strong>
          <ol style={{ paddingLeft: 20, marginTop: 6 }}>
            {p.solutionSteps.map((s, i) => (
              <li key={i}><T text={s} /></li>
            ))}
          </ol>
        </div>
      )}
      {p?.keyTakeaway && (
        <p style={{ color: "var(--accent-hover)" }}>
          <strong>关键收获：</strong>
          <T text={p.keyTakeaway} />
        </p>
      )}
      <EvidenceList step={step} />
    </div>
  );
}

// ---- §3.5 misconceptions ----
export function MisconceptionsStep({ step }: { step: LearningStep }) {
  const p = step.payload as Partial<MisconceptionPayload> | undefined;
  const cards = p?.cards ?? [];
  return (
    <div>
      <h3>{step.title}</h3>
      <p className="meta muted">{step.objective}</p>
      <MarkdownBlock content={step.content} />
      {cards.map((c, i) => (
        <div key={i} className="card" style={{ background: "var(--bg)" }}>
          <p style={{ color: "var(--danger)", margin: "0 0 4px" }}>
            <strong>❌ <T text={c.wrongStatement} /></strong>
          </p>
          <p style={{ margin: "4px 0" }}>
            <span className="muted">为什么错：</span>
            <T text={c.whyWrong} />
          </p>
          <p style={{ color: "var(--success)", margin: "4px 0" }}>
            <strong>✅ <T text={c.correctUnderstanding} /></strong>
          </p>
          <p style={{ margin: "4px 0 0" }} className="muted">
            如何在题目中识别：<T text={c.howToDetectInQuestions} />
          </p>
        </div>
      ))}
      <EvidenceList step={step} />
    </div>
  );
}

// ---- §3.6 micro_check（交互）----
export function MicroCheckStep({
  step,
  results,
  onSubmit,
  submitting,
}: {
  step: LearningStep;
  results: MicroCheckResult[];
  submitting: boolean;
  onSubmit: (answers: MicroCheckAnswer[]) => void;
}) {
  const p = step.payload as Partial<MicroCheckPayload> | undefined;
  const questions = p?.questions ?? [];
  const [answers, setAnswers] = useState<Record<string, string | number>>(() =>
    Object.fromEntries(results.map((r) => [
      r.questionId,
      Array.isArray(r.userAnswer) ? r.userAnswer.join(" / ") : r.userAnswer,
    ])),
  );

  const setOne = (qid: string, v: string | number) =>
    setAnswers((prev) => ({ ...prev, [qid]: v }));

  const submitted = new Set(results.map((r) => r.questionId));
  const allAnswered = questions.every((q) => answers[q.id] !== undefined);

  const resultOf = (qid: string) => results.find((r) => r.questionId === qid);

  return (
    <div>
      <h3>{step.title}</h3>
      <p className="meta muted">
        {step.objective} · 共 {questions.length} 题
      </p>
      {questions.map((q, i) => {
        const r = resultOf(q.id);
        const submittedQ = submitted.has(q.id);
        const disabled = submitting || submittedQ;
        return (
          <div
            key={q.id}
            className="card micro-check-card"
            style={{
              background: "var(--bg)",
              padding: 14,
              marginBottom: 10,
              opacity: disabled ? 0.85 : 1,
              transition: "opacity 0.2s",
            }}
          >
            <div
              className="row"
              style={{
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <strong style={{ flex: 1, minWidth: 200, lineHeight: 1.5 }}>
                Q{i + 1}. <T text={q.stem} />
              </strong>
              {submittedQ && r && (
                <span
                  className={`score-pill ${r.correct ? "pass" : "fail"}`}
                  style={{ flexShrink: 0 }}
                >
                  {r.score}/{r.totalPoints} · {r.correct ? "正确" : "错误"}
                </span>
              )}
            </div>
            <div
              className="meta muted"
              style={{
                fontSize: 12,
                marginTop: 4,
                marginBottom: 8,
                display: "flex",
                gap: 6,
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              <span>考点：<T text={q.targetConcepts.join("、")} /></span>
              <span>·</span>
              <span className={`tag ${q.type}`}>{q.type}</span>
            </div>

            {q.type === "choice" && (
              <div
                className="micro-options"
                style={{ display: "flex", flexDirection: "column", gap: 6 }}
              >
                {(q.options ?? []).map((opt) => {
                  const selected = answers[q.id] === opt.id;
                  const isPickedWrong = submittedQ && selected && r && !r.correct;
                  return (
                    <label
                      key={opt.id}
                      className={`option-row${selected ? " selected" : ""}${isPickedWrong ? " wrong" : ""}`}
                      style={{ padding: "8px 10px", cursor: disabled ? "default" : "pointer" }}
                    >
                      <input
                        type="radio"
                        name={q.id}
                        value={opt.id}
                        disabled={disabled}
                        checked={selected}
                        onChange={() => setOne(q.id, opt.id)}
                        style={{ width: "auto" }}
                      />
                      <span style={{ lineHeight: 1.5 }}>
                        <strong>{opt.id}.</strong> <T text={opt.text} />
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {q.type === "blank" && (
              <input
                value={(answers[q.id] as string) ?? ""}
                disabled={disabled}
                placeholder="填入你的答案"
                onChange={(e) => setOne(q.id, e.target.value)}
                style={{ marginTop: 4, width: "100%", boxSizing: "border-box" }}
              />
            )}

            {q.type === "calculation" && (
              <input
                type="number"
                step="any"
                value={answers[q.id] ?? ""}
                disabled={disabled}
                placeholder="填入数值答案"
                onChange={(e) => setOne(q.id, e.target.value)}
                style={{ marginTop: 4, width: "100%", boxSizing: "border-box" }}
              />
            )}

            {q.type === "short_explanation" && (
              <textarea
                value={(answers[q.id] as string) ?? ""}
                disabled={disabled}
                placeholder="简短作答"
                onChange={(e) => setOne(q.id, e.target.value)}
                rows={3}
                style={{ marginTop: 4, width: "100%", boxSizing: "border-box", resize: "vertical" }}
              />
            )}

            {submittedQ && r && (
              <div
                className="micro-feedback"
                style={{
                  marginTop: 8,
                  padding: 8,
                  borderLeft: `3px solid ${r.correct ? "var(--success)" : "var(--warn)"}`,
                  background: r.correct ? "var(--bg)" : "var(--panel-2)",
                  borderRadius: "0 var(--r-sm) var(--r-sm) 0",
                  color: r.correct ? "var(--success)" : "var(--warn)",
                  fontSize: 13,
                  lineHeight: 1.6,
                }}
              >
                <T text={r.scoringReason} />
              </div>
            )}
          </div>
        );
      })}

      {!submitted.size || submitted.size < questions.length ? (
        <div className="row" style={{ marginTop: 12 }}>
          <button
            disabled={!allAnswered || submitting}
            onClick={() =>
              onSubmit(
                questions.map((q) => ({
                  questionId: q.id,
                  answer: answers[q.id],
                })),
              )
            }
          >
            {submitting ? "评分中..." : "提交检测"}
          </button>
          {!allAnswered && (
            <span className="muted">请完成所有题目后再提交</span>
          )}
        </div>
      ) : (
        <p style={{ color: "var(--success)", marginTop: 12 }}>
          ✓ 已完成 micro_check，可继续下一步查看 Quiz 推荐配置。
        </p>
      )}
    </div>
  );
}

// ---- §3.7 quiz_ready ----
export function QuizReadyStep({ step }: { step: LearningStep }) {
  return (
    <div>
      <h3>{step.title}</h3>
      <p className="meta muted">{step.objective}</p>
      <MarkdownBlock content={step.content} />
      <EvidenceList step={step} />
    </div>
  );
}

// ---- 扩展步骤渲染（按 type 处理 payload） ----
export function ExtensionStep({ step }: { step: LearningStep }) {
  const p = step.payload as
    | (Partial<ExtensionStepPayload> & {
        codeSnippets?: { file?: string; lang?: string; code: string; explanation?: string }[];
        phases?: { name: string; input: string; action: string; output: string }[];
        claims?: { claim: string; evidence: string; reasoning: string; conclusion: string }[];
        steps?: string[];
        dataTable?: { header: string[]; rows: string[][] };
      })
    | undefined;
  const items = p?.items ?? [];
  const cs = p?.codeSnippets;
  const phases = p?.phases;
  const claims = p?.claims;
  const extraSteps = p?.steps;
  const dataTable = p?.dataTable;

  return (
    <div>
      <h3>
        {step.title}{" "}
        <span className="tag" style={{ marginLeft: 8 }}>
          扩展 · {payloadLabel(step.type)}
        </span>
      </h3>
      <p className="meta muted">{step.objective}</p>
      <MarkdownBlock content={step.content} />

      {/* code_walkthrough / debugging_task — 代码片段 */}
      {cs && cs.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <h4>代码片段</h4>
          {cs.map((s, i) => (
            <div key={i} style={{ marginBottom: 12 }}>
              {s.file && (
                <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
                  文件：<T text={s.file} />
                  {s.lang ? ` (${s.lang})` : ""}
                </div>
              )}
              <pre className="md-code-block" data-lang={s.lang ?? ""}>
                <code>{s.code}</code>
              </pre>
              {s.explanation && (
                <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                  <T text={s.explanation} />
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {/* visual_diagram / step_by_step_trace — 阶段表 */}
      {phases && phases.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <h4>流程阶段</h4>
          <div className="md-table-wrap">
            <table className="md-table">
              <thead>
                <tr>
                  <th>阶段</th>
                  <th>输入</th>
                  <th>操作</th>
                  <th>输出</th>
                </tr>
              </thead>
              <tbody>
                {phases.map((ph, i) => (
                  <tr key={i}>
                    <td><T text={ph.name} /></td>
                    <td><T text={ph.input} /></td>
                    <td><T text={ph.action} /></td>
                    <td><T text={ph.output} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* claim_evidence_reasoning — 论证链 */}
      {claims && claims.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <h4>论证链</h4>
          <div className="md-table-wrap">
            <table className="md-table">
              <thead>
                <tr>
                  <th>观点</th>
                  <th>证据</th>
                  <th>推理</th>
                  <th>结论</th>
                </tr>
              </thead>
              <tbody>
                {claims.map((cl, i) => (
                  <tr key={i}>
                    <td><T text={cl.claim} /></td>
                    <td><T text={cl.evidence} /></td>
                    <td><T text={cl.reasoning} /></td>
                    <td><T text={cl.conclusion} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* experiment_design / data_interpretation — 实验步骤 + 数据表 */}
      {extraSteps && extraSteps.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <h4>实验步骤</h4>
          <ol className="md-list md-list-ol">
            {extraSteps.map((s, i) => (
              <li key={i}><T text={s} /></li>
            ))}
          </ol>
        </div>
      )}
      {dataTable && dataTable.header && (
        <div style={{ marginTop: 12 }}>
          <h4>数据表</h4>
          <div className="md-table-wrap">
            <table className="md-table">
              <thead>
                <tr>
                  {dataTable.header.map((h, i) => (
                    <th key={i}><T text={h} /></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {dataTable.rows.map((r, ri) => (
                  <tr key={ri}>
                    {r.map((c, ci) => (
                      <td key={ci}><T text={c} /></td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 通用 items（formula_derivation / case_analysis / memory_anchor 等） */}
      {items.length > 0 && (
        <div style={{ marginTop: 12 }}>
          {items.map((it, i) => (
            <div key={i} style={{ marginBottom: 8 }}>
              {typeof it === "string" ? (
                <MarkdownBlock content={it} />
              ) : (
                <pre className="md-code-block" style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>
                  {JSON.stringify(it, null, 2)}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
      <EvidenceList step={step} />
    </div>
  );
}

// ---- helpers ----
function EvidenceList({ step }: { step: LearningStep }) {
  if (!step.evidenceSources || step.evidenceSources.length === 0) return null;
  return (
    <details style={{ marginTop: 10 }}>
      <summary className="muted">
        资料依据（{step.evidenceSources.length}）
      </summary>
      <ul className="clean">
        {step.evidenceSources.map((e, i) => (
          <li key={i} className="muted" style={{ fontSize: 13 }}>
            📖 {e.title}
            {e.section ? ` §${e.section}` : ""}
            {e.quote ? <> — "<T text={e.quote.slice(0, 80) + "\u2026"} />"</> : ""}
          </li>
        ))}
      </ul>
    </details>
  );
}

// =====================================================
// Shadow DOM 内的 LaTeX 渲染：
//   遍历文本节点，把 $...$ / $$...$$ / \(...\) / \[...\] 用 KaTeX 渲染。
//   跳过 <script> <style> <code> <pre> 内的内容。
//   与 markdown.tsx 用同一套 strict:false + throwOnError:false 容错策略。
//   KaTeX 的 @font-face 声明在主文档已加载（markdown.tsx + 本文件都 import），
//   @font-face 全局生效，shadow DOM 也能用字体。
// =====================================================
function renderMathInShadowRoot(root: ShadowRoot): void {
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "CODE", "PRE"]);

  const walker = root.ownerDocument.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        // 跳过被排除的标签（向上查到 host 为止）
        let cur: HTMLElement | null = parent;
        while (cur && cur !== root.host) {
          if (SKIP_TAGS.has(cur.tagName)) return NodeFilter.FILTER_REJECT;
          if (cur.dataset?.katex === "1") return NodeFilter.FILTER_REJECT;
          cur = cur.parentElement;
        }
        const text = node.nodeValue ?? "";
        if (!/\$\$|\$|\\\(|\\\[/.test(text)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    },
  );

  // 先收集命中的 text node，避免 walker 在替换过程中失效
  const targets: Text[] = [];
  let n: Node | null;
  while ((n = walker.nextNode())) {
    targets.push(n as Text);
  }
  for (const textNode of targets) {
    replaceMathInTextNode(textNode);
  }
}

// 把单个 text node 中的公式段替换为 KaTeX 渲染结果
function replaceMathInTextNode(textNode: Text): void {
  const text = textNode.nodeValue ?? "";
  if (!text) return;

  // 与 markdown.tsx renderInline 一致的分隔符优先级
  const parts = text.split(
    /(\$\$[\s\S]+?\$\$|\$[^\$\n]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\])/g,
  );
  if (parts.length <= 1) return; // 没有任何匹配

  const frag = document.createDocumentFragment();
  for (const part of parts) {
    if (!part) continue;
    const mathMatch =
      part.match(/^\$\$([\s\S]+)\$\$$/) ||
      part.match(/^\$([^\$\n]+)\$$/) ||
      part.match(/^\\\(([\s\S]+?)\\\)$/) ||
      part.match(/^\\\[([\s\S]+?)\\\]$/);
    if (mathMatch) {
      const tex = mathMatch[1].trim();
      const displayMode = /^\$\$|\\\[/.test(part);
      const span = document.createElement("span");
      span.setAttribute("data-katex", "1");
      if (displayMode) {
        span.style.display = "block";
        span.style.margin = "8px 0";
        span.style.textAlign = "center";
      }
      try {
        const html = katex.renderToString(tex, {
          displayMode,
          throwOnError: false,
          strict: false,
          output: "html",
          trust: false,
        });
        span.innerHTML = html;
      } catch {
        // 渲染失败时退化为原始文本（带 title 提示），不阻塞其他节点
        span.textContent = part;
        span.setAttribute("title", "LaTeX 渲染失败");
      }
      frag.appendChild(span);
    } else {
      frag.appendChild(document.createTextNode(part));
    }
  }

  textNode.parentNode?.replaceChild(frag, textNode);
}
