// 端到端 LLM 测试脚本（ingest → map → plan → generate → submit）
// 用法: npx tsx scripts/e2e-test.ts [KNOWLEDGE_DIR]
const KNOWLEDGE_DIR = process.argv[2] ?? "/Users/raymondmak/Documents/AI_Learning_Helper/knowledge";
const BASE = "http://localhost:3001";

async function http(path: string, init?: RequestInit) {
  const r = await fetch(`${BASE}${path}`, init);
  const text = await r.text();
  if (!r.ok) throw new Error(`${path} → ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function main() {
  // 0. 清场：删除种子资料（精确匹配，避免误删 mat_1781...）
  const before = await http("/api/materials");
  for (const m of before) {
    if (m.id === "mat_1" || m.id === "mat_2") {
      await http(`/api/materials/${m.id}`, { method: "DELETE" });
    }
  }
  // 如果没有 ingested 资料，跑 ingest
  const existing = await http("/api/materials");
  if (existing.length === 0) {
    console.log(`[ingest] 需要先跑: npx tsx scripts/ingest-knowledge.ts ${KNOWLEDGE_DIR}`);
    process.exit(1);
  }
  console.log(`[materials] ${existing.length} 份`);

  // 1. 选一个 DP 分支（GET /api/maps 现在返回数组）
  const maps = await http("/api/maps");
  const map = Array.isArray(maps) ? maps[0] : maps;
  if (!map) throw new Error("no thinking map found");
  const branch =
    map.branches.find((b: { modelName: string }) =>
      b.modelName.includes("动态规划"),
    ) ?? map.branches[0];
  console.log(`[branch] ${branch.id} — ${branch.modelName}`);
  console.log(`         concepts: ${JSON.stringify(branch.coreConcepts).slice(0, 200)}`);

  // 2. Plan
  const t1 = Date.now();
  const planResp = await http("/api/quiz/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      branchId: branch.id,
      choice: 2,
      short_answer: 1,
      analysis: 0,
      calculation: 1,
      difficulty: "mixed",
      focusWeakness: false,
    }),
  });
  console.log(`\n[plan] usedLlm=${planResp.usedLlm} elapsed=${Date.now() - t1}ms`);
  console.log(`       goal: ${planResp.questionPlan.trainingGoal}`);
  console.log(`       items[${planResp.questionPlan.plannedItems.length}]:`);
  for (const it of planResp.questionPlan.plannedItems) {
    console.log(`         ${it.questionType}/${it.difficulty} → ${it.targetConcept}`);
  }

  // 3. Generate
  const t2 = Date.now();
  const genResp = await http("/api/quiz/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      questionPlanId: planResp.questionPlan.id,
      questionPlan: planResp.questionPlan,
    }),
  });
  console.log(`\n[generate] usedLlm=${genResp.usedLlm} retried=${genResp.retried} dropped=${genResp.dropped.length} elapsed=${Date.now() - t2}ms`);
  console.log(`           questions[${genResp.questions.length}]:`);
  for (const q of genResp.questions) {
    const ans =
      q.type === "choice"
        ? `correct=${q.correctOptionIds[0]}`
        : q.type === "calculation"
        ? `expected=${q.expectedResult.value}`
        : `ref=${(q.referenceAnswer ?? "").slice(0, 24)}`;
    console.log(`  ${q.type}/${q.difficulty} | ${(q.stem ?? "").slice(0, 70)} | ${ans}`);
  }

  // 4. Submit（故意：选择全对、填空和计算故意写错以触发 LLM 评分）
  const answers: Record<string, unknown> = {};
  for (const q of genResp.questions) {
    if (q.type === "choice") {
      answers[q.id] = {
        type: "choice",
        selectedOptionIds: [q.correctOptionIds[0]],
      };
    } else if (q.type === "short_answer" || q.type === "analysis") {
      // 自由文本题，故意写一个不完整答案触发 LLM 评分
      answers[q.id] = {
        type: q.type,
        text: "递推关系：大致是把大问题拆成子问题再合并。",
      };
    } else {
      answers[q.id] = {
        type: "calculation",
        finalAnswer: "100",
        steps: "设 dp[i] 表示前 i 项的方法数，则 dp[i] = dp[i-1] + dp[i-2]，但我不确定具体数值",
      };
    }
  }

  const t3 = Date.now();
  const subResp = await http("/api/quiz/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      quizSessionId: genResp.sessionId,
      answers,
    }),
  });
  console.log(`\n[submit] elapsed=${Date.now() - t3}ms`);
  console.log(`         total: ${subResp.totalScore}/${subResp.maxScore}`);
  console.log(`         weakConcepts: ${JSON.stringify(subResp.weakConcepts)}`);
  console.log(`         records[${subResp.records.length}]:`);
  for (const rec of subResp.records) {
    const reason = (rec.scoringReason ?? "").slice(0, 100);
    console.log(`  ${rec.questionType} score=${rec.score}/${rec.totalPoints} | ${reason}`);
    if (rec.detectedErrors.length) {
      console.log(`     err: ${rec.detectedErrors[0].errorType} — ${rec.detectedErrors[0].description.slice(0, 80)}`);
    }
  }
  console.log(`\n[profile] branch overallMastery=${subResp.profile.branchStats[0]?.overallMastery.toFixed(3)}`);

  // 5. 二次 plan（focusWeakness=true）→ 验证 Phase 5
  console.log(`\n=== Phase 5 验证: focusWeakness=true 影响 plan ===`);
  const plan2 = await http("/api/quiz/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      branchId: branch.id,
      choice: 2,
      short_answer: 1,
      analysis: 0,
      calculation: 1,
      difficulty: "mixed",
      focusWeakness: true,
    }),
  });
  console.log(`[plan2] weakConceptsFromHistory: ${JSON.stringify(plan2.questionPlan.weakConceptsFromHistory)}`);
  console.log(`        selectedConcepts: ${JSON.stringify(plan2.questionPlan.selectedConcepts)}`);
  console.log(`        items:`);
  for (const it of plan2.questionPlan.plannedItems) {
    const weak = plan2.questionPlan.weakConceptsFromHistory.includes(it.targetConcept);
    console.log(`  ${it.questionType}/${it.difficulty} → ${it.targetConcept} ${weak ? "(weak)" : ""}`);
  }
}

main().catch((e) => {
  console.error("fatal:", e);
  process.exit(1);
});
