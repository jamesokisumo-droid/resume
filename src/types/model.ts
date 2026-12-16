export type AlgorithmKind = 'logistic_regression' | 'complement_nb' | 'multinomial_nb';

export interface HfDatasetSpec {
  id: string;
  label: string;
  description: string;
  license: string;
  language: string;
  approxRows: number;
  approxClasses: number;
  cardUrl: string;
  textColumn: string;
  labelColumn: string;
}

export interface SplitSummary {
  requestedRatio: { train: number; val: number; test: number };
  actualRatio: { train: number; val: number; test: number };
  counts: {
    rawRows: number;
    duplicatesRemoved: number;
    shortOrInvalidRemoved: number;
    rareClassRemoved: number;
    usedTotal: number;
    train: number;
    val: number;
    test: number;
  };
  overlapVerifiedZero: boolean;
  seed: number;
  stratified: boolean;
  classCount: number;
}

export interface EvalMetrics {
  accuracy: number;
  top3Accuracy: number;
  macroPrecision: number;
  macroRecall: number;
  macroF1: number;
  weightedF1: number;
}

export interface CandidateResult {
  id: string;
  label: string;
  algorithm: AlgorithmKind;
  ngrams: 1 | 2;
  regularizationOrAlpha: number;
  maxFeatures: number;
  trainTimeMs: number;
  valAccuracy: number;
  valMacroF1: number;
  valTop3Accuracy: number;
  selected: boolean;
}

export interface ClassMetricRow {
  category: string;
  trainCount: number;
  valCount: number;
  testCount: number;
  precision: number;
  recall: number;
  f1: number;
  topTerms: string[];
}

export interface ConfusionPair {
  actual: string;
  predicted: string;
  count: number;
}

export interface TestPredictionSample {
  id: string;
  snippet: string;
  actual: string;
  predicted: string;
  confidence: number;
  correct: boolean;
  top3: { category: string; probability: number }[];
}

export interface TrainedModelReport {
  modelId: string;
  trainedAt: string;
  dataset: HfDatasetSpec;
  dataSource: 'huggingface_live' | 'huggingface_cache';
  durationMs: number;
  vocabularySize: number;
  winningModel: {
    label: string;
    algorithm: AlgorithmKind;
    ngrams: 1 | 2;
    regularizationOrAlpha: number;
    maxFeatures: number;
    calibrationTemperature: number;
  };
  split: SplitSummary;
  validationMetrics: EvalMetrics;
  testMetrics: EvalMetrics;
  validationSweep: CandidateResult[];
  perClass: ClassMetricRow[];
  topConfusions: ConfusionPair[];
  testSamples: TestPredictionSample[];
}

export interface TrainingRunHistoryItem {
  modelId: string;
  trainedAt: string;
  datasetId: string;
  datasetLabel: string;
  ratioLabel: string;
  seed: number;
  usedTotal: number;
  classCount: number;
  winningLabel: string;
  valMacroF1: number;
  testAccuracy: number;
  testMacroF1: number;
  testTop3Accuracy: number;
  durationMs: number;
}

export interface ModelStatusResponse {
  hasModel: boolean;
  isTraining: boolean;
  activeReport: TrainedModelReport | null;
  history: TrainingRunHistoryItem[];
  datasets: HfDatasetSpec[];
}

export interface TrainRequestPayload {
  datasetId: string;
  trainRatio: number;
  valRatio: number;
  testRatio: number;
  seed: number;
  maxSamples?: number;
  forceRefresh?: boolean;
}

export interface PredictionMatchTerm {
  term: string;
  weight: number;
}

export interface ModelPredictionResponse {
  modelId: string;
  datasetId: string;
  datasetLabel: string;
  winningLabel: string;
  topCategory: string;
  confidence: number;
  tokenCount: number;
  predictions: { category: string; probability: number }[];
  matchedTerms: PredictionMatchTerm[];
}
