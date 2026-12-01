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
    profile,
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
  const [availableMaps, setAvailableMaps] = useState<ThinkingMap[]>([]);
  const [branchLoadError, setBranchLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api.listMaps().then((maps) => {
      if (active) setAvailableMaps(maps);
    }).catch(() => {
      if (active) setBranchLoadError("暂时无法加载全部知识地图，请刷新后重试。");
    });
    return () => { active = false; };
  }, []);
  const mapsForSelection = availableMaps.length > 0 ? availableMaps : (thinkingMap.branches.length > 0 ? [thinkingMap] : []);
  const selectedBranch = mapsForSelection.flatMap((map) => map.branches).find((branch) => branch.id === branchId);
  const branchProfile = profile.branchStats.find((branch) => branch.branchId === branchId);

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
  const canSubmit = total > 0 && !tooMany && !!selectedBranch && !generating;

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
        title="练习设置"
        subtitle="确定本轮练习的知识模型，选择难度与题量，然后开始练习。"
      />

      {branchLoadError && <Alert tone="warn">{branchLoadError}</Alert>}
      {selectedBranch && (
        <section className="card practice-summary">
          <h3>本轮练习：{selectedBranch.modelName}</h3>
          <p>{selectedBranch.coreQuestion}</p>
          {focusWeakness && (branchProfile?.recentWeakConcepts.length ?? 0) > 0 ? (
            <div className="row"><span className="muted">优先巩固</span>{branchProfile?.recentWeakConcepts.map((concept) => <span className="tag warn" key={concept}>{concept}</span>)}</div>
          ) : <p className="muted">覆盖该模型的核心概念，检验理解与应用。</p>}
        </section>
      )}
      {!mapLoading && mapsForSelection.length === 0 && (
        <Alert tone="info">还没有可练习的知识模型。<button className="link-btn" onClick={() => navigate("/map")}>前往知识地图</button></Alert>
      )}

      {recommend && (
        <div className="card tone-accent">
          <h3 style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 8 }}>
            <Icon name="sparkles" size={16} /> 已带入学习后的推荐配置
          </h3>
          <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
            {recommend.reason}
          </p>
          <div className="row">
            <span className="tag choice">选择 {recommend.choiceCount}</span>
            <span className="tag blank">简答 {recommend.blankCount}</span>
            <span className="tag calculation">计算 {recommend.calculationCount}</span>
            <span className="tag">{recommend.difficulty}</span>
            {recommend.focusWeakness && <span className="tag warn">优先巩固薄弱概念</span>}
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
            已根据考试要求预填题型与数量，可在下方微调；题目将围绕本模型的考点生成。
          </p>
        </div>
      )}

      <div className="card">
        <div className="field">
          <label htmlFor="qs-branch">练习哪个知识模型</label>
          <select
            id="qs-branch"
            value={branchId}
            onChange={(e) => {
              setBranchId(e.target.value);
              setRecommend(null);
              sessionStorage.removeItem(SS_RECOMMEND);
            }}
          >
            <option value="">— 请选择分支 —</option>
            {mapsForSelection.map((map) => (
              <optgroup key={map.id} label={map.title}>
                {map.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.modelName}</option>)}
              </optgroup>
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
              <option value="easy">基础巩固</option>
              <option value="medium">综合应用</option>
              <option value="hard">挑战提高</option>
              <option value="mixed">混合难度</option>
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
            优先练习历史薄弱概念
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
                ? "根据难度与薄弱概念规划本轮练习"
                : "正在生成题目，即将进入答题"}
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
          <h3>本轮练习计划</h3>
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
          <details>
            <summary className="muted">
              查看题目安排（{currentPlan.plannedItems.length}）
              {currentPlan.weakConceptsFromHistory.length > 0 && (
                <span style={{ color: "var(--danger)", marginLeft: 8 }}>
                  · 优先覆盖历史薄弱概念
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

      <p className="muted">每类题量可以为 0，总题数需为 1–20。完成作答后可查看错因，并继续强化薄弱概念。</p>
    </div>
  );
}
