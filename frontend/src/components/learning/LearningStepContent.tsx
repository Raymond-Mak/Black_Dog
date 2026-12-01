// =====================================================
// PLAN §22 — LearningStepContent 渲染分发器
// =====================================================
import type {
  LearningStep,
  MicroCheckAnswer,
  MicroCheckResult,
} from "../../types";
import {
  ConceptChainStep,
  CoreMechanismStep,
  ExtensionStep,
  MicroCheckStep,
  MisconceptionsStep,
  ModelDiagramStep,
  OverviewStep,
  QuizReadyStep,
  WorkedExampleStep,
} from "./stepRenderers";

export interface LearningStepContentProps {
  step: LearningStep;
  microCheckResults: MicroCheckResult[];
  submittingMicro: boolean;
  onSubmitMicroCheck: (answers: MicroCheckAnswer[]) => void;
}

export default function LearningStepContent({
  step,
  microCheckResults,
  submittingMicro,
  onSubmitMicroCheck,
}: LearningStepContentProps) {
  switch (step.type) {
    case "overview":
      return <OverviewStep step={step} />;
    case "model_diagram":
      return <ModelDiagramStep step={step} />;
    case "visual_diagram":
      return step.payload && "html" in step.payload &&
        typeof step.payload.html === "string" && step.payload.html.trim()
        ? <ModelDiagramStep step={step} />
        : <ExtensionStep step={step} />;
    case "concept_chain":
      return <ConceptChainStep step={step} />;
    case "core_mechanism":
      return <CoreMechanismStep step={step} />;
    case "worked_example":
      return <WorkedExampleStep step={step} />;
    case "misconceptions":
      return <MisconceptionsStep step={step} />;
    case "micro_check":
      return (
        <MicroCheckStep
          step={step}
          results={microCheckResults}
          submitting={submittingMicro}
          onSubmit={onSubmitMicroCheck}
        />
      );
    case "quiz_ready":
      return <QuizReadyStep step={step} />;
    default:
      return <ExtensionStep step={step} />;
  }
}
