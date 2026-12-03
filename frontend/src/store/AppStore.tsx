import { tr } from "../i18n";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode, } from "react";
import type { AnswerRecord, LearnerProfile, Material, QuizSession, QuestionPlan, ThinkingMap, UserAnswer, } from "../types";
import { api } from "../api/client";
// ---- 空状态占位（删除 seed 后，新用户从空白开始）----
const EMPTY_MAP: ThinkingMap = {
    id: "",
    title: "",
    description: "",
    branches: [],
    createdAt: "",
    updatedAt: "",
};
const EMPTY_PROFILE: LearnerProfile = {
    id: "",
    branchStats: [],
    updatedAt: "",
};
// ---- helpers ----
function readFileAsBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => {
            const result = r.result as string;
            // strip data URI prefix if any
            const m = result.match(/^data:[^;]+;base64,(.+)$/s);
            resolve(m ? m[1] : result);
        };
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file); // gives data URI; we strip prefix above
    });
}
function formatBytes(n: number): string {
    if (n < 1024)
        return `${n} B`;
    if (n < 1024 * 1024)
        return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(2)} MB`;
}
function stripExt(filename: string): string {
    const i = filename.lastIndexOf(".");
    return i > 0 ? filename.slice(0, i) : filename;
}
// ---- Store shape ----
export interface StartSessionParams {
    branchId: string;
    choice: number;
    short_answer: number;
    analysis: number;
    calculation: number;
    difficulty: "easy" | "medium" | "hard" | "mixed";
    focusWeakness: boolean;
}
interface AppStoreValue {
    // materials (backend-backed)
    materials: Material[];
    materialsLoading: boolean;
    materialsError: string | null;
    reloadMaterials: (folderId?: string) => Promise<void>;
    addMaterial: (material: Pick<Material, "title" | "rawText"> & Partial<Material>, folderId?: string | null) => Promise<void>;
    uploadMaterial: (file: File, onProgress?: (msg: string) => void, folderId?: string | null) => Promise<{
        chars: number;
        method: string;
        warnings: string[];
    }>;
    deleteMaterial: (id: string) => Promise<void>;
    moveMaterial: (id: string, folderId: string | null) => Promise<void>;
    // map (backend-backed)
    thinkingMap: ThinkingMap;
    mapLoading: boolean;
    setThinkingMap: (m: ThinkingMap) => void;
    // quiz plan + session (backend-backed)
    currentPlan: QuestionPlan | null;
    currentSession: QuizSession | null;
    generating: boolean;
    /** Quiz 2 阶段进度提示："plan" | "generate" | null */
    generatingStage: "plan" | "generate" | null;
    generateError: string | null;
    startSession: (params: StartSessionParams) => Promise<boolean>;
    lastGenerationInfo: {
        dropped: {
            errors: string[];
        }[];
        retried: boolean;
    } | null;
    // quiz taking (Phase 3: 后端评分 + History + Profile 更新)
    submitAnswers: (sessionId: string, answers: Record<string, UserAnswer>) => Promise<string>;
    // 恢复历史 Quiz Session（PLAN §32，避免重新生成）
    resumeQuizSession: (session: QuizSession) => void;
    submitting: boolean;
    submitError: string | null;
    lastResultId: string | null;
    lastSubmit: {
        totalScore: number;
        maxScore: number;
        weakConcepts: string[];
        recommendations: string[];
    } | null;
    // history (Phase 3 backend; for now local mock seeded)
    records: AnswerRecord[];
    profile: LearnerProfile;
}
const AppStoreContext = createContext<AppStoreValue | null>(null);
export function AppStoreProvider({ children }: {
    children: ReactNode;
}) {
    const [materials, setMaterials] = useState<Material[]>([]);
    const [materialsLoading, setMaterialsLoading] = useState(true);
    const [materialsError, setMaterialsError] = useState<string | null>(null);
    const [thinkingMap, setThinkingMap] = useState<ThinkingMap>(EMPTY_MAP);
    const [mapLoading, setMapLoading] = useState(true);
    const [currentPlan, setCurrentPlan] = useState<QuestionPlan | null>(null);
    const [currentSession, setCurrentSession] = useState<QuizSession | null>(null);
    const [generating, setGenerating] = useState(false);
    const [generatingStage, setGeneratingStage] = useState<"plan" | "generate" | null>(null);
    const [generateError, setGenerateError] = useState<string | null>(null);
    const [lastGenerationInfo, setLastGenerationInfo] = useState<AppStoreValue["lastGenerationInfo"]>(null);
    const [records, setRecords] = useState<AnswerRecord[]>([]);
    const [profile, setProfile] = useState<LearnerProfile>(EMPTY_PROFILE);
    const [lastResultId, setLastResultId] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState<string | null>(null);
    const [lastSubmit, setLastSubmit] = useState<{
        totalScore: number;
        maxScore: number;
        weakConcepts: string[];
        recommendations: string[];
    } | null>(null);
    // ---- bootstrap from backend ----
    const reloadMaterials = useCallback(async (folderId?: string) => {
        setMaterialsLoading(true);
        setMaterialsError(null);
        try {
            setMaterials(await api.listMaterials(folderId));
        }
        catch (e) {
            setMaterialsError(e instanceof Error ? e.message : String(e));
            setMaterials([]);
        }
        finally {
            setMaterialsLoading(false);
        }
    }, []);
    const loadMap = useCallback(async () => {
        setMapLoading(true);
        try {
            // getMap() 在用户还没有任何 Map 时返回 null（而非 EMPTY_MAP），
            // 直接 setThinkingMap(null) 会让 Quiz/History/QuizSetup 页读到
            // thinkingMap.branches 时抛 TypeError，导致整页白屏。这里兜底为 EMPTY_MAP。
            setThinkingMap((await api.getMap()) ?? EMPTY_MAP);
        }
        catch {
            // 新用户尚无 map（后端 404）→ 保持空占位
            setThinkingMap(EMPTY_MAP);
        }
        finally {
            setMapLoading(false);
        }
    }, []);
    useEffect(() => {
        reloadMaterials();
        loadMap();
        // Phase 3: bootstrap history & profile from backend
        (async () => {
            try {
                const [recs, prof] = await Promise.all([
                    api.listHistory(),
                    api.getProfile(),
                ]);
                setRecords(recs);
                setProfile(prof);
            }
            catch {
                // 保留 mock fallback
            }
        })();
    }, [reloadMaterials, loadMap]);
    // ---- materials mutators ----
    const addMaterial: AppStoreValue["addMaterial"] = useCallback(async (m, folderId) => {
        try {
            const created = await api.createMaterial({
                title: m.title,
                rawText: m.rawText,
                type: m.type ?? "text",
            }, folderId);
            setMaterials((prev) => [created, ...prev]);
        }
        catch (e) {
            // local fallback
            const now = new Date().toISOString();
            const id = `mat_${Date.now()}`;
            const local: Material = {
                id,
                title: m.title,
                type: m.type ?? "text",
                rawText: m.rawText,
                chunks: [{ id: `chunk_${id}`, materialId: id, text: m.rawText }],
                createdAt: now,
                updatedAt: now,
            };
            setMaterials((prev) => [local, ...prev]);
            throw e;
        }
    }, []);
    const moveMaterial: AppStoreValue["moveMaterial"] = useCallback(async (id, folderId) => {
        // 乐观更新
        setMaterials((prev) => prev.map((m) => (m.id === id ? { ...m, folderId } : m)));
        try {
            await api.moveMaterial(id, folderId);
        }
        catch {
            // 回滚：重新从后端加载当前文件夹的材料
            const current = materials.find((m) => m.id === id);
            setMaterials((prev) => prev.map((m) => m.id === id ? { ...m, folderId: current?.folderId } : m));
        }
    }, [materials]);
    const deleteMaterial: AppStoreValue["deleteMaterial"] = useCallback(async (id) => {
        const prev = materials;
        setMaterials((p) => p.filter((m) => m.id !== id));
        try {
            await api.deleteMaterial(id);
        }
        catch {
            setMaterials(prev); // rollback
        }
    }, [materials]);
    // ---- materials upload (Phase 5+: 任意文件格式) ----
    const uploadMaterial: AppStoreValue["uploadMaterial"] = useCallback(async (file, onProgress, folderId) => {
        onProgress?.(tr("读取 {0} ({1})...", [file.name, formatBytes(file.size)]));
        const dataBase64 = await readFileAsBase64(file);
        onProgress?.(tr("上传中..."));
        const resp = await api.uploadMaterial(file.name, dataBase64, stripExt(file.name), folderId);
        setMaterials((prev) => [resp.material, ...prev]);
        onProgress?.(tr("完成：{0} 字（via {1}）", [resp.meta.chars, resp.meta.method]) +
            (resp.meta.warnings.length
                ? ` · ${resp.meta.warnings.join("; ")}`
                : ""));
        return {
            chars: resp.meta.chars,
            method: resp.meta.method,
            warnings: resp.meta.warnings,
        };
    }, []);
    // ---- quiz: plan -> generate ----
    const startSession: AppStoreValue["startSession"] = useCallback(async (params) => {
        setGenerating(true);
        setGenerateError(null);
        setGeneratingStage("plan");
        try {
            const { questionPlan } = await api.plan(params);
            setCurrentPlan(questionPlan);
            setGeneratingStage("generate");
            const gen = await api.generate(questionPlan);
            const session: QuizSession = {
                id: gen.sessionId,
                branchId: questionPlan.branchId,
                modelName: questionPlan.targetModelName,
                planId: questionPlan.id,
                questions: gen.questions,
                createdAt: new Date().toISOString(),
            };
            setCurrentSession(session);
            setLastGenerationInfo({
                dropped: gen.dropped,
                retried: gen.retried,
            });
            return true;
        }
        catch (e) {
            setGenerateError(e instanceof Error ? e.message : String(e));
            return false;
        }
        finally {
            setGenerating(false);
            setGeneratingStage(null);
        }
    }, []);
    // ---- quiz taking (Phase 3: 后端评分 + History + Profile 更新) ----
    const submitAnswers: AppStoreValue["submitAnswers"] = useCallback(async (sessionId, answers) => {
        const session = currentSession;
        if (!session || session.id !== sessionId)
            return "";
        setSubmitting(true);
        setSubmitError(null);
        try {
            const res = await api.submit(sessionId, answers);
            // 用后端返回的最新记录覆盖前端 list（取最新 N 条避免列表爆炸）
            setRecords((prev) => {
                const ids = new Set(res.records.map((r) => r.id));
                const kept = prev.filter((r) => !ids.has(r.id));
                return [...res.records, ...kept];
            });
            setProfile(res.profile);
            setLastSubmit({
                totalScore: res.totalScore,
                maxScore: res.maxScore,
                weakConcepts: res.weakConcepts,
                recommendations: res.recommendations,
            });
            const resultId = `result_${sessionId}`;
            setLastResultId(resultId);
            return resultId;
        }
        catch (e) {
            setSubmitError(e instanceof Error ? e.message : String(e));
            return "";
        }
        finally {
            setSubmitting(false);
        }
    }, [currentSession]);
    // 恢复历史 Quiz Session（PLAN §32）：直接把后端拉回的 session 注入 store
    const resumeQuizSession: AppStoreValue["resumeQuizSession"] = useCallback((session) => {
        setCurrentSession(session);
        setCurrentPlan(null); // 恢复时不需要 plan，直接答题
        setGenerateError(null);
        setLastGenerationInfo(null);
    }, []);
    const value = useMemo<AppStoreValue>(() => ({
        materials,
        materialsLoading,
        materialsError,
        reloadMaterials,
        addMaterial,
        uploadMaterial,
        deleteMaterial,
        moveMaterial,
        thinkingMap,
        mapLoading,
        setThinkingMap,
        currentPlan,
        currentSession,
        generating,
        generatingStage,
        generateError,
        startSession,
        lastGenerationInfo,
        submitAnswers,
        resumeQuizSession,
        submitting,
        submitError,
        lastSubmit,
        lastResultId,
        records,
        profile,
    }), [
        materials,
        materialsLoading,
        materialsError,
        reloadMaterials,
        addMaterial,
        uploadMaterial,
        deleteMaterial,
        moveMaterial,
        thinkingMap,
        mapLoading,
        setThinkingMap,
        currentPlan,
        currentSession,
        generating,
        generatingStage,
        generateError,
        startSession,
        lastGenerationInfo,
        submitAnswers,
        resumeQuizSession,
        submitting,
        submitError,
        lastSubmit,
        lastResultId,
        records,
        profile,
    ]);
    return (<AppStoreContext.Provider value={value}>
      {children}
    </AppStoreContext.Provider>);
}
export function useAppStore() {
    const ctx = useContext(AppStoreContext);
    if (!ctx)
        throw new Error("useAppStore must be used within AppStoreProvider");
    return ctx;
}
