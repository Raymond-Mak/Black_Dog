// OpenRouter — GPT 主模型与 Luna 轻量模型共用的 Chat Completions 接口。
import "./env";
import { fetch, ProxyAgent } from "undici";
import type { LlmClient } from "./index";
import { parseJsonLenient } from "./glmClient";

export const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
export const DEFAULT_OPENROUTER_MODEL = "openai/gpt-6.1-sol";
export const DEFAULT_OPENROUTER_LIGHT_MODEL = "openai/gpt-6-luna";

export type OpenRouterContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

type UserContent = string | OpenRouterContentPart[];

interface OpenRouterConfig {
  apiKey: string;
  baseUrl: string;
  chatModel: string;
  proxyUrl?: string;
}

interface OpenRouterClientOptions {
  maxRetries?: number;
  timeoutMs?: number;
}

type LlmError = {
  kind: "client" | "server" | "network" | "parse";
  status?: number;
  message: string;
};

function getReasoningEffort(): string {
  const effort = process.env.OPENROUTER_REASONING_EFFORT?.trim().toLowerCase();
  return effort && ["none", "minimal", "low", "medium", "high", "xhigh"].includes(effort)
    ? effort
    : "medium";
}

function getMaxOutputTokens(): number {
  const configured = Number(process.env.OPENROUTER_MAX_OUTPUT_TOKENS);
  return Number.isInteger(configured) && configured >= 1024 ? configured : 16384;
}

export class OpenRouterClient implements LlmClient {
  private maxRetries: number;
  private timeoutMs: number;
  private dispatcher?: ProxyAgent;

  constructor(
    private cfg: OpenRouterConfig,
    opts: OpenRouterClientOptions = {},
  ) {
    const configured = Number.parseInt(process.env.OPENROUTER_MAX_RETRIES ?? "", 10);
    this.maxRetries = opts.maxRetries ??
      (Number.isInteger(configured) && configured >= 0 ? configured : 1);
    const timeout = Number(process.env.OPENROUTER_TIMEOUT_MS);
    this.timeoutMs = opts.timeoutMs ??
      (Number.isInteger(timeout) && timeout > 0 ? timeout : 300_000);
    this.dispatcher = cfg.proxyUrl ? new ProxyAgent(cfg.proxyUrl) : undefined;
  }

  async completeJson(systemPrompt: string, userPrompt: string): Promise<unknown> {
    return this.complete(systemPrompt, userPrompt, true, parseJsonLenient);
  }

  async completeText(systemPrompt: string, userPrompt: UserContent): Promise<string> {
    return this.complete(systemPrompt, userPrompt, false, (raw) => raw.trim());
  }

  private async complete<T>(
    systemPrompt: string,
    userPrompt: UserContent,
    json: boolean,
    parse: (raw: string) => T,
  ): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        return parse(await this.callOnce(systemPrompt, userPrompt, json));
      } catch (error) {
        lastError = error;
        const err = error as LlmError | null;
        const retryable = err &&
          (err.kind === "server" || err.kind === "network" ||
            err.kind === "parse" || err.status === 429);
        if (!retryable || attempt === this.maxRetries) break;
      }
    }
    throw lastError instanceof Error ? lastError : new Error(
      (lastError as LlmError | null)?.message ?? "OpenRouter 请求失败",
    );
  }

  private async callOnce(sys: string, user: UserContent, json: boolean): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const resp = await fetch(
        this.cfg.baseUrl.replace(/\/+$/, "") + "/chat/completions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + this.cfg.apiKey,
          },
          body: JSON.stringify({
            model: this.cfg.chatModel,
            messages: [
              { role: "system", content: sys },
              { role: "user", content: user },
            ],
            ...(json ? { response_format: { type: "json_object" } } : {}),
            reasoning: { effort: getReasoningEffort(), exclude: true },
            max_tokens: getMaxOutputTokens(),
            stream: false,
          }),
          signal: controller.signal,
          dispatcher: this.dispatcher,
        },
      );
      if (!resp.ok) {
        const body = await resp.text().catch(() => "");
        throw {
          kind: resp.status >= 500 ? "server" : "client",
          status: resp.status,
          message: "OpenRouter HTTP " + resp.status + ": " + body.slice(0, 300),
        } as LlmError;
      }
      const data = (await resp.json()) as {
        error?: { code?: number; message?: string };
        choices?: { message?: { content?: string }; finish_reason?: string }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      // OpenRouter 也可能在 HTTP 200 内返回上游错误。
      if (data.error) {
        throw {
          kind: (data.error.code ?? 500) >= 500 ? "server" : "client",
          status: data.error.code,
          message: "OpenRouter: " + (data.error.message ?? "上游模型请求失败"),
        } as LlmError;
      }
      if (data.usage) {
        console.log("[llm] usage model=" + this.cfg.chatModel +
          " prompt=" + (data.usage.prompt_tokens ?? "?") +
          " completion=" + (data.usage.completion_tokens ?? "?") +
          " total=" + (data.usage.total_tokens ?? "?"));
      }
      if (data.choices?.[0]?.finish_reason === "length") {
        throw { kind: "client", message: "OpenRouter 输出达到 token 上限，请调高 OPENROUTER_MAX_OUTPUT_TOKENS 或减少任务批量" } as LlmError;
      }
      const content = data.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) {
        throw { kind: "parse", message: "OpenRouter 返回空 content" } as LlmError;
      }
      return content;
    } catch (error) {
      if (error && typeof error === "object" && "kind" in error) throw error;
      throw {
        kind: "network",
        message: "OpenRouter fetch error: " +
          (error instanceof Error ? error.message : String(error)),
      } as LlmError;
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createOpenRouterClientFromEnv(modelOverride?: string): OpenRouterClient | null {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey || apiKey === "your_openrouter_api_key_here") return null;
  return new OpenRouterClient({
    apiKey,
    baseUrl: process.env.OPENROUTER_BASE_URL?.trim() || DEFAULT_OPENROUTER_BASE_URL,
    chatModel: modelOverride?.trim() || process.env.OPENROUTER_CHAT_MODEL?.trim() ||
      DEFAULT_OPENROUTER_MODEL,
    proxyUrl: process.env.OPENROUTER_PROXY_URL?.trim() || undefined,
  });
}
