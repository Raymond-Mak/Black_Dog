// =====================================================
// LLM client abstraction — 多 Provider 支持
//  Provider 选择（由 LLM_PROVIDER 环境变量控制）：
//   deepseek → DeepSeek V4（deepseek-v4-pro / deepseek-v4-flash）
//   glm      → 智谱 GLM（默认 glm-5.3-flash）
//   openrouter → GPT-6.1 Sol / Luna（OpenRouter）
//   auto     → DeepSeek → GLM → OpenRouter
//  - 无 key → StubLlmClient（抛错让上层降级到 mock 生成器）
// =====================================================
import { withOutputLanguage, localText } from "../../i18n/language";
import "./env"; // side-effect: load .env before reading process.env
import { createGlmClientFromEnv } from "./glmClient";
import { createDeepSeekClientFromEnv } from "./deepseekClient";
import {
  createOpenRouterClientFromEnv,
  DEFAULT_OPENROUTER_MODEL,
  DEFAULT_OPENROUTER_LIGHT_MODEL,
} from "./openrouterClient";

export interface LlmClient {
  /** 调用大模型，要求返回 JSON。返回已解析对象。失败抛错。 */
  completeJson(systemPrompt: string, userPrompt: string): Promise<unknown>;
}

export class StubLlmClient implements LlmClient {
  async completeJson(_system: string, _user: string): Promise<unknown> {
    throw new Error(
      localText("StubLlmClient: 未配置任何 LLM Provider（DEEPSEEK_API_KEY / BIGMODEL_API_KEY / OPENROUTER_API_KEY 均未设置），LLM 不可用，使用 mock 路径。", "No model provider is configured. Set a valid API key in backend/.env and restart the backend."),
    );
  }
}

type LlmProvider = "deepseek" | "glm" | "openrouter" | "auto";

function resolveProvider(): LlmProvider {
  const raw = (process.env.LLM_PROVIDER ?? "auto").toLowerCase().trim();
  if (raw === "deepseek" || raw === "glm" || raw === "openrouter" || raw === "auto") return raw;
  console.warn(`[llm] 未知的 LLM_PROVIDER="${raw}"，fallback 到 auto`);
  return "auto";
}

/** 当前活跃的 Provider 名称（deepseek | glm | openrouter | stub） */
let activeProviderName: string = "stub";

function pickClient(): LlmClient {
  const provider = resolveProvider();

  if (provider === "openrouter") {
    const client = createOpenRouterClientFromEnv();
    if (client) {
      activeProviderName = "openrouter";
      console.log("[llm] ✅ 使用 OpenRouter（" +
        (process.env.OPENROUTER_CHAT_MODEL || DEFAULT_OPENROUTER_MODEL) + "）");
      return client;
    }
    console.warn("[llm] ⚠ LLM_PROVIDER=openrouter 但 OPENROUTER_API_KEY 未配置，切换到 auto 模式重试");
  }

  // deepseek-only 模式
  if (provider === "deepseek") {
    const ds = createDeepSeekClientFromEnv();
    if (ds) {
      activeProviderName = "deepseek";
      console.log(`[llm] ✅ 使用 DeepSeek（${process.env.DEEPSEEK_CHAT_MODEL ?? "deepseek-v4-pro"}）`);
      return ds;
    }
    console.warn("[llm] ⚠ LLM_PROVIDER=deepseek 但 DEEPSEEK_API_KEY 未配置，切换到 auto 模式重试");
  }

  // glm-only 模式
  if (provider === "glm") {
    const glm = createGlmClientFromEnv();
    if (glm) {
      activeProviderName = "glm";
      console.log(`[llm] ✅ 使用 GLM（${process.env.BIGMODEL_CHAT_MODEL ?? "glm-5.3-flash"}）`);
      return glm;
    }
    console.warn("[llm] ⚠ LLM_PROVIDER=glm 但 BIGMODEL_API_KEY 未配置，切换到 auto 模式重试");
  }

  // auto 模式（或 fallback）：优先 DeepSeek → GLM → OpenRouter → stub
  const ds = createDeepSeekClientFromEnv();
  if (ds) {
    activeProviderName = "deepseek";
    console.log(`[llm] ✅ 使用 DeepSeek（${process.env.DEEPSEEK_CHAT_MODEL ?? "deepseek-v4-pro"}）`);
    return ds;
  }

  const glm = createGlmClientFromEnv();
  if (glm) {
    activeProviderName = "glm";
    console.log(`[llm] ✅ 使用 GLM（${process.env.BIGMODEL_CHAT_MODEL ?? "glm-5.3-flash"}）`);
    return glm;
  }

  const openrouter = createOpenRouterClientFromEnv();
  if (openrouter) {
    activeProviderName = "openrouter";
    console.log("[llm] ✅ 使用 OpenRouter（" +
      (process.env.OPENROUTER_CHAT_MODEL || DEFAULT_OPENROUTER_MODEL) + "）");
    return openrouter;
  }

  activeProviderName = "stub";
  console.warn("[llm] ⚠ 未配置任何 LLM Provider，所有生成将降级到 mock");
  return new StubLlmClient();
}

export const llmClient: LlmClient = withOutputLanguage(pickClient());

// ---- 按用途区分的客户端（同一 provider，不同模型）----
// 各 purpose 读当前活跃 provider 的独立 env 变量。
// 用法：在调用处 import { llmForMaps } from "../llm" 等。
//
// OpenRouter：Maps 默认 Luna；Learning/Quiz/Tutor 默认 GPT-6.1 Sol。
//
// 注意：DeepSeek provider 目前只有单一模型，modelOverride 会被忽略，所有 purpose 都用 DEEPSEEK_CHAT_MODEL。

function pickClientForPurpose(
  purpose: string,
  glmEnvVar: string,
): LlmClient {
  // 以实际选中的 provider 为准，确保 auto / 缺 key fallback 后用途路由保持一致。
  const provider = activeProviderName;
  if (provider === "openrouter") {
    const envVar = glmEnvVar.replace("BIGMODEL_", "OPENROUTER_");
    const isLightTask = purpose === "Maps";
    const model = process.env[envVar]?.trim() ||
      (isLightTask
        ? process.env.OPENROUTER_LIGHT_MODEL?.trim() || DEFAULT_OPENROUTER_LIGHT_MODEL
        : process.env.OPENROUTER_CHAT_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL);
    console.log("[llm] ✅ " + purpose + " → OpenRouter（" + model + "）");
    return createOpenRouterClientFromEnv(model) ?? llmClient;
  }
  // DeepSeek 不支持 per-purpose 模型（v4-pro 唯一），直接复用默认 client
  if (provider === "deepseek") return llmClient;

  // GLM 模式下，优先用 purpose 专属模型
  if (provider === "glm") {
    const modelOverride = process.env[glmEnvVar];
    const glm = createGlmClientFromEnv(modelOverride);
    if (glm) {
      const finalModel =
        modelOverride?.trim() ||
        process.env.BIGMODEL_CHAT_MODEL ||
        "glm-5.3-flash";
      console.log(
        `[llm] ✅ ${purpose} → GLM（${finalModel}${
          modelOverride ? ` ← ${glmEnvVar}` : ""
        }）`,
      );
      return glm;
    }
  }
  // fallback 到默认 client（含 stub）
  return llmClient;
}

/** Map 抽取：思维模型/考试 Map/考点大纲/Map 过滤去重 */
export const llmForMaps: LlmClient = withOutputLanguage(pickClientForPurpose(
  "Maps",
  "BIGMODEL_MAP_MODEL",
));
/** Quiz 出题与评分：题库生成、Question Plan、scoring、micro_check 评分 */
export const llmForQuiz: LlmClient = withOutputLanguage(pickClientForPurpose(
  "Quiz",
  "BIGMODEL_QUIZ_MODEL",
));
/** Learning Session：学习步骤生成、学习路径编排 */
export const llmForLearning: LlmClient = withOutputLanguage(pickClientForPurpose(
  "Learning",
  "BIGMODEL_LEARNING_MODEL",
));
/** AI Tutor：聊天对话、答疑、引导 */
export const llmForTutor: LlmClient = withOutputLanguage(pickClientForPurpose(
  "Tutor",
  "BIGMODEL_TUTOR_MODEL",
));

export function isLlmAvailable(): boolean {
  return activeProviderName !== "stub";
}

/** 获取当前活跃的 LLM Provider 名称 */
export function getActiveProvider(): string {
  return activeProviderName;
}

/** 是否使用 DeepSeek */
export function isDeepSeek(): boolean {
  return activeProviderName === "deepseek";
}

/** 是否使用 GLM */
export function isGlm(): boolean {
  return activeProviderName === "glm";
}
