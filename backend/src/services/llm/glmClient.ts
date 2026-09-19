// =====================================================
// Phase 4: GLM (智谱 BigModel) chat client
//  - 智谱开放平台通用 API（非 GLM Coding Plan 专用端点）
//  - 默认使用原生多模态模型 glm-5.3-flash
//  - 强制 response_format: json_object
//  - JSON parse + 失败重试 1 次（plan §13.1）
//  - 无 API key → 抛错，由上层降级到 mock
// =====================================================

import type { LlmClient } from "./index";

interface GlmConfig {
  apiKey: string;
  baseUrl: string;
  chatModel: string;
}

export const DEFAULT_GLM_BASE_URL = "https://open.bigmodel.cn/api/paas/v4";
export const DEFAULT_GLM_MODEL = "glm-5.3-flash";

export interface GlmClientOptions {
  /** 最大重试次数（不含首次）。plan §13.1 默认 1。 */
  maxRetries?: number;
  /** 单次请求超时（ms） */
  timeoutMs?: number;
}

let processRequestCount = 0;

/**
 * 进程级共享预算：文本与视觉请求都必须先占用一个名额。
 * 设置 GLM_MAX_REQUESTS_PER_PROCESS=0 可完全禁止真实调用。
 */
export function claimGlmRequestBudget(): void {
  const maxRequests = Number.parseInt(
    process.env.GLM_MAX_REQUESTS_PER_PROCESS ?? "",
    10,
  );
  if (
    Number.isInteger(maxRequests) &&
    maxRequests >= 0 &&
    processRequestCount >= maxRequests
  ) {
    throw {
      kind: "client",
      message: `GLM request budget exhausted (${processRequestCount}/${maxRequests})`,
    } as LlmError;
  }
  processRequestCount += 1;
}

export function getGlmMaxOutputTokens(): number {
  const configured = Number.parseInt(
    process.env.GLM_MAX_OUTPUT_TOKENS ?? "",
    10,
  );
  return Number.isInteger(configured) && configured >= 1024 ? configured : 4096;
}

export function getGlmReasoningEffort(): "low" | "high" | "max" {
  const normalized = process.env.GLM_REASONING_EFFORT?.trim().toLowerCase();
  if (normalized === "high" || normalized === "max") return normalized;
  // 余额敏感场景默认 low；GLM-5.3-Flash 不支持关闭 thinking。
  return "low";
}

export class GlmClient implements LlmClient {
  private cfg: GlmConfig;
  private maxRetries: number;
  private timeoutMs: number;

  constructor(cfg: GlmConfig, opts: GlmClientOptions = {}) {
    this.cfg = cfg;
    const envRetries = Number.parseInt(process.env.GLM_MAX_RETRIES ?? "", 10);
    this.maxRetries =
      opts.maxRetries ??
      (Number.isInteger(envRetries) && envRetries >= 0 ? envRetries : 1);
    // GLM-5.3-Flash 会进行推理，长生成（如 Map 抽取）需留足时间。
    this.timeoutMs = opts.timeoutMs ?? 300_000;
  }

  /** 主入口：调用 chat completion，返回解析后的 JSON 对象 */
  async completeJson(systemPrompt: string, userPrompt: string): Promise<unknown> {
    let lastErr: unknown = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const raw = await this.callOnce(systemPrompt, userPrompt);
        return parseJsonLenient(raw);
      } catch (e) {
        lastErr = e;
        // 仅对可重试错误重试（网络/5xx/JSON 解析失败）
        if (!isRetryable(e) || attempt === this.maxRetries) break;
      }
    }
    throw lastErr instanceof Error
      ? lastErr
      : new Error(
          `GLM client: all attempts failed — ${
            (lastErr as LlmError | null)?.message ?? "unknown"
          }`,
        );
  }

  private async callOnce(sys: string, user: string): Promise<string> {
    claimGlmRequestBudget();
    // 显式限制单次输出，避免异常长回复导致不可控计费；复杂任务可通过 env 调高。
    const maxTokens = getGlmMaxOutputTokens();
    const reasoningEffort = getGlmReasoningEffort();

    const url = `${this.cfg.baseUrl.replace(/\/$/, "")}/chat/completions`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: this.cfg.chatModel,
          messages: [
            { role: "system", content: sys },
            { role: "user", content: user },
          ],
          response_format: { type: "json_object" },
          thinking: { type: "enabled", clear_thinking: false },
          reasoning_effort: reasoningEffort,
          max_tokens: maxTokens,
          stream: false,
          temperature: 1,
          top_p: 0.95,
        }),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const body = await resp.text().catch(() => "");
        const e: LlmError = {
          kind: resp.status >= 500 ? "server" : "client",
          status: resp.status,
          message: `GLM HTTP ${resp.status}: ${body.slice(0, 300)}`,
        };
        throw e;
      }
      const data = (await resp.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };
      if (data.usage) {
        console.log(
          `[llm] usage model=${this.cfg.chatModel} prompt=${data.usage.prompt_tokens ?? "?"} completion=${data.usage.completion_tokens ?? "?"} total=${data.usage.total_tokens ?? "?"}`,
        );
      }
      const content = data?.choices?.[0]?.message?.content;
      if (!content) {
        throw {
          kind: "parse",
          message: "GLM 返回空 content",
        } as LlmError;
      }
      return content;
    } catch (e) {
      // fetch 网络错误 / abort → 包装成可重试的 LlmError
      if (e && typeof e === "object" && "kind" in e) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      const aborted = e instanceof Error && e.name === "AbortError";
      const wrapped: LlmError = {
        kind: aborted ? "network" : "network",
        message: `GLM fetch error: ${msg}`,
      };
      throw wrapped;
    } finally {
      clearTimeout(timer);
    }
  }
}

// ---- factory: 从 env 构造 GLM client ----
// modelOverride 让调用方为不同任务（Map/Quiz/Tutor/Learning）指定不同模型；
// 不传则回退到 BIGMODEL_CHAT_MODEL（兼容旧用法）。
export function createGlmClientFromEnv(modelOverride?: string): GlmClient | null {
  const apiKey = process.env.BIGMODEL_API_KEY ?? "";
  if (!apiKey) return null;
  const chatModel =
    modelOverride?.trim() ||
    process.env.BIGMODEL_CHAT_MODEL ||
    DEFAULT_GLM_MODEL;
  return new GlmClient({
    apiKey,
    baseUrl: process.env.BIGMODEL_BASE_URL ?? DEFAULT_GLM_BASE_URL,
    chatModel,
  });
}

// ---- helpers ----
type LlmError =
  | { kind: "server"; status: number; message: string }
  | { kind: "client"; status: number; message: string }
  | { kind: "parse"; message: string }
  | { kind: "network"; message: string };

function isRetryable(e: unknown): boolean {
  const err = e as LlmError;
  if (!err || typeof err !== "object") return false;
  if (err.kind === "server" || err.kind === "network" || err.kind === "parse")
    return true;
  return false; // client (4xx) 不重试
}

/**
 * 容错 JSON 解析：
 *  1. 直接 JSON.parse
 *  2. 失败则尝试提取 ```json fenced block
 *  3. 失败则尝试定位第一个 { 到最后一个 } 的子串
 */
export function parseJsonLenient(raw: string): unknown {
  const trimmed = raw.trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    // try fenced
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (fenced) {
      try {
        parsed = JSON.parse(fenced[1].trim());
      } catch {
        /* fall through */
      }
    }
    if (parsed === undefined) {
      // try brace extraction
      const first = trimmed.indexOf("{");
      const last = trimmed.lastIndexOf("}");
      if (first !== -1 && last !== -1 && last > first) {
        const slice = trimmed.slice(first, last + 1);
        try {
          parsed = JSON.parse(slice);
        } catch {
          /* fall through */
        }
      }
    }
  }

  if (parsed !== undefined) {
    return unwrapJsonStringEnvelope(parsed);
  }

  const e: LlmError = {
    kind: "parse",
    message: `无法解析为 JSON: ${trimmed.slice(0, 200)}`,
  };
  throw e;
}

/**
 * GLM-5.3-Flash 偶尔会把目标 JSON 作为字符串放进单字段 envelope：
 *   {"answer":"{\"title\":...,\"branches\":[...]}"}
 * 仅当对象恰好只有一个包装字段，且字段值本身能解析为 JSON 时才展开，
 * 避免误伤业务本身合法的 answer/content 字段。
 */
function unwrapJsonStringEnvelope(value: unknown): unknown {
  let current = value;
  const wrapperKeys = new Set(["answer", "content", "data", "output", "result"]);
  for (let depth = 0; depth < 2; depth += 1) {
    if (!current || typeof current !== "object" || Array.isArray(current)) break;
    const record = current as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length !== 1 || !wrapperKeys.has(keys[0])) break;
    const nested = record[keys[0]];
    if (typeof nested !== "string") break;
    try {
      current = JSON.parse(nested.trim());
    } catch {
      break;
    }
  }
  return current;
}
