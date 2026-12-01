import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createServer } from "node:http";
import { connect } from "node:net";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { OpenRouterClient, createOpenRouterClientFromEnv } from "../src/services/llm/openrouterClient";

const run = promisify(execFile);
const requests: { url?: string; authorization?: string; body: any }[] = [];
let replies: { status?: number; body?: unknown; delay?: number; disconnect?: boolean }[] = [];
let baseUrl = "";
const success = { choices: [{ message: { content: '{"ok":true}' } }] };
const server = createServer(async (req, res) => {
  let raw = "";
  for await (const part of req) raw += part;
  requests.push({ url: req.url, authorization: req.headers.authorization, body: JSON.parse(raw) });
  const reply = replies.shift() ?? {};
  if (reply.disconnect) { req.socket.destroy(); return; }
  const send = () => {
    res.writeHead(reply.status ?? 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(reply.body ?? success));
  };
  if (reply.delay) setTimeout(send, reply.delay); else send();
});

before(async () => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert(address && typeof address !== "string");
  baseUrl = "http://127.0.0.1:" + address.port + "/api/v1";
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((done) => server.close(() => done()));
});
beforeEach(() => {
  requests.length = 0;
  replies = [];
  process.env.OPENROUTER_REASONING_EFFORT = "medium";
  process.env.OPENROUTER_MAX_OUTPUT_TOKENS = "16384";
  process.env.OPENROUTER_MAX_RETRIES = "1";
  process.env.OPENROUTER_PROXY_URL = "";
});
function client(options: { timeoutMs?: number; maxRetries?: number } = {}) {
  return new OpenRouterClient({ apiKey: "test-key", baseUrl: baseUrl + "/", chatModel: "openai/gpt-6.1-sol" }, options);
}

test("JSON 请求使用 OpenRouter medium、正确鉴权与输出预算", async () => {
  assert.deepEqual(await client().completeJson("Return JSON", "test"), { ok: true });
  assert.equal(requests[0].url, "/api/v1/chat/completions");
  assert.equal(requests[0].authorization, "Bearer test-key");
  assert.deepEqual(requests[0].body.reasoning, { effort: "medium", exclude: true });
  assert.deepEqual(requests[0].body.response_format, { type: "json_object" });
  assert.equal(requests[0].body.max_tokens, 16384);
  assert.equal(requests[0].body.stream, false);
  for (const key of ["thinking", "reasoning_effort", "temperature", "top_p"]) {
    assert.equal(key in requests[0].body, false);
  }
});

test("支持 JSON 围栏和字符串包装的兼容解析", async () => {
  const fence = String.fromCharCode(96).repeat(3);
  for (const content of [
    fence + 'json\n{"ok":true}\n' + fence,
    'Here is JSON: ' + JSON.stringify({ result: JSON.stringify({ ok: true }) }),
  ]) {
    replies = [{ body: { choices: [{ message: { content } }] } }];
    assert.deepEqual(await client().completeJson("JSON", "test"), { ok: true });
  }
});

test("JSON 解析失败、空回复、5xx 和 429 会重试一次", async () => {
  for (const reply of [
    { body: { choices: [{ message: { content: "invalid json" } }] } },
    { body: { choices: [{ message: { content: " " } }] } },
    { status: 503, body: { error: "busy" } },
    { status: 429, body: { error: "rate limit" } },
    { body: { error: { code: 503, message: "upstream busy" } } },
    { disconnect: true },
  ]) {
    requests.length = 0;
    replies = [reply, {}];
    assert.deepEqual(await client().completeJson("JSON", "test"), { ok: true });
    assert.equal(requests.length, 2);
  }
});

test("401/402/400 不重试，持续故障受最大重试数限制", async () => {
  for (const status of [401, 402, 400]) {
    requests.length = 0;
    replies = [{ status, body: { error: "denied" } }];
    await assert.rejects(client().completeJson("JSON", "test"), new RegExp("HTTP " + status));
    assert.equal(requests.length, 1);
  }
  requests.length = 0;
  replies = [{ status: 503 }, { status: 503 }];
  await assert.rejects(client().completeJson("JSON", "test"), /HTTP 503/);
  assert.equal(requests.length, 2);
});

test("超时会中止请求", async () => {
  replies = [{ delay: 150 }];
  await assert.rejects(client({ timeoutMs: 40, maxRetries: 0 }).completeJson("JSON", "test"), /OpenRouter fetch error/);
  assert.equal(requests.length, 1);
});

test("视觉请求保留图片内容并返回 Markdown，不强制 JSON", async () => {
  replies = [{ body: { choices: [{ message: { content: "  # Notes  " } }] } }];
  const content = [{ type: "image_url" as const, image_url: { url: "data:image/png;base64,AA==" } }];
  assert.equal(await client().completeText("OCR", content), "# Notes");
  assert.deepEqual(requests[0].body.messages[1].content, content);
  assert.equal("response_format" in requests[0].body, false);
});

test("工厂处理空 key / 占位符并接受模型覆盖和配置", async () => {
  process.env.OPENROUTER_API_KEY = " ";
  assert.equal(createOpenRouterClientFromEnv(), null);
  process.env.OPENROUTER_API_KEY = "your_openrouter_api_key_here";
  assert.equal(createOpenRouterClientFromEnv(), null);
  process.env.OPENROUTER_API_KEY = " test-key ";
  process.env.OPENROUTER_BASE_URL = baseUrl;
  process.env.OPENROUTER_MAX_OUTPUT_TOKENS = "8192";
  process.env.OPENROUTER_REASONING_EFFORT = "low";
  await createOpenRouterClientFromEnv("openai/gpt-6-luna")!.completeJson("JSON", "test");
  assert.equal(requests[0].body.model, "openai/gpt-6-luna");
  assert.equal(requests[0].body.max_tokens, 8192);
  assert.equal(requests[0].body.reasoning.effort, "low");
});

async function route(env: Record<string, string>, vision = false) {
  const cleanEnv = { ...process.env };
  for (const key of Object.keys(cleanEnv)) {
    if (/^(OPENROUTER_|BIGMODEL_|DEEPSEEK_|GLM_)/.test(key)) cleanEnv[key] = "";
  }
  const code = [
    'const llm = require("./src/services/llm/index.ts");',
    'const { visionClient } = require("./src/services/llm/visionClient.ts");',
    '(async () => {',
    'console.log("ACTIVE=" + llm.getActiveProvider());',
    'if (llm.isLlmAvailable()) {',
    'for (const key of ["llmClient","llmForMaps","llmForQuiz","llmForLearning","llmForTutor"]) await llm[key].completeJson("JSON", "test");',
    vision ? 'await visionClient.extract({ images: Array(6).fill("data:image/png;base64,AA==") });' : '',
    '}',
    '})().catch(e => { console.error(e.message); process.exitCode = 1; });',
  ].join("\n");
  return run(process.execPath, ["--require", "tsx/cjs", "-e", code], {
    cwd: resolve(__dirname, ".."),
    timeout: 20000,
    env: { ...cleanEnv, LLM_PROVIDER: "openrouter", OPENROUTER_API_KEY: "test-key",
      OPENROUTER_BASE_URL: baseUrl, BIGMODEL_BASE_URL: baseUrl, DEEPSEEK_BASE_URL: baseUrl,
      OPENROUTER_MAX_RETRIES: "0", GLM_MAX_RETRIES: "0", ...env },
  });
}

test("显式 OpenRouter 覆盖其他 provider，所有用途和分批图片可只用一个 key", async () => {
  const result = await route({ DEEPSEEK_API_KEY: "test-ds", BIGMODEL_API_KEY: "test-glm" }, true);
  assert.match(result.stdout, /ACTIVE=openrouter/);
  assert.deepEqual(requests.map((r) => r.body.model), [
    "openai/gpt-6.1-sol", "openai/gpt-6-luna", "openai/gpt-6.1-sol",
    "openai/gpt-6.1-sol", "openai/gpt-6.1-sol", "openai/gpt-6.1-sol", "openai/gpt-6.1-sol",
  ]);
  assert.equal(requests[5].body.messages[1].content.length, 6);
  assert.equal(requests[6].body.messages[1].content.length, 2);
});

test("用途专属模型、主模型和轻量模型配置均生效", async () => {
  await route({ OPENROUTER_CHAT_MODEL: "main-test", OPENROUTER_LIGHT_MODEL: "light-test",
    OPENROUTER_MAP_MODEL: "map-test", OPENROUTER_LEARNING_MODEL: "learning-test",
    OPENROUTER_TUTOR_MODEL: "tutor-test", OPENROUTER_VISION_MODEL: "vision-test" }, true);
  assert.deepEqual(requests.map((r) => r.body.model), [
    "main-test", "map-test", "main-test", "learning-test", "tutor-test", "vision-test", "vision-test",
  ]);
});

test("Learning 和图片使用主模型，不被轻量模型设置覆盖", async () => {
  await route({ OPENROUTER_CHAT_MODEL: "main-sol", OPENROUTER_LIGHT_MODEL: "light-luna" }, true);
  assert.deepEqual(requests.map((r) => r.body.model), [
    "main-sol", "light-luna", "main-sol", "main-sol", "main-sol", "main-sol", "main-sol",
  ]);
});

test("auto 保持 DeepSeek 优先，各用途不被 GLM key 抢占", async () => {
  const result = await route({ LLM_PROVIDER: "auto", DEEPSEEK_API_KEY: "test-ds",
    BIGMODEL_API_KEY: "test-glm", DEEPSEEK_CHAT_MODEL: "ds-test" });
  assert.match(result.stdout, /ACTIVE=deepseek/);
  assert.deepEqual(requests.map((r) => r.body.model), Array(5).fill("ds-test"));
});

test("auto 保持 GLM 用途模型并可在仅有 OpenRouter key 时选中 GPT", async () => {
  let result = await route({ LLM_PROVIDER: "auto", BIGMODEL_API_KEY: "test-glm",
    BIGMODEL_CHAT_MODEL: "glm-test", BIGMODEL_MAP_MODEL: "glm-map" });
  assert.match(result.stdout, /ACTIVE=glm/);
  assert.deepEqual(requests.map((r) => r.body.model), ["glm-test", "glm-map", "glm-test", "glm-test", "glm-test"]);
  requests.length = 0;
  result = await route({ LLM_PROVIDER: "auto" });
  assert.match(result.stdout, /ACTIVE=openrouter/);
  assert.equal(requests[1].body.model, "openai/gpt-6-luna");
});

test("显式 provider 缺 key 时沿用实际 fallback provider 的用途模型", async () => {
  const result = await route({ LLM_PROVIDER: "deepseek", BIGMODEL_API_KEY: "test-glm",
    BIGMODEL_CHAT_MODEL: "glm-test", BIGMODEL_MAP_MODEL: "glm-map" });
  assert.match(result.stdout, /ACTIVE=glm/);
  assert.equal(requests[1].body.model, "glm-map");
  requests.length = 0;
  const fallback = await route({ LLM_PROVIDER: "glm" }, true);
  assert.match(fallback.stdout, /ACTIVE=openrouter/);
  assert.equal(requests[5].body.model, "openai/gpt-6.1-sol");
});

test("没有任何 key 时仍使用 stub，不发出 HTTP 请求", async () => {
  const result = await route({ OPENROUTER_API_KEY: "", DEEPSEEK_API_KEY: "", BIGMODEL_API_KEY: "" });
  assert.match(result.stdout, /ACTIVE=stub/);
  assert.equal(requests.length, 0);
});

test("HTTP 代理通过 CONNECT 转发 OpenRouter 请求", async () => {
  const proxy = createServer();
  const sockets = new Set<import("node:stream").Duplex>();
  let tunnels = 0;
  proxy.on("connect", (req, socket, head) => {
    tunnels++;
    const target = new URL("http://" + req.url);
    const upstream = connect(Number(target.port), target.hostname, () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    sockets.add(socket);
    sockets.add(upstream);
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  await new Promise<void>((done) => proxy.listen(0, "127.0.0.1", done));
  const address = proxy.address();
  assert(address && typeof address !== "string");
  try {
    const proxied = new OpenRouterClient({
      apiKey: "test-key", baseUrl, chatModel: "openai/gpt-6.1-sol",
      proxyUrl: "http://127.0.0.1:" + address.port,
    });
    assert.deepEqual(await proxied.completeJson("JSON", "test"), { ok: true });
    assert.equal(tunnels, 1);
    assert.equal(requests[0].authorization, "Bearer test-key");
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((done) => proxy.close(() => done()));
  }
});

 test("输出截断明确报错，不重复相同预算的请求", async () => {
  replies = [{ body: { choices: [{ message: { content: '{\"ok\":true}' }, finish_reason: "length" }] } }];
  await assert.rejects(client().completeJson("JSON", "test"), /token 上限/);
  assert.equal(requests.length, 1);
});

test("填空同义答案复核，同时保留精确匹配与错误答案判定", async () => {
  process.env.LLM_PROVIDER = "openrouter";
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.OPENROUTER_BASE_URL = baseUrl;
  const { scoreMicroCheck } = await import("../src/services/learning/microCheckScorer");
  const question = { id: "blank-1", type: "blank" as const, stem: "仅受两处外力且平衡的构件称为____。", correctAnswer: "二力杆", targetConcepts: ["二力构件"], totalPoints: 1 };
  let result = await scoreMicroCheck([question], [{ questionId: question.id, answer: "二力杆" }]);
  assert.equal(result.results[0].correct, true);
  assert.equal(requests.length, 0);
  result = await scoreMicroCheck([{ ...question, acceptableVariants: [" 二力构件 "] }], [{ questionId: question.id, answer: "二力构件" }]);
  assert.equal(result.results[0].correct, true);
  assert.equal(requests.length, 0);
  replies = [{ body: { choices: [{ message: { content: JSON.stringify({ score: 1, scoringReason: "二力构件与二力杆为等价术语。", detectedErrors: [] }) } }] } }];
  result = await scoreMicroCheck([question], [{ questionId: question.id, answer: "二力构件" }]);
  assert.equal(result.results[0].correct, true);
  assert.equal(requests.length, 1);
  replies = [{ body: { choices: [{ message: { content: JSON.stringify({ score: 0, scoringReason: "三力杆与二力杆不是同一概念。", detectedErrors: [{ concept: "二力构件", errorType: "concept", description: "概念不同" }] }) } }] } }];
  result = await scoreMicroCheck([question], [{ questionId: question.id, answer: "三力杆" }]);
  assert.equal(result.results[0].correct, false);
  assert.equal(requests.length, 2);
});
