// =====================================================
// DeepSeek client — OpenAI 兼容 API 格式
//  见 deepseek接入.md：base_url https://api.deepseek.com
//  - 支持 deepseek-v4-pro / deepseek-v4-flash
//  - thinking 模式（reasoning_effort + extra_body.thinking）
//  - response_format: json_object
//  - JSON parse + 失败重试 1 次（与 GlmClient 一致）
// =====================================================

import type { LlmClient } from "./index";
import { parseJsonLenient } from "./glmClient";

interface DeepSeekConfig {
  apiKey: string;
  baseUrl: string;
  chatModel: string;
  /** thinking/reasoning 模式：enabled | disabled | auto | 空字符串（不传） */
  thinkingMode?: string;
}

export interface DeepSeekClientOptions {
  maxRetries?: number;
  timeoutMs?: number;
}

export class DeepSeekClient implements LlmClient {
  private cfg: DeepSeekConfig;
  private maxRetries: number;
  private timeoutMs: number;

  constructor(cfg: DeepSeekConfig, opts: DeepSeekClientOptions = {}) {
    this.cfg = cfg;
    this.maxRetries = opts.maxRetries ?? 1;
    // deepseek-v4-pro 是 reasoning 模型，长生成留足超时
    this.timeoutMs = opts.timeoutMs ?? 300_000;
  }

  async completeJson(systemPrompt: string, userPrompt: string): Promise<unknown> {
    let lastErr: unknown = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const raw = await this.callOnce(systemPrompt, userPrompt);
        return parseJsonLenient(raw);
      } catch (e) {
        lastErr = e;
        if (!isRetryable(e) || attempt === this.maxRetries) break;
      }
    }
    throw lastErr instanceof Error
      ? lastErr
      : new Error(
          `DeepSeek client: all attempts failed — ${
            (lastErr as LlmError | null)?.message ?? "unknown"
          }`,
        );
  }

  private async callOnce(sys: string, user: string): Promise<string> {
    const url = `${this.cfg.baseUrl.replace(/\/$/, "")}/chat/completions`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    // 构建请求体
    const body: Record<string, unknown> = {
      model: this.cfg.chatModel,
      messages: [
        { role: "system", content: sys },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
      stream: false,
    };

    // DeepSeek V4 thinking/reasoning 模式
    if (this.cfg.thinkingMode) {
      body.reasoning_effort =
        this.cfg.thinkingMode === "enabled" ? "high" : "low";
      body.extra_body = {
        thinking: {
          type: this.cfg.thinkingMode === "enabled" ? "enabled" : "disabled",
        },
      };
    }

    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.cfg.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const respBody = await resp.text().catch(() => "");
        const e: LlmError = {
          kind: resp.status >= 500 ? "server" : "client",
          status: resp.status,
          message: `DeepSeek HTTP ${resp.status}: ${respBody.slice(0, 300)}`,
        };
        throw e;
      }
      const data = (await resp.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const content = data?.choices?.[0]?.message?.content;
      if (!content) {
        throw {
          kind: "parse",
          message: "DeepSeek 返回空 content",
        } as LlmError;
      }
      return content;
    } catch (e) {
      if (e && typeof e === "object" && "kind" in e) throw e;
      const msg = e instanceof Error ? e.message : String(e);
      const wrapped: LlmError = {
        kind: "network",
        message: `DeepSeek fetch error: ${msg}`,
      };
      throw wrapped;
    } finally {
      clearTimeout(timer);
    }
  }
}

// ---- factory: 从 env 构造 DeepSeek client ----
export function createDeepSeekClientFromEnv(): DeepSeekClient | null {
  const apiKey = process.env.DEEPSEEK_API_KEY ?? "";
  if (!apiKey || apiKey === "your_deepseek_api_key_here") return null;
  return new DeepSeekClient({
    apiKey,
    baseUrl: process.env.DEEPSEEK_BASE_URL ?? "https://api.deepseek.com",
    chatModel: process.env.DEEPSEEK_CHAT_MODEL ?? "deepseek-v4-pro",
    thinkingMode: (process.env.DEEPSEEK_THINKING_MODE ?? "").trim() || undefined,
  });
}

// ---- helpers (mirrored from glmClient) ----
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
  return false;
}
