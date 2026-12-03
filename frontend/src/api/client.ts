import { tr, getLanguage } from "../i18n";
// 后端 API client (Phase 2)
const BASE = "/api";
const TOKEN_KEY = "auth_token";
// 模块级 token，由 AuthProvider 登录后 setAuthToken 注入；http() 自动带上
let authToken: string | null = typeof localStorage !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
const SHOWCASE_MODE = import.meta.env.VITE_SHOWCASE === "true";
const SHOWCASE_DATA = SHOWCASE_MODE
    ? (JSON.parse(import.meta.env.VITE_SHOWCASE_DATA ?? "{}") as Record<string, any>)
    : null;
export function setAuthToken(token: string | null) {
    authToken = token;
    if (token)
        localStorage.setItem(TOKEN_KEY, token);
    else
        localStorage.removeItem(TOKEN_KEY);
}
export function getAuthToken(): string | null {
    return authToken;
}
async function http<T>(path: string, init?: RequestInit): Promise<T> {
    if (SHOWCASE_MODE)
        return showcaseHttp<T>(path, init);
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-App-Language": getLanguage(),
        ...((init?.headers as Record<string, string>) ?? {}),
    };
    if (authToken)
        headers["Authorization"] = `Bearer ${authToken}`;
    const res = await fetch(`${BASE}${path}`, { ...init, headers });
    // 401 → 清 token，跳登录（避免依赖 React context，用硬跳转）
    if (res.status === 401 && !path.startsWith("/auth/")) {
        setAuthToken(null);
        if (typeof window !== "undefined" && window.location.pathname !== "/login") {
            window.location.href = "/login";
        }
        throw new Error(tr("未登录或登录已过期"));
    }
    if (!res.ok) {
        // body stream 是一次性的：先读为 text，再尝试 JSON 解析
        let msg = `${res.status}`;
        try {
            const text = await res.text();
            if (text) {
                try {
                    const body = JSON.parse(text);
                    msg = body?.error ?? JSON.stringify(body);
                }
                catch {
                    msg = text.slice(0, 200);
                }
            }
        }
        catch {
            // body 已被消费或不可读，保留 status
        }
        throw new Error(msg);
    }
    if (res.status === 204)
        return undefined as unknown as T;
    return (await res.json()) as T;
}
async function httpBlob(path: string): Promise<Blob> {
    if (SHOWCASE_MODE) {
        const res = await fetch(`${import.meta.env.BASE_URL}reader-demo.pdf`);
        if (!res.ok)
            throw new Error(tr("PDF 演示文件加载失败"));
        return res.blob();
    }
    const headers: Record<string, string> = { "X-App-Language": getLanguage() };
    if (authToken)
        headers.Authorization = `Bearer ${authToken}`;
    const res = await fetch(`${BASE}${path}`, { headers });
    if (res.status === 401) {
        setAuthToken(null);
        throw new Error(tr("未登录或登录已过期"));
    }
    if (!res.ok) {
        const body = await res.json().catch(() => null) as {
            error?: string;
        } | null;
        throw new Error(body?.error ?? `${res.status}`);
    }
    return res.blob();
}
const showcaseReaderItems: unknown[] = [];
/**
 * GitHub 展示专用的只读数据适配层。
 * 数据来自一次真实 GLM 闭环，但仅在 VITE_SHOWCASE=true 的独立构建中打包；
 * 正常开发与生产构建完全不会进入这里。
 */
async function showcaseHttp<T>(path: string, init?: RequestInit): Promise<T> {
    const data = SHOWCASE_DATA;
    if (!data?.user || !data?.map || !data?.quiz) {
        throw new Error(tr("离线展示数据缺失"));
    }
    const url = new URL(path, "https://black-dog.local");
    const pathname = url.pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const quizSession = {
        id: data.quiz.sessionId,
        branchId: data.plan.branchId,
        modelName: data.plan.targetModelName,
        planId: data.plan.id,
        questions: data.quiz.questions,
        createdAt: data.generatedAt,
        mapId: data.map.id,
    };
    let payload: unknown;
    if (pathname === "/auth/login" || pathname === "/auth/register") {
        payload = { token: "showcase-token", user: data.user };
    }
    else if (pathname === "/auth/me") {
        payload = data.user;
    }
    else if (pathname === "/materials" && method === "GET") {
        payload = [data.material];
    }
    else if (/^\/materials\/[^/]+$/.test(pathname) && method === "GET") {
        payload = data.material;
    }
    else if (/^\/materials\/[^/]+\/reader\/items$/.test(pathname) && method === "GET") {
        payload = [...showcaseReaderItems];
    }
    else if (/^\/materials\/[^/]+\/reader\/annotations$/.test(pathname) && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const item = {
            ...body,
            id: `pdf_an_${Date.now()}`,
            materialId: data.material.id,
            kind: "annotation",
            createdAt: new Date().toISOString(),
        };
        showcaseReaderItems.push(item);
        payload = item;
    }
    else if (/^\/materials\/[^/]+\/reader\/translate$/.test(pathname) && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const item = {
            ...body,
            id: `pdf_tr_${Date.now()}`,
            materialId: data.material.id,
            kind: "translation",
            translation: body.selectedText?.startsWith("Attention mechanisms")
                ? tr("注意力机制允许模型在输入和输出位置之间建立全局依赖关系\u3002") : tr("这是所选英文段落的中文译文\u3002"),
            createdAt: new Date().toISOString(),
        };
        showcaseReaderItems.push(item);
        payload = { item, cached: false };
    }
    else if (/^\/materials\/[^/]+\/reader\/ask$/.test(pathname) && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        payload = {
            answer: body.selectedText
                ? tr("这段在说明 **注意力机制** 如何直接建立不同位置之间的依赖关系\u3002Transformer 去掉循环结构后\uFF0C可以并行处理各个位置\uFF0C同时更高效地连接远距离信息\u3002") : tr("请先选择一段原文\uFF0C我会结合该段落解释术语与论证\u3002"),
            suggestedFollowups: [tr("自注意力的权重如何计算\uFF1F"), tr("它为什么比循环结构更易并行\uFF1F")],
        };
    }
    else if (/^\/materials\/[^/]+\/reader\/items\/[^/]+$/.test(pathname) && method === "DELETE") {
        const itemId = pathname.split("/").at(-1);
        const index = showcaseReaderItems.findIndex((item) => (item as {
            id?: string;
        }).id === itemId);
        if (index >= 0)
            showcaseReaderItems.splice(index, 1);
        payload = undefined;
    }
    else if (pathname === "/maps" && method === "GET") {
        payload = [data.map];
    }
    else if (/^\/maps\/[^/]+$/.test(pathname) && method === "GET") {
        payload = data.map;
    }
    else if (pathname === "/folders" && method === "GET") {
        payload = [];
    }
    else if (pathname === "/learning/sessions" && method === "GET") {
        payload = [];
    }
    else if (pathname === "/history/profile" || pathname === "/profile") {
        payload = data.profile;
    }
    else if (pathname === "/history" || pathname.startsWith("/history/branches/")) {
        payload = data.history;
    }
    else if (pathname === "/quiz/sessions") {
        payload = [
            {
                id: quizSession.id,
                branchId: quizSession.branchId,
                modelName: quizSession.modelName,
                planId: quizSession.planId,
                questionCount: quizSession.questions.length,
                createdAt: quizSession.createdAt,
                mapId: data.map.id,
                mapTitle: data.map.title,
                submitted: true,
                totalScore: data.result.totalScore,
                maxScore: data.result.maxScore,
            },
        ];
    }
    else if (/^\/quiz\/session\/[^/]+\/result-tutor-messages$/.test(pathname)) {
        payload = [];
    }
    else if (/^\/quiz\/session\/[^/]+$/.test(pathname)) {
        payload = quizSession;
    }
    else if (pathname === "/quiz/plan" && method === "POST") {
        payload = { questionPlan: data.plan, usedLlm: true };
    }
    else if (pathname === "/quiz/generate" && method === "POST") {
        payload = { ...data.quiz, dropped: [], retried: false, usedLlm: true };
    }
    else if (pathname === "/quiz/submit" && method === "POST") {
        payload = data.result;
    }
    else {
        throw new Error(tr("离线展示尚未实现接口\uFF1A{0} {1}", [method, pathname]));
    }
    return payload as T;
}
// ---- types of API payloads ----
import type { AnswerRecord, AuthUser, ExamFocus, ExamFocusSuggestion, LearnerProfile, LearningSession, LearningSessionSummary, LearningJob, MapJob, MapMode, Material, MicroCheckAnswer, MicroCheckResult, MapFolder, FolderLearningPath, QuestionPlan, QuizSession, QuizSessionSummary, RecommendedQuizSetup, ThinkingMap, TutorChatMessage, TutorChatResponse, UserAnswer, PdfReaderItem, PdfSelectionRect, PdfTypography, } from "../types";
export interface QuizSetupPayload {
    branchId: string;
    choice: number;
    short_answer: number;
    analysis: number;
    calculation: number;
    difficulty: "easy" | "medium" | "hard" | "mixed";
    focusWeakness: boolean;
}
export interface PlanResponse {
    questionPlan: QuestionPlan;
    usedLlm?: boolean;
}
export interface GenerateResponse {
    sessionId: string;
    questions: QuizSession["questions"];
    dropped: {
        errors: string[];
    }[];
    retried: boolean;
    usedLlm?: boolean;
}
export interface SubmitResponse {
    totalScore: number;
    maxScore: number;
    records: AnswerRecord[];
    weakConcepts: string[];
    recommendations: string[];
    profile: LearnerProfile;
    sessionId: string;
}
export const api = {
    // auth
    auth: {
        register: (username: string, password: string) => http<{
            token: string;
            user: AuthUser;
        }>("/auth/register", {
            method: "POST",
            body: JSON.stringify({ username, password }),
        }),
        login: (username: string, password: string) => http<{
            token: string;
            user: AuthUser;
        }>("/auth/login", {
            method: "POST",
            body: JSON.stringify({ username, password }),
        }),
        me: () => http<AuthUser>("/auth/me"),
    },
    // materials
    listMaterials: (folderId?: string) => http<Material[]>(`/materials${folderId ? `?folderId=${encodeURIComponent(folderId)}` : ""}`),
    createMaterial: (m: Partial<Material>, folderId?: string | null) => http<Material>("/materials", {
        method: "POST",
        body: JSON.stringify({ ...m, folderId }),
    }),
    getMaterial: (id: string) => http<Material>(`/materials/${id}`),
    getMaterialSource: (id: string) => httpBlob(`/materials/${id}/source`),
    listPdfReaderItems: (id: string) => http<PdfReaderItem[]>(`/materials/${id}/reader/items`),
    addPdfAnnotation: (id: string, selection: {
        selectedText: string;
        pageNumber: number;
        rects: PdfSelectionRect[];
        typography: PdfTypography;
        color?: string;
    }) => http<PdfReaderItem>(`/materials/${id}/reader/annotations`, {
        method: "POST",
        body: JSON.stringify(selection),
    }),
    translatePdfSelection: (id: string, selection: {
        selectedText: string;
        pageNumber: number;
        rects: PdfSelectionRect[];
        typography: PdfTypography;
        color?: string;
    }) => http<{
        item: PdfReaderItem;
        cached: boolean;
    }>(`/materials/${id}/reader/translate`, {
        method: "POST",
        body: JSON.stringify(selection),
    }),
    askPdfTutor: (id: string, input: {
        question: string;
        selectedText?: string;
        pageNumber?: number;
    }) => http<{
        answer: string;
        suggestedFollowups: string[];
    }>(`/materials/${id}/reader/ask`, {
        method: "POST",
        body: JSON.stringify(input),
    }),
    deletePdfReaderItem: (materialId: string, itemId: string) => http<void>(`/materials/${materialId}/reader/items/${itemId}`, { method: "DELETE" }),
    uploadMaterial: (filename: string, dataBase64: string, title?: string, folderId?: string | null) => http<{
        material: Material;
        meta: {
            method: string;
            chars: number;
            warnings: string[];
        };
    }>("/materials/upload", {
        method: "POST",
        body: JSON.stringify({ filename, dataBase64, title, folderId }),
    }),
    moveMaterial: (id: string, folderId: string | null) => http<{
        folderId: string | null;
    }>(`/materials/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ folderId }),
    }),
    deleteMaterial: (id: string) => http<void>(`/materials/${id}`, { method: "DELETE" }),
    // map（多 map per user，按文件夹分类）
    listMaps: (folderId?: string) => http<ThinkingMap[]>(`/maps${folderId ? `?folderId=${encodeURIComponent(folderId)}` : ""}`),
    getMap: () => http<ThinkingMap[]>("/maps").then((ms) => ms[0] ?? null),
    getMapById: (id: string) => http<ThinkingMap>(`/maps/${id}`),
    deleteMap: (id: string) => http<void>(`/maps/${id}`, { method: "DELETE" }),
    patchMap: (id: string, patch: {
        title?: string;
        folderId?: string | null;
    }) => http<ThinkingMap>(`/maps/${id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
    }),
    startMapGeneration: (materialIds: string[], opts: {
        targetBranchCount?: number;
        folderId?: string;
        mode?: MapMode;
        examFocus?: ExamFocus;
    } = {}) => http<{
        jobId: string;
        status: string;
    }>("/maps/generate", {
        method: "POST",
        body: JSON.stringify({
            materialIds,
            targetBranchCount: opts.targetBranchCount ?? 10,
            folderId: opts.folderId,
            mode: opts.mode ?? "thinking",
            ...(opts.mode === "exam" && opts.examFocus
                ? { examFocus: opts.examFocus }
                : {}),
        }),
    }),
    preExtractExamFocus: (payload: {
        materialIds?: string[];
        files?: {
            filename: string;
            dataBase64: string;
        }[];
        prompt?: string;
        folderId?: string;
    } | string[] = []) => {
        const body = Array.isArray(payload)
            ? { materialIds: payload }
            : payload;
        return http<ExamFocusSuggestion & {
            meta?: {
                filesProcessed: number;
                filesFailed: number;
                fileErrors: {
                    filename: string;
                    error: string;
                }[];
                fileWarnings: string[];
                materialsUsed: number;
                promptProvided: boolean;
            };
        }>("/maps/generate/pre-extract", {
            method: "POST",
            body: JSON.stringify(body),
        });
    },
    getMapJob: (jobId: string) => http<MapJob>(`/maps/jobs/${jobId}`),
    // folders（用户自建命名文件夹）
    listFolders: () => http<MapFolder[]>("/folders"),
    createFolder: (name: string, subjectArea?: string) => http<MapFolder>("/folders", {
        method: "POST",
        body: JSON.stringify({ name, subjectArea }),
    }),
    renameFolder: (id: string, name: string) => http<MapFolder>(`/folders/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ name }),
    }),
    reorderFolder: (id: string, sortOrder: number) => http<MapFolder>(`/folders/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ sortOrder }),
    }),
    deleteFolder: (id: string) => http<{
        movedToUncategorized: number;
    }>(`/folders/${id}`, {
        method: "DELETE",
    }),
    getFolderLearningPath: (folderId: string) => http<{
        path: FolderLearningPath | null;
    }>(`/folders/${folderId}/learning-path`),
    generateFolderLearningPath: (folderId: string) => http<{
        path: FolderLearningPath;
        branchCount: number;
    }>(`/folders/${folderId}/learning-path`, { method: "POST" }),
    // quiz
    plan: (payload: QuizSetupPayload) => http<PlanResponse>("/quiz/plan", {
        method: "POST",
        body: JSON.stringify(payload),
    }),
    generate: (plan: QuestionPlan) => http<GenerateResponse>("/quiz/generate", {
        method: "POST",
        body: JSON.stringify({
            questionPlanId: plan.id,
            questionPlan: plan,
        }),
    }),
    submit: (quizSessionId: string, answers: Record<string, UserAnswer>) => http<SubmitResponse>("/quiz/submit", {
        method: "POST",
        body: JSON.stringify({ quizSessionId, answers }),
    }),
    listQuizSessions: () => http<QuizSessionSummary[]>("/quiz/sessions"),
    getQuizSession: (id: string) => http<QuizSession>(`/quiz/session/${id}`),
    // history / profile
    listHistory: (filter?: {
        folderId?: string;
        mapId?: string;
    }) => {
        const qs = new URLSearchParams();
        if (filter?.folderId)
            qs.set("folderId", filter.folderId);
        if (filter?.mapId)
            qs.set("mapId", filter.mapId);
        const query = qs.toString();
        return http<AnswerRecord[]>(`/history${query ? `?${query}` : ""}`);
    },
    listHistoryByBranch: (branchId: string) => http<AnswerRecord[]>(`/history/branches/${branchId}`),
    getProfile: () => http<LearnerProfile>("/history/profile"),
    // learning session (PLAN §10 / §24)
    listLearningSessions: () => http<LearningSessionSummary[]>("/learning/sessions"),
    deleteLearningSession: (sessionId: string) => http<void>(`/learning/sessions/${sessionId}`, { method: "DELETE" }),
    createLearningSession: (branchId: string) => http<{
        jobId: string;
        status: string;
    }>("/learning/session", {
        method: "POST",
        body: JSON.stringify({ branchId }),
    }),
    getLearningJob: (jobId: string) => http<LearningJob>(`/learning/session-jobs/${jobId}`),
    getLearningSession: (sessionId: string) => http<{
        session: LearningSession;
        tutorMessages: TutorChatMessage[];
    }>(`/learning/session/${sessionId}`),
    updateLearningStep: (sessionId: string, currentStepIndex: number) => http<{
        session: LearningSession;
    }>(`/learning/session/${sessionId}/step`, {
        method: "PUT",
        body: JSON.stringify({ currentStepIndex }),
    }),
    submitMicroCheck: (sessionId: string, answers: MicroCheckAnswer[]) => http<{
        results: MicroCheckResult[];
        recommendedQuizSetup: RecommendedQuizSetup;
        session: LearningSession;
    }>(`/learning/session/${sessionId}/micro-check/submit`, {
        method: "POST",
        body: JSON.stringify({ answers }),
    }),
    sendTutorChat: (sessionId: string, message: string, currentStepId: string) => http<TutorChatResponse & {
        messages: TutorChatMessage[];
    }>(`/learning/session/${sessionId}/tutor-chat`, {
        method: "POST",
        body: JSON.stringify({ message, currentStepId }),
    }),
    completeLearningSession: (sessionId: string) => http<{
        session: LearningSession;
        recommendedQuizSetup: RecommendedQuizSetup;
    }>(`/learning/session/${sessionId}/complete`, { method: "POST" }),
    // Result 页 Tutor 复盘（POST 发消息 / GET 拉历史）
    listResultTutorMessages: (sessionId: string) => http<TutorChatMessage[]>(`/quiz/session/${sessionId}/result-tutor-messages`),
    sendResultTutorChat: (sessionId: string, message: string) => http<TutorChatResponse & {
        messages: TutorChatMessage[];
    }>(`/quiz/session/${sessionId}/result-tutor-chat`, {
        method: "POST",
        body: JSON.stringify({ message }),
    }),
};
