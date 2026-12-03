import { getLanguage } from "../../i18n/language";
// =====================================================
// PLAN §10.5 / §16.2 — AI Tutor Chat
//  - 带 branch / step / Materials chunks / weakConcepts 调 LLM
//  - 无 LLM 时走规则兜底，保证有回答
// =====================================================
import type {
  AnswerRecord,
  AnyQuestion,
  EvidenceSource,
  LearnerProfile,
  LearningSession,
  MapBranch,
  QuizSession,
  TutorChatResponse,
} from "../../types";
import { findMapByBranch, getBranchForUser, getProfile, listRecordsByBranch } from "../../db/repository";
import { isLlmAvailable, llmForTutor as llmClient } from "../llm";
import {
  RESULT_TUTOR_SYSTEM_PROMPT,
  TUTOR_CHAT_SYSTEM_PROMPT,
  buildResultTutorUserPrompt,
  buildTutorChatUserPrompt,
  type ResultTutorPromptInput,
} from "./learningPrompts";
import { retrieveForLearningStep, searchMaterialChunks, toEvidenceSources } from "./learningRetriever";

export interface TutorChatParams {
  userId: string;
  session: LearningSession;
  message: string;
  currentStepId: string;
  historyMessages?: { role: "user" | "assistant"; content: string }[];
}

export async function answerTutorQuestion(
  params: TutorChatParams,
): Promise<TutorChatResponse> {
  const { userId, session, message, currentStepId } = params;

  const branch = getBranchForUser(userId, session.branchId);
  if (!branch) {
    return fallbackAnswer(message, session.modelName, []);
  }
  const step =
    session.steps.find((s) => s.id === currentStepId) ?? session.steps[0];
  if (!step) {
    return fallbackAnswer(message, session.modelName, []);
  }

  const profile: LearnerProfile | null = getProfile(userId);
  const weakConcepts =
    profile?.branchStats.find((b) => b.branchId === branch.id)
      ?.recentWeakConcepts ?? [];

  // PLAN §10.5 检索 Materials（限定本文件夹）
  const parentMap = findMapByBranch(userId, session.branchId);
  const chunks = await retrieveForLearningStep({
    userId,
    branch,
    stepType: step.type,
    learnerProfile: profile,
    topK: 30,
    folderId: parentMap?.folderId ?? null,
  });

  if (!isLlmAvailable()) {
    return fallbackAnswer(message, branch.modelName, toEvidenceSources(chunks));
  }

  try {
    const raw = await llmClient.completeJson(
      TUTOR_CHAT_SYSTEM_PROMPT,
      buildTutorChatUserPrompt({
        branch,
        step,
        subjectArea: session.subjectArea,
        learningModes: session.learningModes,
        weakConcepts,
        chunks: chunks.map((c) => ({
          title: c.title,
          section: c.section,
          text: c.text,
        })),
        message,
        chatHistory: params.historyMessages,
      }),
    );
    const parsed = parseTutorResponse(raw);
    if (parsed) return parsed;
    return fallbackAnswer(message, branch.modelName, toEvidenceSources(chunks));
  } catch {
    return fallbackAnswer(message, branch.modelName, toEvidenceSources(chunks));
  }
}

function parseTutorResponse(raw: unknown): TutorChatResponse | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const answer = typeof o.answer === "string" ? o.answer : "";
  if (!answer) return null;
  const citedChunks: EvidenceSource[] = Array.isArray(o.citedChunks)
    ? (o.citedChunks as unknown[])
        .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
        .map((x) => ({
          title: typeof x.title === "string" ? x.title : "未命名",
          section: typeof x.section === "string" ? x.section : undefined,
          quote: typeof x.quote === "string" ? x.quote : undefined,
        }))
    : [];
  const suggestedFollowups = Array.isArray(o.suggestedFollowups)
    ? (o.suggestedFollowups as unknown[])
        .map((v) => (typeof v === "string" ? v : ""))
        .filter(Boolean)
    : defaultFollowups();
  return { answer, citedChunks, suggestedFollowups };
}

function fallbackAnswer(
  message: string,
  modelName: string,
  citedChunks: EvidenceSource[],
): TutorChatResponse {
  if (getLanguage() === "en") return {
    answer: "Black Dog could not reach the configured model or get a valid answer. Check your model settings and try again. You can still review the saved lesson and source material.",
    citedChunks: citedChunks.slice(0, 2),
    suggestedFollowups: ["Explain this step", "Give me an example", "Help me review my mistakes"],
  };
  return {
    answer: [
      `（当前未配置 GLM，使用规则回答）`,
      ``,
      `关于你的问题「${message}」：`,
      `- 请回到「${modelName}」的核心机制。`,
      `- 建议对照学习步骤中的 objective 重新梳理。`,
      `- 给一个最小例子：把当前步骤的关键概念直接套用到一道简单场景。`,
      ``,
      `**检查性追问**：你能否用一句话说出这个模型解决的核心问题？`,
    ].join("\n"),
    citedChunks: citedChunks.slice(0, 2),
    suggestedFollowups: defaultFollowups(),
  };
}

function defaultFollowups(): string[] {
  if (getLanguage() === "en") return ["Explain this step", "Give me an example", "What might I be missing?", "Use my course materials"];
  return [
    "解释当前步骤",
    "举一个例子",
    "指出我可能的误区",
    "用课程资料回答",
  ];
}

// =====================================================
// Result 页 Tutor —— 复盘刚做完的 Quiz
//  复用同一套 LLM / 兜底机制，但上下文是 quiz + records + history
// =====================================================
export interface ResultTutorParams {
  userId: string;
  session: QuizSession;
  records: AnswerRecord[]; // 本轮 quiz 的评分记录
  message: string;
}

export async function answerResultTutorQuestion(
  params: ResultTutorParams,
): Promise<TutorChatResponse> {
  const { userId, session, records, message } = params;
  const branch = getBranchForUser(userId, session.branchId);
  if (!branch) {
    return fallbackResultAnswer(message, session.modelName, []);
  }

  const profile: LearnerProfile | null = getProfile(userId);
  const weakConcepts =
    profile?.branchStats.find((b) => b.branchId === branch.id)
      ?.recentWeakConcepts ?? [];

  const queryTokens = [
    branch.modelName,
    branch.coreQuestion,
    ...branch.coreConcepts,
    ...weakConcepts,
    ...records.flatMap((r) => r.targetConcepts),
    ...session.questions.map((q) => q.stem.slice(0, 40)),
  ].filter(Boolean);
  const searched = searchMaterialChunks(userId, queryTokens.join(" "), 30, session.folderId);

  if (!isLlmAvailable()) {
    return fallbackResultAnswer(message, branch.modelName, branch.evidenceSources ?? []);
  }

  // 题号映射：Q1/Q2/... 与前端 Result 页顺序一致
  const qIndexById = new Map(session.questions.map((q, i) => [q.id, i]));
  // 历史答题摘要：**严格限定同一 branch**（不同分支的题目与本次复盘无关）
  // 取本轮之前的最近 8 条，避免 prompt 过长
  const sessionRecordIds = new Set(records.map((r) => r.id));
  const historySummary = listRecordsByBranch(userId, branch.id)
    .filter((r) => !sessionRecordIds.has(r.id))
    .slice(-8)
    .map((r) => ({
      modelName: r.modelName,
      questionType: r.questionType,
      targetConcepts: r.targetConcepts,
      score: r.score,
      totalPoints: r.totalPoints,
      errorTypes: r.detectedErrors.map((e) => e.errorType),
      createdAt: r.createdAt,
    }));
  const promptInput: ResultTutorPromptInput = {
    branch,
    questions: session.questions.map((q, i) =>
      toQuestionForTutor(q, `Q${i + 1}`),
    ),
    records: records
      .map((r) => {
        const idx = qIndexById.get(r.questionId) ?? -1;
        if (idx < 0) return null;
        return {
          questionId: r.questionId,
          qNumber: `Q${idx + 1}`,
          questionType: r.questionType,
          userAnswer: r.userAnswer,
          score: r.score,
          totalPoints: r.totalPoints,
          scoringReason: r.scoringReason,
          detectedErrors: r.detectedErrors,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null),
    weakConcepts,
    historySummary,
    chunks: searched.map((c) => ({
      title: c.title,
      section: c.section,
      text: c.text,
    })),
    message,
  };

  try {
    const raw = await llmClient.completeJson(
      RESULT_TUTOR_SYSTEM_PROMPT,
      buildResultTutorUserPrompt(promptInput),
    );
    const parsed = parseTutorResponse(raw);
    if (parsed) return parsed;
    return fallbackResultAnswer(message, branch.modelName, toEvidenceSources(searched));
  } catch {
    return fallbackResultAnswer(message, branch.modelName, toEvidenceSources(searched));
  }
}

function toQuestionForTutor(q: AnyQuestion, qNumber: string) {
  // 提取每类型各自的标准答案字段，统一塞进 correctAnswer
  let correctAnswer: unknown;
  let referenceAnswer: string | undefined;
  let expectedResult:
    | { value: string | number; unit?: string }
    | undefined;
  if (q.type === "choice") {
    correctAnswer = q.correctOptionIds;
  } else if (q.type === "short_answer" || q.type === "analysis") {
    referenceAnswer = q.referenceAnswer;
  } else {
    expectedResult = q.expectedResult;
  }
  return {
    id: q.id,
    qNumber,
    type: q.type,
    stem: q.stem,
    options:
      q.type === "choice"
        ? q.options.map((o) => ({ id: o.id, text: o.text }))
        : undefined,
    correctAnswer,
    referenceAnswer,
    expectedResult,
    explanation: q.explanation,
    targetConcepts: q.targetConcepts,
    totalPoints: q.scoring.totalPoints,
  };
}

function fallbackResultAnswer(
  message: string,
  modelName: string,
  citedChunks: EvidenceSource[],
): TutorChatResponse {
  if (getLanguage() === "en") return {
    answer: "Black Dog could not get a valid review from the configured model. Check your model settings and try again. Your answers and scoring records are still available on this page.",
    citedChunks: citedChunks.slice(0, 2),
    suggestedFollowups: ["Explain this step", "Give me an example", "Help me review my mistakes"],
  };
  return {
    answer: [
      `（当前未配置 GLM，使用规则回答）`,
      ``,
      `关于你的问题「${message}」：`,
      `- 请对照本轮 Quiz 在「${modelName}」上的标准答案与评分理由。`,
      `- 先定位错在哪一步：是概念混淆、计算失误、还是没读懂题意？`,
      `- 再回到该概念在思维模型里的核心机制，用一句话复述它解决什么问题。`,
      ``,
      `**检查性追问**：你能否说出本轮 Quiz 里你最没把握的那道题，考的是哪个概念？`,
    ].join("\n"),
    citedChunks: citedChunks.slice(0, 2),
    suggestedFollowups: [
      "解释 Q1 的错因",
      "这道题考的是什么概念",
      "给我一道类似的练习",
      "下一步该练什么",
    ],
  };
}
