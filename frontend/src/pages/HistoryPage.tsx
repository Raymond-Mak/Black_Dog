import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppStore } from "../store/AppStore";
import { PageHeader, EmptyState, Icon } from "../components/ui";
import type { AnswerRecord } from "../types";

export default function HistoryPage() {
  const { records, profile, thinkingMap } = useAppStore();
  const navigate = useNavigate();
  const weakestBranches = [...profile.branchStats]
    .filter((branch) => branch.recentWeakConcepts.length > 0)
    .sort((a, b) => a.overallMastery - b.overallMastery)
    .slice(0, 3);
  const startPractice = (branchId: string) => {
    sessionStorage.setItem("selectedBranchId", branchId);
    sessionStorage.removeItem("learningRecommendedQuizSetup");
    navigate("/quiz-setup");
  };
  const [branchFilter, setBranchFilter] = useState<string>("all");
  const [folderFilter, setFolderFilter] = useState<string>("all");

  // 从 records 派生文件夹选项（带名字）
  const folderOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of records) {
      const id = r.folderId || "__none__";
      const name = r.folderId ? r.folderName ?? "（已删除）" : "未分类";
      if (!map.has(id)) map.set(id, name);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [records]);

  const filtered = useMemo(() => {
    let list = records;
    if (folderFilter !== "all") {
      list = list.filter((r) =>
        folderFilter === "__none__"
          ? !r.folderId
          : r.folderId === folderFilter,
      );
    }
    if (branchFilter !== "all") {
      list = list.filter((r) => r.branchId === branchFilter);
    }
    return list;
  }, [records, branchFilter, folderFilter]);

  const totalAttempts = records.length;
  const avgScore =
    totalAttempts === 0
      ? 0
      : records.reduce((s, r) => s + r.score / r.totalPoints, 0) / totalAttempts;

  // 错误类型统计（按当前筛选）
  const errorTypeCount = useMemo(() => {
    const m: Record<string, number> = {};
    for (const r of filtered)
      for (const e of r.detectedErrors)
        m[e.errorType] = (m[e.errorType] ?? 0) + 1;
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  }, [filtered]);

  // 按文件夹分组摘要
  const folderSummary = useMemo(() => {
    const m = new Map<string, { name: string; attempts: number; sum: number }>();
    for (const r of records) {
      const id = r.folderId || "__none__";
      const name = r.folderId ? r.folderName ?? "（已删除）" : "未分类";
      const cur = m.get(id) ?? { name, attempts: 0, sum: 0 };
      cur.attempts += 1;
      cur.sum += r.totalPoints > 0 ? r.score / r.totalPoints : 0;
      m.set(id, cur);
    }
    return Array.from(m.entries())
      .map(([id, v]) => ({
        id,
        name: v.name,
        attempts: v.attempts,
        avg: v.attempts > 0 ? v.sum / v.attempts : 0,
      }))
      .sort((a, b) => b.attempts - a.attempts);
  }, [records]);

  return (
    <div>
      <PageHeader
        title="学习历史"
        subtitle="查看知识掌握情况，找到下一轮值得练习的内容。"
      />

      {weakestBranches.length > 0 && (
        <section className="card practice-summary" aria-labelledby="history-practice">
          <h3 id="history-practice">下一轮建议练什么</h3>
          <p className="muted">优先复习掌握度较低的模型，把薄弱概念逐个补上。</p>
          <div className="practice-list">
            {weakestBranches.map((branch, index) => (
              <div className="practice-list-item" key={branch.branchId}>
                <div>
                  <strong>{branch.modelName}</strong>
                  <p className="muted">{branch.recentWeakConcepts.join("、")}</p>
                </div>
                <button className={index === 0 ? "" : "secondary"} onClick={() => startPractice(branch.branchId)}>
                  <Icon name="refresh" size={16} /> 开始强化
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="summary-grid">
        <div className="stat">
          <div className="label">总答题数</div>
          <div className="value">{totalAttempts}</div>
        </div>
        <div className="stat">
          <div className="label">平均得分率</div>
          <div className="value">{(avgScore * 100).toFixed(0)}%</div>
        </div>
        <div className="stat">
          <div className="label">已跟踪分支</div>
          <div className="value">{profile.branchStats.length}</div>
        </div>
        <div className="stat">
          <div className="label">涉及文件夹</div>
          <div className="value">{folderOptions.length}</div>
        </div>
      </div>

      <div className="card">
        <h3>知识掌握情况</h3>
        {profile.branchStats.length === 0 && <p className="muted">完成一次练习后，这里会显示各个知识点的掌握情况。</p>}
        {profile.branchStats.map((b) => {
          const branch = thinkingMap.branches.find(
            (x) => x.id === b.branchId,
          );
          return (
            <div key={b.branchId} style={{ marginBottom: 16 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <strong>{b.modelName}</strong>
                <span className="muted">
                  掌握度 {(b.overallMastery * 100).toFixed(0)}%
                </span>
              </div>
              <div
                className="mastery-bar"
                role="progressbar"
                aria-valuenow={Math.round(b.overallMastery * 100)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span
                  style={{
                    width: `${b.overallMastery * 100}%`,
                    background:
                      b.overallMastery >= 0.6
                        ? "var(--success)"
                        : b.overallMastery >= 0.4
                          ? "var(--warn)"
                          : "var(--danger)",
                  }}
                />
              </div>
              <div className="row" style={{ fontSize: 12 }}>
                {b.conceptMastery.map((c) => (
                  <span
                    key={c.concept}
                    className={`tag ${c.mastery < 0.4 ? "danger" : c.mastery < 0.7 ? "warn" : "success"}`}
                    title={`已练习 ${c.attempts} 次`}
                  >
                    {c.concept}: {(c.mastery * 100).toFixed(0)}%
                  </span>
                ))}
                {b.recentWeakConcepts.length > 0 && (
                  <span className="tag danger">
                    建议复习：{b.recentWeakConcepts.join("、")}
                  </span>
                )}
              </div>
              {branch && (
                <p className="muted" style={{ marginTop: 4, fontSize: 12 }}>
                  核心知识点：{branch.coreConcepts.join("、")}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {folderSummary.length > 0 && (
        <div className="card">
          <h3>按文件夹分组</h3>
          <div className="summary-grid">
            {folderSummary.map((f) => (
              <div
                key={f.id}
                className="stat"
                style={{ cursor: "pointer" }}
                onClick={() => setFolderFilter(f.id)}
                title="点击筛选到该文件夹"
              >
                <div className="label">{f.name}</div>
                <div className="value">{f.attempts} 题</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  平均 {(f.avg * 100).toFixed(0)}%
                </div>
              </div>
            ))}
          </div>
        </div>
      )}


      <div className="card">
        <h3>错误类型统计（当前筛选）</h3>
        {errorTypeCount.length === 0 ? (
          <p className="muted">暂无错误记录。</p>
        ) : (
          <ul className="clean">
            {errorTypeCount.map(([t, n]) => (
              <li key={t}>
                <span className="tag danger">{t}</span>
                × {n}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <div
          className="row"
          style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}
        >
          <h3 style={{ margin: 0 }}>原始答题记录</h3>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <label htmlFor="hist-folder-filter" className="sr-only">
              按文件夹筛选
            </label>
            <select
              id="hist-folder-filter"
              value={folderFilter}
              onChange={(e) => setFolderFilter(e.target.value)}
              style={{ width: 180 }}
            >
              <option value="all">全部文件夹</option>
              {folderOptions.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <label htmlFor="hist-filter" className="sr-only">
              按分支筛选
            </label>
            <select
              id="hist-filter"
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              style={{ width: 200 }}
            >
              <option value="all">全部分支</option>
              {thinkingMap.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.modelName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div style={{ marginTop: 12 }}>
            <EmptyState
              icon="history"
              title="暂无记录"
              hint="完成一次 Quiz 后，这里会出现你的答题记录与复盘数据。"
            />
          </div>
        ) : (
          <div style={{ overflowX: "auto", marginTop: 12 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>文件夹</th>
                  <th>Map</th>
                  <th>分支</th>
                  <th>类型</th>
                  <th>知识点</th>
                  <th>得分</th>
                  <th>错因</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <RecordRow key={r.id} r={r} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function RecordRow({ r }: { r: AnswerRecord }) {
  return (
    <tr>
      <td className="muted">
        {r.createdAt.slice(0, 16).replace("T", " ")}
      </td>
      <td>
        {r.folderId ? (
          <span className="tag">{r.folderName ?? "（已删除）"}</span>
        ) : (
          <span className="tag" style={{ color: "var(--muted)" }}>
            未分类
          </span>
        )}
      </td>
      <td className="muted">{r.mapTitle ?? "—"}</td>
      <td>{r.modelName}</td>
      <td>
        <span className={`tag ${r.questionType}`}>{r.questionType}</span>
      </td>
      <td>{r.targetConcepts.join("、")}</td>
      <td>
        <span
          className={`score-pill ${r.score >= r.totalPoints ? "pass" : "fail"}`}
        >
          {r.score}/{r.totalPoints}
        </span>
      </td>
      <td className="muted">{r.detectedErrors[0]?.errorType ?? "—"}</td>
    </tr>
  );
}
