import assert from "node:assert/strict";
import { test } from "node:test";
import { validateLearningStep } from "../src/services/learning/learningValidator";
import { buildMockLearningStep } from "../src/services/learning/mockLearning";
import type { LearningStep, MapBranch } from "../src/types";

const diagram: LearningStep = {
  id: "visual-diagram-regression",
  type: "visual_diagram",
  title: "边界选择的受力图路线",
  objective: "通过结构图理解研究对象边界如何确定连接力。",
  content: "从目标力出发，先选择研究对象边界，再检查约束和二力构件条件，最后列平衡方程。",
  relatedConcepts: ["研究对象边界"],
  quizRelevance: {
    canGenerateChoice: true,
    canGenerateBlank: true,
    canGenerateCalculation: false,
    relatedQuestionTemplates: [],
  },
  payload: {
    html: '<div class="flow"><strong>目标力</strong><span>选择边界 → 约束反力 → 平衡求解</span></div>',
    css: ".flow{display:grid;gap:12px;color:#182638}",
    legend: "箭头表示分析顺序。",
  },
};

test("visual_diagram accepts a renderable HTML/CSS diagram", () => {
  assert.equal(validateLearningStep(diagram), true);
});

test("visual_diagram rejects prose-only output and incomplete diagram data", () => {
  for (const payload of [{}, { html: "" }, { html: "<div>no diagram</div>", css: "" }]) {
    assert.equal(validateLearningStep({ ...diagram, payload }), false);
  }
});

test("visual_diagram applies the same safety rules as model_diagram", () => {
  for (const unsafe of ["<script>alert(1)</script>", '<div onclick="alert(1)">unsafe</div>', '<iframe src="https://example.com"></iframe>']) {
    assert.equal(validateLearningStep({
      ...diagram,
      payload: { ...diagram.payload, html: String((diagram.payload as { html: string }).html) + unsafe },
    }), false);
  }
});

test("legacy phase diagrams remain supported", () => {
  assert.equal(validateLearningStep({
    ...diagram,
    payload: { items: [], phases: [{ name: "选择边界", input: "目标力", action: "隔离对象", output: "受力图" }] },
  }), true);
});

test("a visual diagram still contains a diagram when generation falls back", () => {
  const fallback = buildMockLearningStep({
    branch: {
      id: "boundary", modelName: "研究对象边界", coreQuestion: "如何判断内外力？",
      modelSummary: "依据研究对象边界判断连接作用。", coreConcepts: ["边界", "连接力"],
      prerequisites: [], commonMisconceptions: [],
    } as unknown as MapBranch,
    stepType: "visual_diagram", subjectArea: "physics", learningModes: ["visual"],
    chunks: [], weakConcepts: [], index: 4,
  });
  assert.equal(validateLearningStep(fallback), true);
  assert.ok("html" in fallback.payload! && typeof fallback.payload.html === "string");
});
