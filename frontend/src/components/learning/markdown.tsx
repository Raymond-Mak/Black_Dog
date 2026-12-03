import { tr } from "../../i18n";
// =====================================================
// 共享 Markdown 渲染器
//  支持：标题 / 段落 / 加粗 / 斜体 / 行内代码 / 代码块
//       有序 / 无序 / 嵌套列表 / 引用 / 分隔线 / 表格 / 链接
//       行内公式 $...$ 与块级公式 $$...$$ (KaTeX)
// 供 stepRenderers / TutorChatPanel 等复用
// =====================================================
import type { ElementType, ReactNode } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";
// =====================================================
// 直接用 katex.renderToString，绕过 react-katex 3.x 在 React 19 下
// 的 strict 警告导致渲染中断问题。传 strict:false + throwOnError:false
// 让所有 CJK 字符 / \text{} 内 Unicode 字符都不再阻塞渲染。
// =====================================================
function renderTex(tex: string, displayMode: boolean): ReactNode {
    try {
        const html = katex.renderToString(tex, {
            displayMode,
            throwOnError: false,
            strict: false,
            output: "html",
            trust: false,
        });
        return (<span dangerouslySetInnerHTML={{ __html: html }} className={displayMode ? "math-block" : undefined}/>);
    }
    catch (e) {
        return (<code className="math-error" title={String(e)}>
        {displayMode ? `$$${tex}$$` : `$${tex}$`}
      </code>);
    }
}
function InlineMath({ math }: {
    math: string;
}) {
    return <>{renderTex(math, false)}</>;
}
function BlockMath({ math }: {
    math: string;
}) {
    return <>{renderTex(math, true)}</>;
}
/**
 * 对 LLM 生成的 markdown 做归一化，修复常见的格式问题：
 *  1. 围栏未独占一行（如 "text\`\`\`c"）
 *  2. 围栏内有前导/尾随空格
 *  3. 围栏与内容之间缺少空行
 */
function normalizeMarkdown(src: string): string {
    let s = src;
    // 1. 围栏前面有非空白字符 → 插入换行
    //    "text```lang" → "text\n```lang"
    s = s.replace(/([^\n\s])```/g, "$1\n```");
    // 2. 围栏后面紧跟非空白字符 → 插入换行
    //    "```text" → "```\ntext"
    s = s.replace(/```([^\n\s`])/g, "```\n$1");
    // 3. 围栏行前后有多余空格 → 去尾
    //    "  ```  c  " → "```c"
    s = s.replace(/^(\s*)```\s*(\S+)\s+$/gm, "```$2");
    return s;
}
export function MarkdownBlock({ content }: {
    content: string;
}) {
    // 防御：任何解析失败都 fallback 到 <pre> 原文，避免单条坏数据炸掉整页
    try {
        const normalized = normalizeMarkdown(content ?? "");
        const blocks = parseBlocks(normalized);
        return <div className="md-root">{blocks.map((b, i) => renderBlock(b, i))}</div>;
    }
    catch (e) {
        console.warn("[MarkdownBlock] parse failed, fallback to <pre>:", e);
        return (<pre className="md-code-block" style={{ whiteSpace: "pre-wrap" }}>
        {content ?? ""}
      </pre>);
    }
}
/**
 * 行内 Markdown 渲染（无块级包裹、无 <p> 边距）：
 * 用于译文这类需要保留外层排版（字体/字号/行高）的场景。
 * 仅把 $...$ / $$...$$ / \(...\) / \[...\] 渲染为 KaTeX，
 * 其余保留行内格式（代码、加粗、斜体、链接）。
 */
export function InlineMarkdown({ content }: {
    content: string;
}) {
    try {
        return <>{renderInline(content ?? "")}</>;
    }
    catch (e) {
        console.warn("[InlineMarkdown] render failed, fallback to text:", e);
        return <>{content ?? ""}</>;
    }
}
// ---------------- Block AST ----------------
type Block = {
    kind: "math";
    tex: string;
} | {
    kind: "code";
    lang?: string;
    code: string;
} | {
    kind: "heading";
    level: number;
    text: string;
} | {
    kind: "hr";
} | {
    kind: "image";
    alt: string;
    src: string;
} | {
    kind: "quote";
    children: Block[];
} | {
    kind: "list";
    ordered: boolean;
    items: ListItem[];
} | {
    kind: "table";
    header: string[];
    rows: string[][];
    aligns: ("left" | "center" | "right")[];
} | {
    kind: "para";
    text: string;
};
interface ListItem {
    text: string; // 段落级文本（不含子列表）
    children?: ListItem[]; // 嵌套子列表
}
// ---------------- Parser ----------------
function parseBlocks(src: string): Block[] {
    const lines = src.replace(/\r\n/g, "\n").split("\n");
    const out: Block[] = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        // 空行
        if (line.trim() === "") {
            i++;
            continue;
        }
        // 块级公式 $$...$$ 或 \[...\]
        const trimmedStart = line.trim();
        if (trimmedStart.startsWith("$$") || trimmedStart.startsWith("\\[")) {
            const opener = trimmedStart.startsWith("$$") ? "$$" : "\\[";
            const closer = trimmedStart.startsWith("$$") ? "$$" : "\\]";
            // 单行：$$ x $$ 或 \[ x \]
            const singleRe = opener === "$$"
                ? /^\$\$([\s\S]*?)\$\$$/
                : /^\\\[([\s\S]*?)\\\]$/;
            const single = trimmedStart.match(singleRe);
            if (single) {
                out.push({ kind: "math", tex: single[1].trim() });
                i++;
                continue;
            }
            // 多行：从 opener 开始，直到出现 closer
            const inner = trimmedStart.slice(opener.length).trim();
            const buf: string[] = inner ? [inner] : [];
            i++;
            while (i < lines.length && !lines[i].includes(closer)) {
                buf.push(lines[i]);
                i++;
            }
            if (i < lines.length) {
                const closing = lines[i];
                const beforeClosing = closing.split(closer)[0];
                if (beforeClosing)
                    buf.push(beforeClosing);
                i++;
            }
            out.push({ kind: "math", tex: buf.join("\n").trim() });
            continue;
        }
        // 代码块 ```lang
        const fence = line.match(/^(\s*)```\s*([\w+-]*)\s*$/);
        if (fence) {
            const lang = fence[2] || undefined;
            const code: string[] = [];
            i++;
            while (i < lines.length && !/^(\s*)```/.test(lines[i])) {
                code.push(lines[i]);
                i++;
            }
            if (i < lines.length)
                i++; // skip closing fence
            out.push({ kind: "code", lang, code: code.join("\n") });
            continue;
        }
        // 标题
        const heading = line.match(/^(#{1,6})\s+(.*)$/);
        if (heading) {
            out.push({
                kind: "heading",
                level: heading[1].length,
                text: heading[2].trim(),
            });
            i++;
            continue;
        }
        // 图片 ![alt](url)（独立块）
        const image = line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
        if (image) {
            out.push({ kind: "image", alt: image[1], src: image[2] });
            i++;
            continue;
        }
        // 分隔线 --- / *** / ___
        if (/^\s*([-*_])\1\1[-*_\s]*$/.test(line)) {
            out.push({ kind: "hr" });
            i++;
            continue;
        }
        // 引用 > ...
        if (/^\s*>\s?/.test(line)) {
            const quoteLines: string[] = [];
            while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
                quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
                i++;
            }
            out.push({ kind: "quote", children: parseBlocks(quoteLines.join("\n")) });
            continue;
        }
        // 表格（至少两行 |）
        if (/\|/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
            const header = splitRow(line);
            const aligns = parseAligns(lines[i + 1]);
            i += 2;
            const rows: string[][] = [];
            while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim() !== "") {
                rows.push(splitRow(lines[i]));
                i++;
            }
            out.push({ kind: "table", header, rows, aligns });
            continue;
        }
        // 列表（有序 / 无序），支持嵌套
        const listHead = matchListItem(line);
        if (listHead) {
            const items = parseListBlock(lines, i).items;
            const end = parseListBlock(lines, i).next;
            out.push({ kind: "list", ordered: listHead.ordered, items });
            i = end;
            continue;
        }
        // 段落（合并连续非空非特殊行）
        const para: string[] = [];
        while (i < lines.length &&
            lines[i].trim() !== "" &&
            !/^\s*```/.test(lines[i]) &&
            !/^(#{1,6})\s+/.test(lines[i]) &&
            !/^\s*>\s?/.test(lines[i]) &&
            !matchListItem(lines[i]) &&
            !/^\s*([-*_])\1\1[-*_\s]*$/.test(lines[i]) &&
            !lines[i].trim().startsWith("$$") &&
            !lines[i].trim().startsWith("\\[")) {
            para.push(lines[i]);
            i++;
        }
        out.push({ kind: "para", text: para.join("\n") });
    }
    return out;
}
// 解析一段列表（含嵌套）——返回结构化 items 与下一行索引
function parseListBlock(lines: string[], start: number): {
    items: ListItem[];
    next: number;
} {
    // 越界保护：start 已超过 lines 末尾时直接返回，避免 indentOf(undefined) 崩溃
    if (start >= lines.length)
        return { items: [], next: start };
    const items: ListItem[] = [];
    let i = start;
    let baseIndent = indentOf(lines[start]);
    // 兼容第一项缩进大于 0 的情形：以第一项为准
    while (i < lines.length) {
        const cur = lines[i];
        if (cur.trim() === "") {
            i++;
            // 列表允许空行后继续；但若空行后无列表项则结束
            if (i >= lines.length)
                break;
            const nextNonEmpty = lines[i];
            const nextIndent = indentOf(nextNonEmpty);
            const m = matchListItem(nextNonEmpty);
            if (!m || nextIndent < baseIndent)
                break;
            continue;
        }
        const ind = indentOf(cur);
        const m = matchListItem(cur);
        if (!m) {
            // 非列表项且缩进回到 base——结束
            if (ind <= baseIndent)
                break;
            // 仍属于上一项的多行续接：忽略（保守处理）
            i++;
            continue;
        }
        if (ind < baseIndent)
            break;
        // 同级新项
        const text = cur.trim().slice(m.marker.length).trim();
        i++;
        // 收集该项目的子项（缩进 > baseIndent）
        const subStart = i;
        const sub = parseListBlock(lines, subStart);
        // 仅当子项至少一个、且其首行缩进 > baseIndent 时采用
        if (sub.items.length > 0 && indentOf(lines[subStart] ?? "") > baseIndent) {
            items.push({ text, children: sub.items });
            i = sub.next;
        }
        else {
            items.push({ text });
        }
    }
    return { items, next: i };
}
function matchListItem(line: string): {
    ordered: boolean;
    marker: string;
} | null {
    // 无序：- / * / +
    const u = line.match(/^\s*([-*+])\s+/);
    if (u)
        return { ordered: false, marker: u[1] };
    // 有序：1. / 1) / 01.
    const o = line.match(/^\s*(\d+)([.)])\s+/);
    if (o)
        return { ordered: true, marker: `${o[1]}${o[2]}` };
    return null;
}
function indentOf(line: string | undefined | null): number {
    // 防御：line 越界 / undefined 时返回 -1，使其永远不会被当作"更深层级"采纳
    // （真实缩进都 >= 0；-1 < 任何 baseIndent，所有 "< baseIndent" 判定都会 break）
    if (typeof line !== "string")
        return -1;
    const m = line.match(/^(\s*)/);
    if (!m)
        return 0;
    // tab 计 4，space 计 1
    return m[1].replace(/\t/g, "    ").length;
}
function splitRow(line: string): string[] {
    let s = line.trim();
    if (s.startsWith("|"))
        s = s.slice(1);
    if (s.endsWith("|"))
        s = s.slice(0, -1);
    return s.split("|").map((c) => c.trim());
}
function parseAligns(sep: string): ("left" | "center" | "right")[] {
    let s = sep.trim();
    if (s.startsWith("|"))
        s = s.slice(1);
    if (s.endsWith("|"))
        s = s.slice(0, -1);
    return s.split("|").map((c) => {
        const t = c.trim();
        if (/^:/.test(t) && /:$/.test(t))
            return "center";
        if (/:$/.test(t))
            return "right";
        if (/^:/.test(t))
            return "left";
        return "left";
    });
}
// ---------------- Renderer ----------------
function renderBlock(b: Block, key: number): ReactNode {
    switch (b.kind) {
        case "math":
            try {
                return (<div key={key} className="math-block">
            <BlockMath math={b.tex}/>
          </div>);
            }
            catch {
                return (<code key={key} className="math-error">
            {`$$${b.tex}$$`}
          </code>);
            }
        case "code":
            return (<pre key={key} className="md-code-block" data-lang={b.lang ?? ""}>
          <code>{b.code}</code>
        </pre>);
        case "heading": {
            const level = Math.min(Math.max(b.level, 1), 6);
            const tagLevel = Math.min(level + 2, 6);
            const Tag = `h${tagLevel}` as unknown as ElementType;
            // h1→h3, h2→h4, h3→h5, ...
            return (<Tag key={key} className={`md-h md-h-${level}`}>
          {renderInline(b.text)}
        </Tag>);
        }
        case "hr":
            return <hr key={key} className="md-hr"/>;
        case "quote":
            return (<blockquote key={key} className="md-quote">
          {b.children.map((c, i) => renderBlock(c, i))}
        </blockquote>);
        case "list":
            return b.ordered ? (<ol key={key} className="md-list md-list-ol">
          {b.items.map((it, i) => renderListItem(it, i))}
        </ol>) : (<ul key={key} className="md-list md-list-ul">
          {b.items.map((it, i) => renderListItem(it, i))}
        </ul>);
        case "table":
            return (<div key={key} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {b.header.map((h, i) => (<th key={i} style={{ textAlign: b.aligns[i] ?? "left" }}>
                    {renderInline(h)}
                  </th>))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, ri) => (<tr key={ri}>
                  {r.map((c, ci) => (<td key={ci} style={{ textAlign: b.aligns[ci] ?? "left" }}>
                      {renderInline(c)}
                    </td>))}
                </tr>))}
            </tbody>
          </table>
        </div>);
        case "image": {
            // 安全约束：仅允许 data: URI 和相对/同源路径，阻止外部 URL
            const safe = /^(data:|\.?\/|[a-zA-Z0-9])/i.test(b.src) && !/^(https?:|ftp:)/i.test(b.src);
            if (safe) {
                return (<figure key={key} className="md-figure">
            <img src={b.src} alt={b.alt} className="md-image"/>
            {b.alt && <figcaption className="md-figcaption">{b.alt}</figcaption>}
          </figure>);
            }
            return (<p key={key} className="muted" style={{ fontSize: 13 }}>{tr("⚠ 图片源被安全策略拦截（仅允许本地 / data URI）")}</p>);
        }
        case "para":
            return (<p key={key} className="md-p">
          {renderInline(b.text)}
        </p>);
    }
}
function renderListItem(item: ListItem, key: number): ReactNode {
    return (<li key={key}>
      {renderInline(item.text)}
      {item.children && item.children.length > 0 && (<ul className="md-list md-list-nested">
          {item.children.map((c, i) => renderListItem(c, i))}
        </ul>)}
    </li>);
}
// ---------------- Inline ----------------
// 处理顺序：行内/块级公式（$$/$/\\(/\\[）→ 行内代码 ` → 链接 → 加粗 → 斜体
function renderInline(s: string): ReactNode {
    if (!s)
        return null;
    // 拆出公式段、行内代码、图片（![]() 需要比链接 [text](url) 先匹配）
    const parts = s.split(/(\$\$[\s\S]+?\$\$|\$[^\$\n]+?\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]|!\[[^\]]*\]\([^)\s]+\)|`[^`\n]+?`)/g);
    return parts.map((part, i) => {
        if (!part)
            return null;
        // 块内 $$...$$（容错：未在块级时被处理）
        if (/^\$\$[\s\S]+\$\$$/.test(part)) {
            const tex = part.slice(2, -2).trim();
            try {
                return <InlineMath key={i} math={tex}/>;
            }
            catch {
                return (<code key={i} className="math-error">
            {part}
          </code>);
            }
        }
        // 行内 $...$
        if (/^\$[^\$\n]+\$$/.test(part)) {
            const tex = part.slice(1, -1).trim();
            if (!tex)
                return null;
            try {
                return <InlineMath key={i} math={tex}/>;
            }
            catch {
                return (<code key={i} className="math-error">
            {part}
          </code>);
            }
        }
        // 行内 \(...\)（LaTeX 标准，允许内部出现 ()）
        if (/^\\\([\s\S]+?\\\)$/.test(part)) {
            const tex = part.slice(2, -2).trim();
            if (!tex)
                return null;
            try {
                return <InlineMath key={i} math={tex}/>;
            }
            catch {
                return (<code key={i} className="math-error">
            {part}
          </code>);
            }
        }
        // 块级 \[...\]（容错：行内出现时也尝试渲染）
        if (/^\\\[[\s\S]+?\\\]$/.test(part)) {
            const tex = part.slice(2, -2).trim();
            if (!tex)
                return null;
            try {
                return (<div key={i} className="math-block">
            <BlockMath math={tex}/>
          </div>);
            }
            catch {
                return (<code key={i} className="math-error">
            {part}
          </code>);
            }
        }
        // 行内图片 ![alt](url)（需在链接 [text](url) 之前判断）
        const imgRe = /^!\[([^\]]*)\]\(([^)\s]+)\)$/;
        if (imgRe.test(part)) {
            const imgMatch = part.match(imgRe)!;
            const src = imgMatch[2];
            const alt = imgMatch[1];
            const safe = /^(data:|\.?\/|[a-zA-Z0-9])/i.test(src) && !/^(https?:|ftp:)/i.test(src);
            if (safe) {
                return (<img key={i} src={src} alt={alt} className="md-image-inline"/>);
            }
            return <span key={i} className="muted" style={{ fontSize: 12 }}>{tr("⚠ 图片被安全策略拦截")}</span>;
        }
        // 行内代码
        if (/^`[^`\n]+`$/.test(part)) {
            return (<code key={i} className="md-code-inline">
          {part.slice(1, -1)}
        </code>);
        }
        // 其余走链接/加粗/斜体
        return <span key={i}>{renderRichInline(part)}</span>;
    });
}
// 处理 **bold**、*italic*、_italic_、[text](url)
function renderRichInline(s: string): ReactNode {
    // 先拆出链接
    const linkParts = s.split(/(\[[^\]]+\]\([^)\s]+\))/g);
    return linkParts.map((seg, idx) => {
        const lm = seg.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
        if (lm) {
            return (<a key={`l-${idx}`} href={lm[2]} target="_blank" rel="noopener noreferrer" className="md-link">
          {renderEmphasis(lm[1])}
        </a>);
        }
        return <span key={`s-${idx}`}>{renderEmphasis(seg)}</span>;
    });
}
// 处理 **bold**、*italic*、_italic_
function renderEmphasis(s: string): ReactNode {
    // 用 token 化避免相互嵌套出错
    const tokens: ReactNode[] = [];
    const re = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|_[^_\n]+_)/g;
    let last = 0;
    let m: RegExpExecArray | null;
    let k = 0;
    while ((m = re.exec(s)) !== null) {
        if (m.index > last)
            tokens.push(s.slice(last, m.index));
        const tok = m[0];
        if (tok.startsWith("**") && tok.endsWith("**")) {
            tokens.push(<strong key={`b-${k++}`}>{renderEmphasis(tok.slice(2, -2))}</strong>);
        }
        else if (tok.startsWith("*") && tok.endsWith("*")) {
            tokens.push(<em key={`i-${k++}`}>{tok.slice(1, -1)}</em>);
        }
        else if (tok.startsWith("_") && tok.endsWith("_")) {
            tokens.push(<em key={`u-${k++}`}>{tok.slice(1, -1)}</em>);
        }
        last = m.index + tok.length;
    }
    if (last < s.length)
        tokens.push(s.slice(last));
    return tokens.length === 1 ? tokens[0] : <>{tokens}</>;
}
