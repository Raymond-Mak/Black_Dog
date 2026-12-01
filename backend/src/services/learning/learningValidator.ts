// =====================================================
// PLAN §17 — LearningStep 校验
//  - 校验 LLM 生成的 step 是否结构合法
//  - 校验 step 内容格式（代码块、寄存器、围栏）
//  - 考试模式：overview 映射表 + session 级考点覆盖检查
//  - 失败由上层 fallback 到 mock 或重新生成
// =====================================================
import type {
  LearningStep,
  MicroCheckPayload,
  ModelDiagramPayload,
  OverviewPayload,
} from "../../types";

export interface ValidateContext {
  /** 考试模式：本 branch 的完整考点大纲（Markdown），非空时触发考试模式校验 */
  examPoints?: string;
}

/** 教学型步骤（承担考点讲解任务），不含 misconceptions / micro_check / quiz_ready */
const TEACHING_STEP_TYPES = new Set([
  "overview",
  "model_diagram",
  "concept_chain",
  "core_mechanism",
  "worked_example",
  "formula_derivation",
  "calculation_drill",
  "visual_diagram",
  "step_by_step_trace",
  "code_walkthrough",
  "debugging_task",
  "case_analysis",
  "comparison",
  "claim_evidence_reasoning",
  "experiment_design",
  "data_interpretation",
  "memory_anchor",
  "retrieval_practice",
]);

export function isTeachingStep(type: string): boolean {
  return TEACHING_STEP_TYPES.has(type);
}

export function validateLearningStep(
  step: LearningStep,
  ctx?: ValidateContext,
): boolean {
  if (!step.id) return false;
  if (!step.type) return false;
  if (!step.title || step.title.trim().length < 2) return false;
  if (!step.objective || step.objective.trim().length < 5) return false;
  if (!step.content || step.content.trim().length < 20) return false;
  if (!Array.isArray(step.relatedConcepts)) return false;

  const qr = step.quizRelevance;
  if (!qr) return false;
  if (!Array.isArray(qr.relatedQuestionTemplates)) return false;

  if (step.type === "micro_check") {
    const payload = step.payload as MicroCheckPayload | undefined;
    if (!payload?.questions || payload.questions.length < 2) return false;
  }
  if (step.type === "model_diagram") {
    if (!validateModelDiagramPayload(step.payload)) return false;
  }
  if (step.type === "visual_diagram") {
    const payload = step.payload as { html?: unknown; phases?: unknown[] } | undefined;
    if (payload?.html !== undefined) {
      if (!validateModelDiagramPayload(payload)) return false;
    } else if (!Array.isArray(payload?.phases) || payload.phases.length === 0) {
      return false;
    }
  }
  // 考试模式硬性要求：overview 必须给出考点映射表（payload.examPointMap）
  if (step.type === "overview" && ctx?.examPoints && ctx.examPoints.trim().length > 0) {
    if (!validateOverviewExamPointMap(step, ctx.examPoints)) return false;
  }
  return true;
}

/**
 * 校验 overview 步骤的「期末重点考点大纲映射表」：
 *  - payload.examPointMap 必须存在且为数组
 *  - 每条 entry 必须有 point / priority(▲|△) / examType / targetStep
 *  - examPointMap 长度必须等于 examPoints 中「真考点」数量（用 parseExamPoints 严格解析）
 */
function validateOverviewExamPointMap(
  step: LearningStep,
  examPoints: string,
): boolean {
  const payload = step.payload as OverviewPayload | undefined;
  const map = payload?.examPointMap;
  if (!Array.isArray(map) || map.length === 0) return false;

  for (const entry of map) {
    if (!entry || typeof entry !== "object") return false;
    const e = entry as OverviewPayload["examPointMap"] extends (infer T)[]
      ? T
      : never;
    if (!e || typeof e !== "object") return false;
    const ee = e as {
      point?: unknown;
      priority?: unknown;
      examType?: unknown;
      targetStep?: unknown;
    };
    if (typeof ee.point !== "string" || ee.point.trim().length === 0)
      return false;
    if (ee.priority !== "▲" && ee.priority !== "△") return false;
    if (typeof ee.examType !== "string" || ee.examType.trim().length === 0)
      return false;
    if (typeof ee.targetStep !== "string" || ee.targetStep.trim().length === 0)
      return false;
  }

  // 严格解析真考点数量；解析失败则退化为非空行计数（旧行为）
  const points = parseExamPoints(examPoints);
  const expectedCount = points.length > 0 ? points.length : examPoints
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && /^([-*]\s+|\d+[.、)\s]+)?[^\s]/.test(l)).length;
  if (expectedCount > 0 && map.length !== expectedCount) return false;

  return true;
}

// ============ §17.2 考点解析与覆盖检查 ============

/**
 * 严格解析 examPoints Markdown，提取「真考点」名称列表。
 *
 * 认定规则（按优先级）：
 *  1. 含【▲】或【△】优先级标记的行 → 取标记前的文本作为考点名（这是规范格式）
 *  2. 以 - / * / 数字. 开头的短列表项（≤80 字、非 markdown 标题）→ 考点名
 *  3. 排除：markdown 标题（# / ## / ###）、blockquote（>）、代码围栏、纯标点、
 *         【提取内容】/【考点具体考什么】 内容行（这些是考点正文不是考点名）
 *
 * 若整段解析后为空（罕见，说明 outline 格式异常），返回空数组；
 * 调用方可退化为旧行为。
 */
export function parseExamPoints(examPoints: string): string[] {
  if (!examPoints || !examPoints.trim()) return [];
  const lines = examPoints.split(/\r?\n/);
  const out: string[] = [];
  const seen = new Set<string>();

  // 「块内容跳过」模式：遇到【提取内容】/【考点具体考什么】/【资料未提】等标记行，
  // 其后的正文（直到空行 / 下一个【...】标记 / 下一个列表项）都不是考点名。
  let skippingBlock = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      skippingBlock = false; // 空行结束块
      continue;
    }
    // 排除代码围栏
    if (/^```/.test(line)) continue;
    // 排除 markdown 标题
    if (/^#{1,6}\s/.test(line)) continue;
    // 排除 blockquote
    if (/^>/.test(line)) continue;
    // 块内容标记行：开启 skip 块（这一行本身不是考点）
    if (/^【(提取内容|考点具体考什么|资料未提|推断|踩分点)/.test(line)) {
      skippingBlock = true;
      continue;
    }
    // 排除纯标点 / 装饰
    if (/^[-=*_~`#>]+$/.test(line)) continue;
    if (line.length < 2) continue;

    // 若处于块内容跳过模式：
    //  - 遇到下一个列表项（- / * / 数字. 开头）→ 结束 skip，正常处理
    //  - 遇到含优先级标记【▲】/【△】的行 → 结束 skip，正常处理（标记行一定是考点名）
    //  - 其他行 → 跳过（属于上一条的展开正文）
    if (skippingBlock) {
      const isListItem = /^([-*+]\s+|\d+[.、)]\s*)/.test(line);
      const hasPriority = /【[▲△]】/.test(line);
      if (hasPriority) {
        skippingBlock = false;
      } else if (isListItem && !/【/.test(line)) {
        // 列表项但没优先级标记：可能是正文中的并列项，保守跳过
        continue;
      } else {
        continue;
      }
    }

    // 提取考点名：先剥离前缀（- / * / 1. / 1、 / 1)）
    let name = line
      .replace(/^([-*+]\s+|\d+[.、)]\s*)/, "")
      .trim();

    // 命中优先级标记【▲】/【△】→ 取标记前作为名字
    const priorityMatch = /^(.+?)【[▲△]】/.exec(name);
    if (priorityMatch) {
      name = priorityMatch[1].trim();
    } else {
      // 没有优先级标记的行：必须是短列表项（≤80 字）才认；超过的视为正文段落
      if (name.length > 80) continue;
      // 排除明显是正文（句号结尾且很长）
      if (/[。；]$/.test(name) && name.length > 30) continue;
      // 必须看起来像列表项（前面已剥离前缀，但若剥离前没前缀又不是短词组，跳过）
      const hadListPrefix = /^([-*+]\s+|\d+[.、)]\s*)/.test(line);
      const hasPriority = /【[▲△]】/.test(line);
      if (!hadListPrefix && !hasPriority) {
        // 自由文本行：只接受较短的（≤30 字）作为候选考点名
        if (name.length > 30) continue;
      }
    }

    // 剥离 markdown 强调 / 加粗
    name = name.replace(/[*_`~]/g, "").trim();
    if (!name || name.length < 2) continue;
    // 去重
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }

  return out;
}

/** 把字符串归一化为可模糊匹配的最小形态：只保留中文 / 字母 / 数字，其余全去 */
function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    // \p{L} 字母（含 CJK）, \p{N} 数字；用 u flag 启用 Unicode property
    .replace(/[^\p{L}\p{N}]/gu, "");
}

/**
 * 判断一个 concept 是否「命中」某个考点。
 *  - 先剥离考点的括号注释（如「IP 地址分类（A/B/C/D/E）与特殊地址」→「IP 地址分类 与特殊地址」）
 *  - concept 包含 examPoint（或反向）→ 命中
 *  - 或两者归一化后 2-gram 重叠 ≥ 50% → 命中
 */
function conceptHitsExamPoint(concept: string, examPoint: string): boolean {
  // 剥离括号注释（中英文括号、方括号），保留主体名
  const examCore = examPoint
    .replace(/[（(][^)）]*[)）]/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .trim();
  const c = normalizeForMatch(concept);
  const e = normalizeForMatch(examCore);
  if (!c || !e) return false;
  if (c.includes(e) || e.includes(c)) return true;
  // 2-gram 字符重叠
  const gramsC = new Set<string>();
  for (let i = 0; i < c.length - 1; i++) gramsC.add(c.slice(i, i + 2));
  const gramsE: string[] = [];
  for (let i = 0; i < e.length - 1; i++) gramsE.push(e.slice(i, i + 2));
  if (gramsE.length === 0) return false;
  let hit = 0;
  for (const g of gramsE) if (gramsC.has(g)) hit++;
  return hit / gramsE.length >= 0.5;
}

export interface CoverageReport {
  /** 全部真考点（来自 examPoints 严格解析）*/
  examPoints: string[];
  /** 已被至少一个教学步骤覆盖的考点 */
  covered: string[];
  /** 完全没被任何教学步骤提及的考点（这是漏洞）*/
  uncovered: string[];
}

/**
 * 计算整个 session 对考点的覆盖情况。
 *  - 只统计教学型步骤（overview / model_diagram / concept_chain / ... 扩展 / worked_example）
 *  - misconceptions / micro_check / quiz_ready 不参与覆盖统计（它们是复习/检测）
 *  - 教学步骤的 relatedConcepts + content 文本都会参与匹配（content 包含实际讲解，更可靠）
 */
export function checkSessionCoverage(
  steps: LearningStep[],
  examPoints: string,
): CoverageReport {
  const points = parseExamPoints(examPoints);
  if (points.length === 0) {
    return { examPoints: [], covered: [], uncovered: [] };
  }

  // 汇总所有教学步骤的「可匹配文本」（relatedConcepts + content）
  const teachingTexts: string[] = [];
  for (const step of steps) {
    if (!isTeachingStep(step.type)) continue;
    const concepts = Array.isArray(step.relatedConcepts)
      ? step.relatedConcepts.join(" ")
      : "";
    teachingTexts.push(`${concepts} ${step.content ?? ""}`);
  }

  const covered: string[] = [];
  const uncovered: string[] = [];
  for (const point of points) {
    const hit = teachingTexts.some((text) => conceptHitsExamPoint(text, point));
    if (hit) covered.push(point);
    else uncovered.push(point);
  }
  return { examPoints: points, covered, uncovered };
}

/**
 * 找出最适合补讲指定遗漏考点的教学步骤索引。
 * 优先级：concept_chain > core_mechanism > worked_example > 扩展 > overview > model_diagram
 *  - 不返回 misconceptions / micro_check / quiz_ready（它们不是讲新内容的步骤）
 */
export function pickStepForExamPoint(
  steps: LearningStep[],
): number {
  const priority: Record<string, number> = {
    concept_chain: 5,
    core_mechanism: 4,
    worked_example: 3,
    formula_derivation: 2,
    calculation_drill: 2,
    case_analysis: 2,
    comparison: 2,
    visual_diagram: 1,
    step_by_step_trace: 1,
    code_walkthrough: 1,
    debugging_task: 1,
    claim_evidence_reasoning: 1,
    experiment_design: 1,
    data_interpretation: 1,
    memory_anchor: 1,
    retrieval_practice: 1,
    overview: 0,
    model_diagram: 0,
  };
  let bestIdx = -1;
  let bestScore = -1;
  for (let i = 0; i < steps.length; i++) {
    const t = steps[i].type;
    const score = priority[t] ?? -1;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

// ============ §17.1 内容格式校验 ============
export interface FormatIssue {
  type: "bare_assembly" | "bare_register" | "bare_c_code" | "bare_lang_tag" | "single_line_code";
  detail: string;
}

/**
 * 校验 step.content 的渲染格式，检测常见的 LLM 产物问题：
 *  1. 裸汇编代码（未包在代码块里）
 *  2. 裸 `$` 寄存器符号（会被前端 LaTeX 解析吞掉）
 *  3. 裸 C 代码特征（#include / 函数签名等在正文中）
 *  4. 代码块语言标记裸写为正文
 *  5. 代码块内容全部挤在一行
 */
export function validateStepFormat(step: LearningStep): FormatIssue[] {
  const issues: FormatIssue[] = [];
  const content = step.content;

  // 1. 提取正文段落（排除已正确包裹的代码块内容）
  const paragraphs = extractTextOutsideCodeBlocks(content);

  for (const para of paragraphs) {
    // 1a. 检查裸汇编指令模式
    const asmIssue = detectBareAssembly(para);
    if (asmIssue) issues.push(asmIssue);

    // 1b. 检查裸 `$` 寄存器
    const regIssue = detectBareRegister(para);
    if (regIssue) issues.push(regIssue);

    // 1c. 检查裸 C 代码特征
    const cIssue = detectBareCCode(para);
    if (cIssue) issues.push(cIssue);
  }

  // 2. 检查代码块语言标记是否裸写为正文
  const langIssues = detectBareLangTags(paragraphs);
  issues.push(...langIssues);

  // 3. 检查代码块内是否全挤在一行
  const codeIssues = detectSingleLineCode(content);
  issues.push(...codeIssues);

  return issues;
}

/** 把 content 中所有代码块提取出来，返回正文（不含代码块内容） */
function extractTextOutsideCodeBlocks(content: string): string[] {
  // 去掉所有 ```...``` 代码块，只留正文
  const withoutCode = content.replace(/```[\s\S]*?```/g, "");
  return withoutCode
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

/** MIPS 汇编指令助记符（保留字前再加上 $ 检查） */
const ASM_OPCODES = [
  "add", "addi", "addiu", "addu", "sub", "subu", "mul", "mult", "div", "divu",
  "and", "andi", "or", "ori", "xor", "xori", "nor", "sll", "srl", "sra", "slt",
  "slti", "sltiu", "sltu", "beq", "bne", "bgez", "bgtz", "blez", "bltz", "j",
  "jal", "jalr", "jr", "lb", "lbu", "lh", "lhu", "lw", "lui", "sb", "sh", "sw",
  "mfhi", "mflo", "mthi", "mtlo", "syscall", "nop", "move", "li", "la", "b",
];

function detectBareAssembly(line: string): FormatIssue | null {
  // 跳过已经是 markdown 语法元素的行
  if (/^(#{1,6}\s|[>\-*+]|```|\||\d+[.)])/.test(line)) return null;
  if (line.length < 10) return null;

  // 统计该行中 MIPS 操作码的出现次数
  const words = line.split(/[\s,]+/);
  let opCount = 0;
  for (const w of words) {
    const lower = w.toLowerCase();
    if (ASM_OPCODES.includes(lower)) opCount++;
  }

  // 一行中出现 ≥2 个 MIPS 操作码 → 很可能是裸汇编代码
  if (opCount >= 2) {
    const preview = line.length > 80 ? line.slice(0, 80) + "…" : line;
    return {
      type: "bare_assembly",
      detail: `正文中发现裸汇编指令（${opCount} 个 MIPS 操作码在同行）："${preview}"。请用 \`\`\`mips 代码块包裹。`,
    };
  }
  return null;
}

function detectBareCCode(line: string): FormatIssue | null {
  // 跳过已是 markdown 语法元素的行
  if (/^(#{1,6}\s|[>\-*+]|```|\||\d+[.)])/.test(line)) return null;
  if (line.length < 15) return null;

  // C 语言特征模式：
  // 1. #include / #define 等预处理指令
  // 2. 函数签名：类型关键字 + 括号 + { 或 ;
  const hasPreprocessor = /^#\s*(include|define|ifdef|ifndef|endif|pragma)/.test(line);
  const hasFunctionSig =
    /\b(int|void|char|float|double|long|short|unsigned|struct|typedef|size_t|uint\w*_t|int\w*_t)\b.*\(.*\)/.test(line) ||
    /\)\s*\{/.test(line) || // ) { 函数体开始
    /\breturn\b.*;/.test(line) || // return statement
    /^\s*\/\//.test(line); // comment line (likely a code comment, not doc text)

  if (hasPreprocessor) {
    const preview = line.length > 80 ? line.slice(0, 80) + "…" : line;
    return {
      type: "bare_c_code",
      detail: `正文中发现 C 预处理指令（裸写在段落中）："${preview}"。请用 \`\`\`c 代码块包裹所有 C 代码。`,
    };
  }
  if (hasFunctionSig) {
    const preview = line.length > 80 ? line.slice(0, 80) + "…" : line;
    return {
      type: "bare_c_code",
      detail: `正文中发现 C 函数/语句特征（裸写在段落中）："${preview}"。请用 \`\`\`c 代码块包裹所有 C 代码。`,
    };
  }
  return null;
}

function detectBareRegister(line: string): FormatIssue | null {
  // MIPS 寄存器名（含 $）
  const regPattern = /\$([vatsk][0-9]|zero|at|ra|sp|fp|gp)/gi;
  const matches = line.match(regPattern);
  if (!matches || matches.length === 0) return null;

  // 排除行内代码 `$v0` 的情况（已经被正确包裹）
  // 检查匹配到的寄存器是否在行内代码 `` ` `` 中
  for (const m of matches) {
    // 找该寄存器在行中的位置，检查是否被反引号包裹
    const idx = line.indexOf(m);
    const before = line.slice(0, idx);
    const after = line.slice(idx + m.length);
    const insideInlineCode =
      (before.match(/`[^`]*$/) !== null) &&
      (after.match(/^[^`]*`/) !== null);
    if (!insideInlineCode) {
      const preview = line.length > 80 ? line.slice(0, 80) + "…" : line;
      return {
        type: "bare_register",
        detail: `正文中发现裸寄存器 "${m}"，会被前端 LaTeX 解析吞掉 "$" 符号。请用行内代码 \`${m}\` 包裹，或放入 \`\`\`mips 代码块。片段："${preview}"`,
      };
    }
  }
  return null;
}

function detectBareLangTags(paragraphs: string[]): FormatIssue[] {
  const issues: FormatIssue[] = [];
  // 检查独立的语言标记行：单独一行的 "c" / "mips" / "text" / "python" 等
  for (const line of paragraphs) {
    if (/^(c|mips|text|python|asm|assembly|java|cpp|c\+\+|rust|go|js|javascript)$/i.test(line)) {
      issues.push({
        type: "bare_lang_tag",
        detail: `"${line}" 单独作为一行，这很可能是代码块的语言标记但没被围栏包裹。请改成 \`\`\`${line.toLowerCase()}\\n...\\n\`\`\` 的正确形式。`,
      });
    }
  }
  return issues;
}

function detectSingleLineCode(content: string): FormatIssue[] {
  const issues: FormatIssue[] = [];
  const fenceRe = /```(\w*)\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(content)) !== null) {
    const lang = m[1] || "text";
    const code = m[2];
    // 超过 120 字符且无换行 → 代码全挤在一行
    if (!code.includes("\n") && code.length > 120) {
      issues.push({
        type: "single_line_code",
        detail: `代码块(${lang})共 ${code.length} 字符但全部挤在一行，请按逻辑分行（每条指令/每行代码各自一行）。片段："${code.slice(0, 60)}…"`,
      });
    }
  }
  return issues;
}

/**
 * 将 FormatIssue[] 编译成可反馈给 LLM 重试的简短提示文本。
 * 不包含完整 step 内容，只给问题和位置，token 消耗很少。
 */
export function buildFormatErrorFeedback(issues: FormatIssue[]): string {
  if (issues.length === 0) return "";
  const lines = issues.map(
    (f, i) => `  ${i + 1}. [${f.type}] ${f.detail}`,
  );
  return (
    "⚠ 上一步骤的格式校验未通过，发现以下渲染兼容性问题：\n" +
    lines.join("\n") +
    "\n请严格按照代码块 / 行内代码规范重新生成，确保：所有代码都用 ``` 围栏包裹、每行代码独立成行、寄存器用 ` 包裹或放入代码块。"
  );
}

// ---- model_diagram 安全校验 ----
/**
 * model_diagram 安全校验：LLM 产出的 HTML/CSS 是不受信数据，
 * 在入库前先剥一层危险模式。前端 DOMPurify 是第二层防御。
 */
function validateModelDiagramPayload(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const p = raw as Partial<ModelDiagramPayload>;
  if (typeof p.html !== "string" || p.html.trim().length < 50) return false;
  if (typeof p.css !== "string" || p.css.trim().length === 0) return false;

  const combined = `${p.html}\n${p.css}`;
  // 命中任一即拒绝（大小写不敏感）
  const FORBIDDEN = [
    /<script\b/i,
    /\son\w+\s*=/i, // on*= 事件属性
    /javascript:/i,
    /<iframe\b/i,
    /<object\b/i,
    /<embed\b/i,
    /<link\b/i,
    /<meta\b/i,
    /<base\b/i,
    /@import\b/i,
    /url\(\s*['"]?\s*https?:/i, // 外部 url()
    /src\s*=\s*['"]?\s*https?:/i, // 外部资源 src
  ];
  for (const re of FORBIDDEN) {
    if (re.test(combined)) return false;
  }
  return true;
}
