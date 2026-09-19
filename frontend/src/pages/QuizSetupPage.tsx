import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useAppStore } from "../store/AppStore";
import type {
  DifficultyLevel,
  ExamFocus,
  RecommendedQuizSetup,
  ThinkingMap,
} from "../types";
import { Icon, PageHeader, Alert, Spinner } from "../components/ui";

const SS_RECOMMEND = "learningRecommendedQuizSetup";

export default function QuizSetupPage() {
  const {
    thinkingMap,
    mapLoading,
    startSession,
    generating,
    generatingStage,
    generateError,
    currentPlan,
  } = useAppStore();
  const navigate = useNavigate();

  const [branchId, setBranchId] = useState<string>(
    () => sessionStorage.getItem("selectedBranchId") ?? "",
  );
  const [choice, setChoice] = useState(1);
  const [shortAnswer, setShortAnswer] = useState(1);
  const [analysis, setAnalysis] = useState(1);
  const [calc, setCalc] = useState(1);
  const [difficulty, setDifficulty] = useState<
    DifficultyLevel | "mixed"
  >("mixed");
  const [focusWeakness, setFocusWeakness] = useState(true);
  const [recommend, setRecommend] = useState<RecommendedQuizSetup | null>(
    null,
  );
  const [examFocus, setExamFocus] = useState<ExamFocus | null>(null);

  useEffect(() => {
    const stored = sessionStorage.getItem("selectedBranchId");
    if (stored && !branchId) setBranchId(stored);
  }, [branchId]);

  // PLAN §26：从 Learning Session 接收推荐配置并预填
  useEffect(() => {
    const raw = sessionStorage.getItem(SS_RECOMMEND);
    if (!raw) return;
    try {
      const rec = JSON.parse(raw) as RecommendedQuizSetup;
      setRecommend(rec);
      setChoice(rec.choiceCount);
      setShortAnswer(rec.blankCount); // blank → short_answer
      setAnalysis(0);
      setCalc(rec.calculationCount);
      setDifficulty(rec.difficulty);
      setFocusWeakness(rec.focusWeakness);
    } catch {
      /* ignore */
    }
  }, []);

  // 期末考试模式：选中 branch 时，反查所属 map，若是 exam 模式则预填题型
  useEffect(() => {
    if (!branchId) {
      setExamFocus(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        // 优先用 store 里的 thinkingMap（如果包含该 branch）
        let map: ThinkingMap | null =
          thinkingMap.branches.some((b) => b.id === branchId)
            ? thinkingMap
            : null;
        if (!map) {
          const all = await api.listMaps();
          map = all.find((m) => m.branches.some((b) => b.id === branchId)) ?? null;
        }
        if (cancelled) return;
        if (map && map.mode === "exam" && map.examFocus) {
          setExamFocus(map.examFocus);
          // 仅在用户没有 Learning Session 推荐时，才用 examFocus 预填题型
          if (!sessionStorage.getItem(SS_RECOMMEND)) {
            setChoice(
              map.examFocus.questionTypes.find((t) => t.type === "choice")?.count ?? 0,
            );
            setShortAnswer(
              map.examFocus.questionTypes.find((t) => t.type === "short_answer")?.count ?? 0,
            );
            setAnalysis(
              map.examFocus.questionTypes.find((t) => t.type === "analysis")?.count ?? 0,
            );
            setCalc(
              map.examFocus.questionTypes.find((t) => t.type === "calculation")?.count ?? 0,
            );
            setDifficulty("mixed");
            setFocusWeakness(false);
          }
        } else {
          setExamFocus(null);
        }
      } catch {
        if (!cancelled) setExamFocus(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [branchId, thinkingMap]);

  const total = choice + shortAnswer + analysis + calc;
  const tooMany = total > 20;
  const canSubmit = total > 0 && !tooMany && !!branchId && !generating;

  const handleGenerate = async () => {
    const ok = await startSession({
      branchId,
      choice,
      short_answer: shortAnswer,
      analysis,
      calculation: calc,
      difficulty,
      focusWeakness,
    });
    if (ok) navigate("/quiz");
  };

  return (
    <div>
      <PageHeader
        title="Quiz Setup 出题配置"
        subtitle="选择 Map 分支并指定各题型数量。提交后将由后端生成并通过校验。"
      />

      {recommend && (
        <div className="card tone-accent">
          <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}>
            <Icon name="sparkles" size={16} /> 已从 Learning Session 带入推荐配置
          </h3>
          <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
            {recommend.reason}
          </p>
          <div className="row">
            <span className="tag choice">选择 {recommend.choiceCount}</span>
            <span className="tag blank">填空 {recommend.blankCount}</span>
            <span className="tag calculation">计算 {recommend.calculationCount}</span>
            <span className="tag">{recommend.difficulty}</span>
            {recommend.focusWeakness && <span className="tag warn">focusWeakness</span>}
          </div>
          {recommend.focusConcepts.length > 0 && (
            <p style={{ marginTop: 8 }}>
              <strong>重点概念：</strong>
              {recommend.focusConcepts.map((c) => (
                <span key={c} className="tag danger">{c}</span>
              ))}
            </p>
          )}
          <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
            可在此微调数量，下方表单已自动填好。
          </p>
        </div>
      )}

      {examFocus && (
        <div className="card tone-accent">
          <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}>
            <Icon name="edit" size={16} /> 期末考试模式 · 围绕考点大纲出题
          </h3>
          {examFocus.notes && (
            <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
              用户备注：{examFocus.notes}
            </p>
          )}
          {examFocus.outline && (
            <div style={{ marginTop: 4 }}>
              <strong style={{ fontSize: 13 }}>
                考点大纲（{examFocus.outline.length} 字）：
              </strong>
              <pre
                style={{
                  marginTop: 6,
                  padding: 10,
                  background: "var(--bg-elevated, rgba(0,0,0,0.03))",
                  borderRadius: 6,
                  fontSize: 12,
                  lineHeight: 1.5,
                  fontFamily: "ui-monospace, Menlo, Consolas, monospace",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                  maxHeight: 260,
                  overflow: "auto",
                  margin: 0,
                }}
              >
                {examFocus.outline}
              </pre>
            </div>
          )}
          <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
            题型与数量已按 examFocus 预填，可微调；后端会严格按本分支的考点大纲片段约束 LLM 出题（严禁超范围）。
          </p>
        </div>
      )}

      <div className="card">
        <div className="field">
          <label htmlFor="qs-branch">Map Branch</label>
          <select
            id="qs-branch"
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
          >
            <option value="">— 请选择分支 —</option>
            {thinkingMap.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.modelName}（{b.coreConcepts.join("、")}）
              </option>
            ))}
          </select>
        </div>

        <div className="row" style={{ marginBottom: 12 }}>
          <div className="field" style={{ marginBottom: 0, width: 140 }}>
            <label htmlFor="qs-choice">选择题数量</label>
            <input
              id="qs-choice"
              type="number"
              min={0}
              max={20}
              value={choice}
              onChange={(e) =>
                setChoice(Math.max(0, Number(e.target.value) || 0))
              }
            />
          </div>
          <div className="field" style={{ marginBottom: 0, width: 140 }}>
            <label htmlFor="qs-short">简答题数量</label>
            <input
              id="qs-short"
              type="number"
              min={0}
              max={20}
              value={shortAnswer}
              onChange={(e) =>
                setShortAnswer(Math.max(0, Number(e.target.value) || 0))
              }
            />
          </div>
          <div className="field" style={{ marginBottom: 0, width: 140 }}>
            <label htmlFor="qs-analysis">分析题数量</label>
            <input
              id="qs-analysis"
              type="number"
              min={0}
              max={20}
              value={analysis}
              onChange={(e) =>
                setAnalysis(Math.max(0, Number(e.target.value) || 0))
              }
            />
          </div>
          <div className="field" style={{ marginBottom: 0, width: 140 }}>
            <label htmlFor="qs-calc">计算题数量</label>
            <input
              id="qs-calc"
              type="number"
              min={0}
              max={20}
              value={calc}
              onChange={(e) =>
                setCalc(Math.max(0, Number(e.target.value) || 0))
              }
            />
          </div>
          <div className="field" style={{ marginBottom: 0, width: 140 }}>
            <label htmlFor="qs-difficulty">难度</label>
            <select
              id="qs-difficulty"
              value={difficulty}
              onChange={(e) =>
                setDifficulty(e.target.value as DifficultyLevel | "mixed")
              }
            >
              <option value="easy">easy</option>
              <option value="medium">medium</option>
              <option value="hard">hard</option>
              <option value="mixed">mixed</option>
            </select>
          </div>
        </div>

        <div className="field">
          <label
            htmlFor="qs-focus"
            style={{ display: "flex", alignItems: "center", gap: 8 }}
          >
            <input
              id="qs-focus"
              type="checkbox"
              checked={focusWeakness}
              onChange={(e) => setFocusWeakness(e.target.checked)}
              style={{ width: "auto" }}
            />
            优先针对薄弱知识点（focusWeakness）
          </label>
        </div>

        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="muted">
            总题数：{total}
            {tooMany && <span className="tag warn" style={{ marginLeft: 8 }}>建议 ≤ 20</span>}
            {mapLoading && " · 加载 Thinking Map..."}
          </span>
          <div className="row">
            <button disabled={!canSubmit} onClick={handleGenerate} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              {generating ? <><Spinner label="生成中" /> 生成中...</> : <><Icon name="edit" size={16} /> 生成题目</>}
            </button>
          </div>
        </div>
        {generating && generatingStage && (
          <div
            className="card"
            style={{ marginTop: 10, padding: 12 }}
            role="status"
            aria-live="polite"
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
              <Spinner size={14} />
              <strong style={{ fontSize: 13 }}>Quiz 生成进度</strong>
              <span className="muted" style={{ fontSize: 12, marginLeft: "auto" }}>
                {generatingStage === "plan" ? "1/2 规划题目中…" : "2/2 生成题目中…"}
              </span>
            </div>
            <div
              style={{
                display: "flex",
                gap: 4,
                height: 6,
              }}
              aria-hidden="true"
            >
              <div
                style={{
                  flex: 1,
                  background:
                    generatingStage === "plan" || generatingStage === "generate"
                      ? "var(--accent, #F59E0B)"
                      : "var(--border)",
                  borderRadius: 999,
                  transition: "background 300ms ease",
                }}
              />
              <div
                style={{
                  flex: 1,
                  background:
                    generatingStage === "generate"
                      ? "var(--accent, #F59E0B)"
                      : "var(--border)",
                  borderRadius: 999,
                  transition: "background 300ms ease",
                }}
              />
            </div>
            <p className="muted" style={{ fontSize: 12, margin: "8px 0 0" }}>
              {generatingStage === "plan"
                ? "根据难度与薄弱点规划题目结构（GLM 规划阶段）"
                : "按计划调用 GLM 逐题生成题目内容（生成阶段）"}
            </p>
          </div>
        )}
        {generateError && (
          <div style={{ marginTop: 8 }}>
            <Alert tone="danger">生成失败：{generateError}</Alert>
          </div>
        )}
      </div>

      {currentPlan && (
        <div className="card">
          <h3>当前 Question Plan</h3>
          <div className="meta">
            id <span className="mono">{currentPlan.id}</span>
          </div>
          <p>
            <strong>训练目标：</strong>
            {currentPlan.trainingGoal}
          </p>
          <p>
            <strong>覆盖知识点：</strong>
            {currentPlan.selectedConcepts.map((c) => (
              <span key={c} className="tag">
                {c}
              </span>
            ))}
          </p>
          {currentPlan.weakConceptsFromHistory.length > 0 && (
            <p>
              <strong>薄弱点（来自 History）：</strong>
              {currentPlan.weakConceptsFromHistory.map((c) => (
                <span
                  key={c}
                  className="tag"
                  style={{ color: "var(--danger)" }}
                >
                  {c}
                </span>
              ))}
            </p>
          )}
          <p>
            <strong>分布：</strong>
            选择 {currentPlan.questionDistribution.choice} · 简答{" "}
            {currentPlan.questionDistribution.short_answer} · 分析{" "}
            {currentPlan.questionDistribution.analysis} · 计算{" "}
            {currentPlan.questionDistribution.calculation} ｜ 难度 E/M/H ={" "}
            {currentPlan.difficultyMix.easy}/
            {currentPlan.difficultyMix.medium}/
            {currentPlan.difficultyMix.hard}
          </p>
          <details open>
            <summary className="muted">
              展开 plannedItems ({currentPlan.plannedItems.length})
              {currentPlan.weakConceptsFromHistory.length > 0 && (
                <span style={{ color: "var(--danger)", marginLeft: 8 }}>
                  · 本轮薄弱点占比 ~50%（focusWeakness 生效）
                </span>
              )}
            </summary>
            <ul className="clean">
              {currentPlan.plannedItems.map((it, i) => {
                const isWeak =
                  currentPlan.weakConceptsFromHistory.includes(
                    it.targetConcept,
                  );
                return (
                  <li key={i}>
                    <span className={`tag ${it.questionType}`}>
                      {it.questionType}
                    </span>
                    <span className={`tag ${it.difficulty}`}>
                      {it.difficulty}
                    </span>
                    <strong
                      style={{
                        color: isWeak ? "var(--danger)" : "inherit",
                      }}
                      title={isWeak ? "薄弱知识点（来自 History）" : ""}
                    >
                      {it.targetConcept}
                      {isWeak ? " ⚠" : ""}
                    </strong>{" "}
                    — {it.purpose}
                  </li>
                );
              })}
            </ul>
          </details>
        </div>
      )}

      <div className="card">
        <h3>提示</h3>
        <ul className="clean">
          <li>每类数量 ≥ 0，总题数 &gt; 0，建议 ≤ 20。</li>
          <li>Phase 2 闭环：前端 POST /api/quiz/plan → POST /api/quiz/generate，题目由后端 mock 生成器产出并通过 §7.2 JSON 校验。</li>
          <li>focusWeakness 已根据 LearnerProfile 提升 weak 概念的出题比例（约 50%）。</li>
        </ul>
      </div>
    </div>
  );
}
