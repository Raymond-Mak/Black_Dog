// =====================================================
// AI Learning Helper - 核心数据类型定义
// 依据 plan.md 第 3 节
// =====================================================

// ---------- 基础枚举 ----------
export type QuestionType =
  | "choice"
  | "short_answer"
  | "analysis"
  | "calculation";
export type DifficultyLevel = "easy" | "medium" | "hard";
export type MaterialType = "text" | "markdown" | "pdf" | "ppt" | "txt";

// ---------- 3.1 Material ----------
export interface MaterialChunk {
  id: string;
  materialId: string;
  text: string;
  sourceTitle?: string;
  sectionTitle?: string;
  pageNumber?: number;
  embedding?: number[];
}

export interface Material {
  id: string;
  title: string;
  type: MaterialType;
  rawText: string;
  chunks: MaterialChunk[];
  /** 所属文件夹 ID；null/undefined 表示未分类。 */
  folderId?: string | null;
  readerSupported?: boolean;
  hasSourceFile?: boolean;
  sourceFilename?: string;
  sourceSize?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PdfSelectionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfTypography {
  fontFamily: "serif" | "sans-serif";
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
}

export interface PdfReaderItem {
  id: string;
  materialId: string;
  kind: "annotation" | "translation";
  selectedText: string;
  translation?: string;
  targetLanguage?: "zh" | "en";
  pageNumber: number;
  rects: PdfSelectionRect[];
  typography: PdfTypography;
  color: string;
  createdAt: string;
}

// ---------- 3.2 Thinking Map ----------
export interface EvidenceSource {
  materialId?: string;
  title: string;
  section?: string;
  quote?: string;
}

export interface MapBranch {
  id: string;
  modelName: string;
  coreQuestion: string;
  modelSummary: string;
  prerequisites: string[];
  coreConcepts: string[];
  commonMisconceptions: string[];
  questionTypes: QuestionType[];
  difficultyLadder: DifficultyLevel[];
  evidenceSources: EvidenceSource[];
  // Learning Session 扩展（PLAN §5.3）；缺失时后端兜底 general / conceptual
  subjectArea?: SubjectArea;
  learningModes?: LearningMode[];
  /** exam 模式专属：本 branch 对应的 outline 模块 Markdown 片段 */
  examPoints?: string;
}

// ---------- Thinking Map 模式（思维模型 / 期末考试）----------
export type MapMode = "thinking" | "exam";

/**
 * exam 模式下用户配置的"重点考点与考试题型"模块。
 * 核心是 outline（地毯式 Markdown 考点大纲）。
 */
export interface ExamFocus {
  /** 地毯式考点大纲（Markdown，必填）*/
  outline: string;
  questionTypes: { type: QuestionType; count: number }[];
  notes?: string;
}

/** AI 预提取考点返回结构 */
export interface ExamFocusSuggestion {
  suggestedOutline: string;
  suggestedTypes: { type: QuestionType; count: number }[];
  rationale?: string;
}

// ---------- Learning Session（PLAN §5 / §7 / §8 / §9）----------
export type SubjectArea =
  | "computer_science"
  | "mathematics"
  | "engineering"
  | "physics"
  | "chemistry"
  | "biology"
  | "medicine"
  | "humanities"
  | "social_science"
  | "ethics"
  | "language_learning"
  | "general";

export type LearningMode =
  | "conceptual"
  | "calculation"
  | "procedural"
  | "visual"
  | "coding"
  | "case_based"
  | "experimental"
  | "argumentative"
  | "memorization";

export type LearningStepType =
  | "overview"
  | "model_diagram"
  | "concept_chain"
  | "core_mechanism"
  | "worked_example"
  | "misconceptions"
  | "micro_check"
  | "quiz_ready"
  | "formula_derivation"
  | "calculation_drill"
  | "visual_diagram"
  | "step_by_step_trace"
  | "code_walkthrough"
  | "debugging_task"
  | "case_analysis"
  | "comparison"
  | "claim_evidence_reasoning"
  | "experiment_design"
  | "data_interpretation"
  | "memory_anchor"
  | "retrieval_practice";

export interface QuizRelevance {
  canGenerateChoice: boolean;
  canGenerateBlank: boolean;
  canGenerateCalculation: boolean;
  relatedQuestionTemplates: string[];
}

export interface OverviewPayload {
  coreQuestion: string;
  modelSummary: string;
  useCases: string[];
  failureModes: string[];
}

export interface ConceptChainConcept {
  name: string;
  explanation: string;
  dependsOn?: string[];
}

export interface ConceptChainPayload {
  prerequisites: string[];
  coreConcepts: ConceptChainConcept[];
}

export interface WorkedExamplePayload {
  exampleStem: string;
  solutionSteps: string[];
  keyTakeaway: string;
}

export interface MisconceptionCard {
  wrongStatement: string;
  whyWrong: string;
  correctUnderstanding: string;
  howToDetectInQuestions: string;
}

export interface MisconceptionPayload {
  cards: MisconceptionCard[];
}

export interface MicroCheckOption {
  id: string;
  text: string;
}

export interface MicroCheckQuestion {
  id: string;
  type: "choice" | "blank" | "calculation" | "short_explanation";
  stem: string;
  options?: MicroCheckOption[];
  correctAnswer: string | string[] | number;
  acceptableVariants?: string[];
  tolerance?: number;
  explanation: string;
  targetConcepts: string[];
  totalPoints: number;
}

export interface MicroCheckPayload {
  questions: MicroCheckQuestion[];
}

export interface ExtensionStepPayload {
  items: unknown[];
  [key: string]: unknown;
}

/** model_diagram 步骤：LLM 产出的自包含 HTML+CSS，前端用 Shadow DOM 渲染 */
export interface ModelDiagramPayload {
  html: string;
  css: string;
  legend?: string;
}

export type LearningStepPayload =
  | OverviewPayload
  | ConceptChainPayload
  | WorkedExamplePayload
  | MisconceptionPayload
  | MicroCheckPayload
  | ModelDiagramPayload
  | ExtensionStepPayload;

export interface LearningStep {
  id: string;
  type: LearningStepType;
  title: string;
  objective: string;
  content: string;
  relatedConcepts: string[];
  materialChunkIds?: string[];
  evidenceSources?: EvidenceSource[];
  quizRelevance?: QuizRelevance;
  payload?: LearningStepPayload;
}

export interface MicroCheckAnswer {
  questionId: string;
  answer: string | string[] | number;
}

export interface MicroCheckResult {
  questionId: string;
  userAnswer: string | string[] | number;
  score: number;
  totalPoints: number;
  correct: boolean;
  scoringReason: string;
  targetConcepts: string[];
  detectedErrors?: DetectedError[];
}

export interface RecommendedQuizSetup {
  choiceCount: number;
  blankCount: number;
  calculationCount: number;
  difficulty: "easy" | "medium" | "hard" | "mixed";
  focusWeakness: boolean;
  focusConcepts: string[];
  reason: string;
}

export interface LearningSession {
  id: string;
  branchId: string;
  modelName: string;
  subjectArea: SubjectArea;
  learningModes: LearningMode[];
  steps: LearningStep[];
  currentStepIndex: number;
  microCheckResults: MicroCheckResult[];
  recommendedQuizSetup?: RecommendedQuizSetup;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface TutorChatMessage {
  id: string;
  sessionId: string;
  branchId: string;
  stepId: string;
  role: "user" | "assistant";
  content: string;
  citedChunks?: EvidenceSource[];
  createdAt: string;
}

export interface TutorChatResponse {
  answer: string;
  citedChunks: EvidenceSource[];
  suggestedFollowups: string[];
}

export interface ThinkingMap {
  id: string;
  title: string;
  description: string;
  branches: MapBranch[];
  createdAt: string;
  updatedAt: string;
  folderId?: string | null;
  subjectArea?: SubjectArea;
  /** 缺省视为 "thinking"（向后兼容） */
  mode?: MapMode;
  /** 仅 mode === "exam" 时存在 */
  examFocus?: ExamFocus;
}

// ---------- Map Folder（用户自建命名文件夹）----------
export interface MapFolder {
  id: string;
  userId: string;
  name: string;
  subjectArea: string;
  sortOrder: number;
  mapCount: number;
  createdAt: string;
  updatedAt: string;
}

// ---------- 文件夹学习顺序 ----------
export interface LearningPathStage {
  stage: number;
  branchIds: string[];
  note?: string;
}

export interface FolderLearningPath {
  folderId: string;
  stages: LearningPathStage[];
  rationale?: string;
  createdAt: string;
  updatedAt: string;
}

// ---------- 生成进度（Map / Learning 共用） ----------
export interface JobProgress {
  /** 当前阶段人话描述，如「构建步骤 3/8 · 核心概念链」 */
  stage: string;
  /** 已完成子步数 */
  current?: number;
  /** 总子步数 */
  total?: number;
}

// ---------- Map 生成任务（异步轮询） ----------
export type MapJobStatus = "pending" | "done" | "error";

export interface MapJob {
  id: string;
  status: MapJobStatus;
  map?: ThinkingMap;
  note?: string;
  error?: string;
  progress?: JobProgress;
  createdAt: string;
  updatedAt: string;
}

// ---------- Learning Session 构建任务（异步轮询） ----------
export type LearningJobStatus = "pending" | "done" | "error";

export interface LearningJob {
  id: string;
  userId: string;
  branchId: string;
  status: LearningJobStatus;
  session?: LearningSession;
  progress: JobProgress;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

// ---------- 用户（鉴权） ----------
export interface AuthUser {
  id: string;
  username: string;
}

// ---------- 3.3 Question Plan ----------
export interface PlannedQuestionItem {
  questionType: QuestionType;
  targetConcept: string;
  difficulty: DifficultyLevel;
  purpose: string;
  misconceptionToTest?: string;
}

export interface QuestionPlan {
  id: string;
  branchId: string;
  targetModelName: string;
  trainingGoal: string;
  selectedConcepts: string[];
  weakConceptsFromHistory: string[];
  questionDistribution: {
    choice: number;
    short_answer: number;
    analysis: number;
    calculation: number;
  };
  difficultyMix: {
    easy: number;
    medium: number;
    hard: number;
  };
  plannedItems: PlannedQuestionItem[];
  createdAt: string;
}

// ---------- 3.4 - 3.7 Question ----------
export interface ScoringRule {
  totalPoints: number;
  rubricItems: RubricItem[];
  commonDeductions: CommonDeduction[];
}

export interface RubricItem {
  id: string;
  description: string;
  points: number;
  requiredKeywords?: string[];
}

export interface CommonDeduction {
  errorType: string;
  description: string;
  deductionPoints: number;
}

export interface BaseQuestion {
  id: string;
  type: QuestionType;
  branchId: string;
  modelName: string;
  targetConcepts: string[];
  difficulty: DifficultyLevel;
  stem: string;
  explanation: string;
  evidenceSources: EvidenceSource[];
  scoring: ScoringRule;
}

// 选择题
export interface ChoiceOption {
  id: string;
  text: string;
}

export interface ChoiceQuestion extends BaseQuestion {
  type: "choice";
  options: ChoiceOption[];
  correctOptionIds: string[];
  isMultipleChoice: boolean;
}

// 简答题 / 分析题（自由文本，LLM 判分）
export interface ShortAnswerQuestion extends BaseQuestion {
  type: "short_answer";
  referenceAnswer: string;
  keyPoints: string[];
}

export interface AnalysisQuestion extends BaseQuestion {
  type: "analysis";
  referenceAnswer: string;
  keyPoints: string[];
}

// 计算题
export interface CalculationVariable {
  symbol: string;
  value: number | string;
  unit?: string;
  description: string;
}

export interface CalculationResult {
  value: number | string;
  unit?: string;
  expression?: string;
}

export interface CalculationQuestion extends BaseQuestion {
  type: "calculation";
  variables: CalculationVariable[];
  expectedResult: CalculationResult;
  solutionSteps: string[];
  tolerance?: number;
}

export type AnyQuestion =
  | ChoiceQuestion
  | ShortAnswerQuestion
  | AnalysisQuestion
  | CalculationQuestion;

// ---------- 3.9 AnswerRecord ----------
export type UserAnswer =
  | { type: "choice"; selectedOptionIds: string[] }
  | { type: "short_answer"; text: string }
  | { type: "analysis"; text: string }
  | { type: "calculation"; finalAnswer: string; steps?: string };

export interface DetectedError {
  concept: string;
  errorType: string;
  description: string;
}

export interface AnswerRecord {
  id: string;
  quizSessionId: string;
  questionId: string;
  branchId: string;
  modelName: string;
  questionType: QuestionType;
  targetConcepts: string[];
  userAnswer: UserAnswer;
  correctAnswer: unknown;
  score: number;
  totalPoints: number;
  scoringReason: string;
  detectedErrors: DetectedError[];
  createdAt: string;
  mapId?: string;
  folderId?: string;
  /** 历史页 JOIN 出来的展示字段 */
  mapTitle?: string;
  folderName?: string;
}

// ---------- 3.10 LearnerProfile ----------
export interface ConceptMastery {
  concept: string;
  mastery: number;
  attempts: number;
  correctCount: number;
  averageScore: number;
  recentErrors: string[];
}

export interface BranchMastery {
  branchId: string;
  modelName: string;
  overallMastery: number;
  conceptMastery: ConceptMastery[];
  recentWeakConcepts: string[];
}

export interface LearnerProfile {
  id: string;
  branchStats: BranchMastery[];
  updatedAt: string;
}

// ---------- Quiz Session ----------
export interface QuizSession {
  id: string;
  branchId: string;
  modelName: string;
  planId: string;
  questions: AnyQuestion[];
  createdAt: string;
  mapId?: string;
  folderId?: string;
}

// ---------- 历史列表摘要（PLAN §32）----------
export interface LearningSessionSummary {
  id: string;
  branchId: string;
  modelName: string;
  subjectArea: SubjectArea;
  learningModes: LearningMode[];
  currentStepIndex: number;
  stepsCount: number;
  steps: { id: string; type: string; title: string }[];
  microCheckDone: boolean;
  hasRecommendation: boolean;
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface QuizSessionSummary {
  id: string;
  branchId: string;
  modelName: string;
  planId: string;
  questionCount: number;
  createdAt: string;
  mapId?: string;
  folderId?: string;
  mapTitle?: string;
  folderName?: string;
  submitted: boolean;
  totalScore?: number;
  maxScore?: number;
}
