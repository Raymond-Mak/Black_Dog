// 直接针对 learning services 的自检脚本（无需 HTTP / JWT / LLM）
// 跑法: npx tsx scripts/learning-self-test.ts
import { inferSubjectAndModes } from "../src/services/learning/subjectModeInferer";
import {
  buildStepSkeleton,
  chooseExtensionSteps,
} from "../src/services/learning/stepSkeletonBuilder";
import { buildMockLearningStep } from "../src/services/learning/mockLearning";
import { validateLearningStep } from "../src/services/learning/learningValidator";
import { scoreMicroCheck } from "../src/services/learning/microCheckScorer";
import { buildRecommendedQuizSetup } from "../src/services/learning/quizRecommendationBuilder";
import type {
  LearningSession,
  MapBranch,
} from "../src/types";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    failures++;
    console.log(`  ❌ ${msg}`);
  } else {
    console.log(`  ✅ ${msg}`);
  }
}

(async () => {

function makeBranch(over: Partial<MapBranch> = {}): MapBranch {
  return {
    id: "branch_test",
    modelName: "局部性与存储层次模型",
    coreQuestion: "如何利用程序局部性设计多级存储层次？",
    modelSummary:
      "通过 cache / 主存 / 磁盘的多级结构，利用时间与空间局部性降低平均访存代价。",
    prerequisites: ["内存层次", "命中 / 缺失"],
    coreConcepts: ["cache", "tag", "index", "offset", "miss penalty"],
    commonMisconceptions: ["认为主频越高一定越快", "忽略 miss penalty"],
    questionTypes: ["choice", "short_answer", "analysis", "calculation"],
    difficultyLadder: ["easy", "medium", "hard"],
    evidenceSources: [],
    ...over,
  };
}

console.log("\n== §12 subjectModeInferer ==");
const csBranch = makeBranch();
const inferred = inferSubjectAndModes(csBranch);
console.log("  inferred:", inferred);
assert(
  inferred.subjectArea === "computer_science",
  "CS branch 推断为 computer_science",
);
assert(
  inferred.learningModes.includes("conceptual"),
  "至少包含兜底 conceptual mode",
);
// 加入计算关键词后再验证 calculation
const calcBranch = makeBranch({
  modelSummary: csBranch.modelSummary + " 需要计算 miss rate 与 hit time。",
});
const calcInf = inferSubjectAndModes(calcBranch);
assert(
  calcInf.learningModes.includes("calculation"),
  "含「计算/rate」→ 推断出 calculation mode",
);

console.log("\n== §13 stepSkeletonBuilder ==");
const skeleton = buildStepSkeleton(inferred.subjectArea, inferred.learningModes);
console.log("  skeleton:", skeleton);
assert(skeleton[0] === "overview", "首步为 overview");
assert(skeleton[skeleton.length - 1] === "quiz_ready", "末步为 quiz_ready");
assert(
  skeleton.includes("micro_check") && skeleton.includes("misconceptions"),
  "包含基础 micro_check / misconceptions",
);
assert(
  skeleton.length === 7 || skeleton.length === 8 || skeleton.length === 9,
  `基础 7 步 + ≤2 扩展（实际 ${skeleton.length}）`,
);

// 纯 conceptual 分支才严格 7 步
const pureConceptSkeleton = buildStepSkeleton("general", ["conceptual"]);
assert(
  pureConceptSkeleton.length === 7,
  "纯 conceptual → 严格 7 步",
);

const csExt = chooseExtensionSteps("computer_science", [
  "coding",
  "procedural",
  "visual",
  "calculation",
]);
console.log("  csExt:", csExt);
assert(csExt.length <= 2, "扩展步骤 ≤ 2");
assert(csExt.length === 2, "CS 4 modes 应选满 2 个扩展");

const extSkeleton = buildStepSkeleton("computer_science", [
  "coding",
  "procedural",
  "visual",
  "calculation",
]);
console.log("  extSkeleton:", extSkeleton);
assert(
  extSkeleton.filter((s) => s !== "overview" && s !== "concept_chain" && s !== "core_mechanism" && s !== "worked_example" && s !== "misconceptions" && s !== "micro_check" && s !== "quiz_ready").length === 2,
  "插入恰好 2 个扩展步骤",
);

console.log("\n== §15 + §29 mock learningStep 全类型生成 + 校验 ==");
const allTypes: LearningSession["steps"][number]["type"][] = [
  "overview", "concept_chain", "core_mechanism", "worked_example",
  "misconceptions", "micro_check", "quiz_ready",
  "formula_derivation", "calculation_drill", "visual_diagram",
  "step_by_step_trace", "code_walkthrough", "debugging_task",
  "case_analysis", "comparison", "claim_evidence_reasoning",
  "experiment_design", "data_interpretation", "memory_anchor",
  "retrieval_practice",
];
for (let i = 0; i < allTypes.length; i++) {
  const t = allTypes[i];
  const step = buildMockLearningStep({
    branch: csBranch,
    stepType: t,
    subjectArea: "computer_science",
    learningModes: inferred.learningModes,
    chunks: [],
    weakConcepts: [],
    index: i,
  });
  const ok = validateLearningStep(step);
  assert(ok, `mock step [${t}] 通过校验`);
  if (t === "micro_check") {
    const payload = step.payload as { questions: unknown[] };
    assert(
      payload.questions.length >= 2,
      `micro_check 至少 2 道题 — 实际 ${payload.questions.length}`,
    );
  }
}

console.log("\n== §27 micro_check 评分 ==");
async function runMicroCheckTest(): Promise<{
  results: ReturnType<typeof scoreMicroCheck> extends Promise<infer R>
    ? R extends { results: infer X }
      ? X
      : never
    : never;
}> {
const mcStep = buildMockLearningStep({
  branch: csBranch,
  stepType: "micro_check",
  subjectArea: "computer_science",
  learningModes: inferred.learningModes,
  chunks: [],
  weakConcepts: [],
  index: 5,
});
const payload = mcStep.payload as {
  questions: {
    id: string;
    type: string;
    correctAnswer: string | number;
    options?: { id: string }[];
  }[];
};
const choiceQ = payload.questions.find((q) => q.type === "choice")!;
const calcQ = payload.questions.find((q) => q.type === "calculation");
const { results } = await scoreMicroCheck(
  payload.questions as Parameters<typeof scoreMicroCheck>[0],
  [
    { questionId: choiceQ.id, answer: choiceQ.correctAnswer }, // 正确
    { questionId: choiceQ.id + "_miss", answer: "Z" }, // 不存在的 id，会被忽略
    ...(calcQ
      ? [{ questionId: calcQ.id, answer: 99999 }] // 错误计算
      : []),
  ],
);
console.log("  results:", results.map((r) => `${r.questionId.split("_")[0]}=${r.score}/${r.totalPoints}`));
assert(
  results.find((r) => r.questionId === choiceQ.id)?.correct === true,
  "选择题作答正确 → correct=true",
);
assert(
  !results.find((r) => r.questionId === choiceQ.id + "_miss"),
  "不存在 id 的答案被忽略（不计入 results）",
);
if (calcQ) {
  assert(
    results.find((r) => r.questionId === calcQ.id)?.correct === false,
    "计算题错误答案 → correct=false",
  );
}
return { results };
}
const microResults = await runMicroCheckTest();
const results = microResults.results;

console.log("\n== §28 quiz recommendation ==");
const session: LearningSession = {
  id: "learn_test",
  branchId: csBranch.id,
  modelName: csBranch.modelName,
  subjectArea: "computer_science",
  learningModes: ["calculation", "visual", "coding"],
  steps: [],
  currentStepIndex: 0,
  microCheckResults: results,
  startedAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};
const rec = buildRecommendedQuizSetup(session);
console.log("  rec:", rec);
assert(
  rec.calculationCount >= 2,
  `calculation mode 下 calculationCount ≥ 2 — 实际 ${rec.calculationCount}`,
);
assert(
  rec.focusWeakness === true || rec.focusConcepts.length === 0,
  "有错误结果时 focusWeakness=true",
);

console.log("\n== §5 / §12 ethics branch fallback ==");
const ethicsBranch = makeBranch({
  id: "branch_ethics",
  modelName: "责任边界模型",
  coreQuestion: "如何在多方协作中划定责任主体？",
  modelSummary: "通过责任主体 / 风险 / 透明性 / 可审计四个维度划定边界。",
  coreConcepts: ["责任主体", "风险", "透明性", "可审计"],
  commonMisconceptions: ["责任不明就只能甩锅"],
  questionTypes: ["choice", "short_answer", "analysis"],
  prerequisites: [],
});
const ethInf = inferSubjectAndModes(ethicsBranch);
console.log("  ethics inferred:", ethInf);
assert(
  ethInf.subjectArea === "ethics",
  "含「伦理」「责任主体」→ ethics",
);
const ethSkeleton = buildStepSkeleton(ethInf.subjectArea, ethInf.learningModes);
console.log("  ethics skeleton:", ethSkeleton);
assert(
  ethSkeleton.filter((s) => ["case_analysis", "comparison", "claim_evidence_reasoning"].includes(s)).length <= 2,
  "ethics 扩展步骤 ≤ 2",
);

console.log("\n== 兜底：general + conceptual 无 keyword ==");
const generic = makeBranch({
  id: "branch_generic",
  modelName: "模型 X",
  coreQuestion: "Q",
  modelSummary: "S",
  coreConcepts: ["c1", "c2", "c3"],
  commonMisconceptions: ["m1"],
  prerequisites: [],
});
const genInf = inferSubjectAndModes(generic);
console.log("  generic inferred:", genInf);
assert(genInf.subjectArea === "general", "无关键字 → general");
assert(
  genInf.learningModes.includes("conceptual"),
  "兜底包含 conceptual",
);

console.log("");
if (failures === 0) {
  console.log("🎉 全部通过");
  process.exit(0);
} else {
  console.log(`💥 ${failures} 项失败`);
  process.exit(1);
}
})();
