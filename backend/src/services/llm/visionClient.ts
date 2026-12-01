// =====================================================
// Phase 5+ 多模态 LLM client（GLM / OpenRouter）
//  - 用于 .png/.jpg/.pdf 等图片型资料的文本抽取
//  - OpenAI 兼容：messages[].content 是数组，含 {type:"image_url", image_url:{url:"data:image/png;base64,..."}}
//  - 强制输出 markdown，方便直接存入 Material.rawText
//  - 无 API key → 抛错；调用方降级处理
// =====================================================
import "./env"; // load .env first
import { getActiveProvider } from "./index";
import {
  createOpenRouterClientFromEnv,
  DEFAULT_OPENROUTER_MODEL,
  OpenRouterClient,
} from "./openrouterClient";
import type { OpenRouterContentPart } from "./openrouterClient";
import {
  claimGlmRequestBudget,
  DEFAULT_GLM_BASE_URL,
  DEFAULT_GLM_MODEL,
  getGlmMaxOutputTokens,
  getGlmReasoningEffort,
} from "./glmClient";

export interface VisionRequest {
  /** 单张或多张图片，dataURI 形式 "data:image/png;base64,..." */
  images: string[];
  /** 提取指令；默认让 LLM 把图片里的文字、公式、表格全部转 markdown */
  prompt?: string;
}

export class VisionClient {
  private apiKey: string;
  private baseUrl: string;
  private model: string;
  private timeoutMs: number;
  private openrouter: OpenRouterClient | null;
  private useOpenRouter: boolean;

  constructor() {
    this.useOpenRouter = getActiveProvider() === "openrouter";
    this.openrouter = this.useOpenRouter
      ? createOpenRouterClientFromEnv(
          process.env.OPENROUTER_VISION_MODEL?.trim() ||
          process.env.OPENROUTER_CHAT_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL,
        )
      : null;
    this.apiKey = process.env.BIGMODEL_API_KEY ?? "";
    this.baseUrl = process.env.BIGMODEL_BASE_URL ?? DEFAULT_GLM_BASE_URL;
    this.model = process.env.BIGMODEL_VISION_MODEL ?? DEFAULT_GLM_MODEL;
    this.timeoutMs = 300_000; // 5 min，多图推理慢
  }

  isAvailable(): boolean {
    return this.useOpenRouter ? this.openrouter !== null : this.apiKey.length > 0;
  }

  async extract({ images, prompt }: VisionRequest): Promise<string> {
    if (!this.isAvailable()) {
      throw new Error("VisionClient: 请配置 OPENROUTER_API_KEY（OpenRouter）或 BIGMODEL_API_KEY（GLM）");
    }
    if (images.length === 0) {
      throw new Error("VisionClient: 至少需要 1 张图片");
    }
    // 控制单次请求体大小；多图超过 5 张时主动分批。
    const batches = chunk(images, 5);
    const parts: string[] = [];
    for (let i = 0; i < batches.length; i++) {
      const text = await this.callOnce(batches[i], prompt, i + 1, batches.length);
      parts.push(text);
    }
    return parts.join("\n\n---\n\n");
  }

  private async callOnce(
    imgs: string[],
    prompt: string | undefined,
    batchIdx: number,
    totalBatches: number,
  ): Promise<string> {
    const sys =
      "你是课件与笔记的文字转录助手。用户提供的是他本人的课程幻灯片、讲义、教材页、手写笔记的照片，已授权你把图片中的内容完整转录为 Markdown。\n" +
      "要求：\n" +
      "1. 尽可能完整、逐字地转录所有可见文字（中英文混排保持原样）。\n" +
      "2. 标题用 # ## ###，列表用 -，表格用 markdown 表格，公式用 $...$ 或 $$...$$。\n" +
      "3. 流程图/示意图：用文字描述其结构，例如“流程图：A → B → C”。\n" +
      "4. 必须尽力输出，禁止拒绝、禁止回复“无法提取/无法识别”。若某处模糊或被遮挡，照常转录能看清的部分，仅在该处标注 [模糊]；只有整页确实完全无文字时，再用一两句话概括页面主题。\n" +
      "5. 只输出 Markdown 本身，不要 ```markdown``` 围栏，不要任何前言、解释或导读。";

    const content: OpenRouterContentPart[] = [
      {
        type: "text",
        text:
          prompt ??
          `请提取图片中的全部内容。${totalBatches > 1 ? `(第 ${batchIdx}/${totalBatches} 批)` : ""}`,
      },
      ...imgs.map((url): OpenRouterContentPart => ({ type: "image_url", image_url: { url } })),
    ];

    if (this.openrouter) {
      return this.openrouter.completeText(sys, content);
    }
    claimGlmRequestBudget();

    const url = `${this.baseUrl.replace(/\/$/, "")}/chat/completions`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: "system", content: sys },
            { role: "user", content },
          ],
          thinking: { type: "enabled", clear_thinking: false },
          reasoning_effort: getGlmReasoningEffort(),
          max_tokens: getGlmMaxOutputTokens(),
          stream: false,
          temperature: 1,
          top_p: 0.95,
        }),
        signal: controller.signal,
      });

      if (!resp.ok) {
        const body = await resp.text().catch(() => "");
        throw new Error(`GLM Vision HTTP ${resp.status}: ${body.slice(0, 300)}`);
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
          `[llm] usage model=${this.model} prompt=${data.usage.prompt_tokens ?? "?"} completion=${data.usage.completion_tokens ?? "?"} total=${data.usage.total_tokens ?? "?"}`,
        );
      }
      const out = data?.choices?.[0]?.message?.content;
      if (!out || !out.trim()) {
        throw new Error("GLM Vision 返回空 content");
      }
      return out.trim();
    } finally {
      clearTimeout(timer);
    }
  }
}

export const visionClient = new VisionClient();

// ---- helpers ----
function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
