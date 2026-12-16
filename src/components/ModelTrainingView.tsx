import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Play,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { predictCategory, trainModel } from '../lib/api';
import { formatShortDate } from '../lib/format';
import type {
  ModelPredictionResponse,
  ModelStatusResponse,
  TrainedModelReport,
  TrainingRunHistoryItem,
} from '../types/model';
import type { ResumeRecord } from '../types/resume';

interface ModelTrainingViewProps {
  status: ModelStatusResponse | null;
  loading: boolean;
  loadError: string | null;
  resumes: ResumeRecord[];
  onRetryLoad: () => void;
  onModelTrained: (report: TrainedModelReport, history: TrainingRunHistoryItem[]) => void;
}

type ResultTab = 'sweep' | 'classes' | 'samples' | 'test' | 'history';
type SampleFilter = 'all' | 'correct' | 'errors';

const QUICK_TEST_SAMPLES: { label: string; text: string }[] = [
  {
    label: 'Accountant',
    text: 'Certified Public Accountant (CPA) with 6 years of experience in general ledger reconciliation, GAAP financial reporting, accounts payable and receivable, tax preparation, quarterly audits, QuickBooks, SAP, and Excel variance analysis.',
  },
  {
    label: 'HR Specialist',
    text: 'Human Resources Manager specializing in full-cycle recruiting, employee onboarding, benefits administration, payroll coordination, performance reviews, HRIS systems (Workday, ADP), labor compliance, and workplace retention programs.',
  },
  {
    label: 'IT Systems',
    text: 'Information Technology Administrator with experience managing Windows Server, Active Directory, Linux infrastructure, TCP/IP networking, VMware virtualization, firewall security, SQL databases, help desk escalation, and cloud migration.',
  },
  {
    label: 'Healthcare',
    text: 'Registered Nurse and clinical coordinator with 5 years in acute patient care, medication administration, vital signs monitoring, electronic health records (Epic), HIPAA compliance, triage protocols, and interdisciplinary discharge planning.',
  },
];

function pct(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function buildResumeClassificationText(resume: ResumeRecord): string {
  const parts: string[] = [];
  if (resume.headline) parts.push(resume.headline);
  if (resume.summary) parts.push(resume.summary);
  if (resume.skills.length > 0) {
    parts.push(`Skills: ${resume.skills.map((s) => s.name).join(', ')}`);
  }
  for (const exp of resume.experience.slice(0, 8)) {
    parts.push([exp.role, exp.company, ...exp.highlights.slice(0, 4)].filter(Boolean).join('. '));
  }
  for (const edu of resume.education.slice(0, 4)) {
    parts.push([edu.degree, edu.field, edu.institution].filter(Boolean).join(' '));
  }
  if (resume.certifications.length > 0) {
    parts.push(resume.certifications.join(', '));
  }
  return parts.join('\n').trim();
}

export function ModelTrainingView({
  status,
  loading,
  loadError,
  resumes,
  onRetryLoad,
  onModelTrained,
}: ModelTrainingViewProps) {
  const datasets = status?.datasets ?? [];
  const report = status?.activeReport ?? null;
  const history = status?.history ?? [];

  const [selectedDatasetId, setSelectedDatasetId] = useState<string>(
    report?.dataset.id || 'opensporks/resumes'
  );
  const [trainRatio, setTrainRatio] = useState<number>(70);
  const [valRatio, setValRatio] = useState<number>(20);
  const [testRatio, setTestRatio] = useState<number>(10);
  const [seed, setSeed] = useState<number>(42);
  const [forceRefresh, setForceRefresh] = useState<boolean>(false);

  const [training, setTraining] = useState<boolean>(false);
  const [trainError, setTrainError] = useState<string | null>(null);
  const [trainNotice, setTrainNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ResultTab>('sweep');
  const [classQuery, setClassQuery] = useState<string>('');
  const [sampleFilter, setSampleFilter] = useState<SampleFilter>('all');

  const [probeText, setProbeText] = useState<string>(QUICK_TEST_SAMPLES[0].text);
  const [probing, setProbing] = useState<boolean>(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [probeResult, setProbeResult] = useState<ModelPredictionResponse | null>(null);

  const ratioSum = trainRatio + valRatio + testRatio;
  const ratioValid =
    ratioSum === 100 &&
    trainRatio >= 40 &&
    trainRatio <= 90 &&
    valRatio >= 5 &&
    valRatio <= 40 &&
    testRatio >= 5 &&
    testRatio <= 40;
  const isDefaultRatio = trainRatio === 70 && valRatio === 20 && testRatio === 10;

  const activeDatasetId = datasets.some((d) => d.id === selectedDatasetId)
    ? selectedDatasetId
    : datasets[0]?.id || 'opensporks/resumes';

  const selectedDataset = datasets.find((d) => d.id === activeDatasetId) ?? null;

  const filteredClasses = useMemo(() => {
    if (!report) return [];
    const q = classQuery.trim().toLowerCase();
    if (!q) return report.perClass;
    return report.perClass.filter(
      (row) =>
        row.category.toLowerCase().includes(q) ||
        row.topTerms.some((t) => t.toLowerCase().includes(q))
    );
  }, [report, classQuery]);

  const filteredSamples = useMemo(() => {
    if (!report) return [];
    if (sampleFilter === 'correct') return report.testSamples.filter((s) => s.correct);
    if (sampleFilter === 'errors') return report.testSamples.filter((s) => !s.correct);
    return report.testSamples;
  }, [report, sampleFilter]);

  const handleResetRatio = () => {
    setTrainRatio(70);
    setValRatio(20);
    setTestRatio(10);
  };

  const handleTrain = async () => {
    if (!ratioValid || training) return;
    setTraining(true);
    setTrainError(null);
    setTrainNotice(null);
    try {
      const result = await trainModel({
        datasetId: activeDatasetId,
        trainRatio,
        valRatio,
        testRatio,
        seed,
        forceRefresh,
      });
      onModelTrained(result.report, result.history);
      setProbeResult(null);
      setTrainNotice(
        `Trained on ${result.report.split.counts.usedTotal.toLocaleString()} resumes from ${result.report.dataset.id} (${result.report.split.counts.train.toLocaleString()} train / ${result.report.split.counts.val.toLocaleString()} val / ${result.report.split.counts.test.toLocaleString()} test) in ${formatDuration(result.report.durationMs)}.`
      );
      setActiveTab('sweep');
    } catch (err) {
      setTrainError(err instanceof Error ? err.message : 'Training failed. Please try again.');
    } finally {
      setTraining(false);
    }
  };

  const handleClassify = async (overrideText?: string) => {
    const input = (overrideText ?? probeText).trim();
    if (input.length < 10 || probing) return;
    setProbing(true);
    setProbeError(null);
    try {
      const res = await predictCategory(input);
      setProbeResult(res);
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : 'Could not classify this text.');
    } finally {
      setProbing(false);
    }
  };

  const clampInt = (raw: string, fallback: number): number => {
    const n = parseInt(raw, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(100, n));
  };

  const barTrain = ratioValid ? trainRatio : 70;
  const barVal = ratioValid ? valRatio : 20;
  const barTest = ratioValid ? testRatio : 10;

  if (loading && !status) {
    return (
      <div className="max-w-7xl mx-auto px-6 sm:px-8 py-8 space-y-6">
        <div className="space-y-2">
          <div className="h-7 w-48 bg-[#EFECE6] rounded-sm animate-pulse" />
          <div className="h-4 w-96 max-w-full bg-[#F2EFE9] rounded-sm animate-pulse" />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-4 border-t border-stone-200">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="space-y-2 py-2">
              <div className="h-3 w-20 bg-[#F2EFE9] rounded-sm animate-pulse" />
              <div className="h-6 w-16 bg-[#EFECE6] rounded-sm animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (loadError && !status) {
    return (
      <div className="max-w-7xl mx-auto px-6 sm:px-8 py-12">
        <div className="max-w-lg py-6 px-6 bg-[#F6F3ED] border border-stone-200 rounded-md space-y-3">
          <p className="text-sm font-semibold text-slate-900">Unable to load model status</p>
          <p className="text-xs text-slate-600">{loadError}</p>
          <button
            type="button"
            onClick={onRetryLoad}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-6 sm:px-8 py-8 space-y-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="max-w-3xl">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance">
            Model training
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
            Train Docket&apos;s supervised resume category classifier on a verified Hugging Face
            dataset with a stratified <span className="font-mono tabular-nums text-slate-800">70 / 20 / 10</span>{' '}
            split. Candidate models are fit on the training split, selected and calibrated on the
            validation split, and scored once on the held-out test split. Structured field
            extraction and translation remain powered by the parsing service.
          </p>
        </div>
        {report && (
          <a
            href="/api/model/export-report"
            download="docket-evaluation-report.json"
            className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-stone-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0 transition-colors duration-150"
          >
            <Download className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
            Download report JSON
          </a>
        )}
      </div>

      {/* Configuration */}
      <section
        aria-labelledby="training-config-heading"
        className="border-t border-b border-stone-200 py-7 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-10 items-start"
      >
        <div>
          <h2 id="training-config-heading" className="text-sm font-bold text-slate-900">
            Hugging Face dataset
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Duplicate resumes are removed before splitting so identical documents never leak across
            training, validation, and test partitions.
          </p>

          <div role="radiogroup" aria-label="Select Hugging Face dataset" className="mt-4 divide-y divide-stone-200 border-t border-b border-stone-200">
            {datasets.map((ds) => {
              const checked = ds.id === activeDatasetId;
              const isActiveTrained = report?.dataset.id === ds.id;
              return (
                <label
                  key={ds.id}
                  className={`flex items-start gap-3 py-3.5 px-3 cursor-pointer transition-colors duration-100 ${
                    checked ? 'bg-[#F6F3ED]' : 'hover:bg-[#F5F2EC]/60'
                  }`}
                >
                  <input
                    type="radio"
                    name="hf-dataset"
                    value={ds.id}
                    checked={checked}
                    disabled={training}
                    onChange={() => setSelectedDatasetId(ds.id)}
                    className="mt-1 accent-[#0F2A4A] shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <span className="text-sm font-semibold text-slate-900">{ds.label}</span>
                      <a
                        href={ds.cardUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 font-mono text-xs text-[#0F2A4A] hover:underline underline-offset-2 whitespace-nowrap shrink-0"
                      >
                        <span>{ds.id}</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">{ds.description}</p>
                    <p className="mt-1.5 text-xs text-slate-500 tabular-nums">
                      {ds.approxRows.toLocaleString()} resumes · {ds.approxClasses} categories ·{' '}
                      {ds.license} · {ds.language}
                      {isActiveTrained && (
                        <span className="text-[#0F2A4A] font-medium"> · Currently active</span>
                      )}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        <div className="lg:border-l lg:border-stone-200 lg:pl-8 space-y-5">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">Split ratio</h3>
            {!isDefaultRatio && (
              <button
                type="button"
                disabled={training}
                onClick={handleResetRatio}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#0F2A4A] hover:text-[#163B66] whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Reset 70 / 20 / 10
              </button>
            )}
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="ratio-train" className="block text-xs font-medium text-slate-700 mb-1">
                Training %
              </label>
              <input
                id="ratio-train"
                type="number"
                min={40}
                max={90}
                value={trainRatio}
                disabled={training}
                onChange={(e) => setTrainRatio(clampInt(e.target.value, 70))}
                className="w-full px-2.5 py-1.5 font-mono text-sm tabular-nums text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
              />
            </div>
            <div>
              <label htmlFor="ratio-val" className="block text-xs font-medium text-slate-700 mb-1">
                Validation %
              </label>
              <input
                id="ratio-val"
                type="number"
                min={5}
                max={40}
                value={valRatio}
                disabled={training}
                onChange={(e) => setValRatio(clampInt(e.target.value, 20))}
                className="w-full px-2.5 py-1.5 font-mono text-sm tabular-nums text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
              />
            </div>
            <div>
              <label htmlFor="ratio-test" className="block text-xs font-medium text-slate-700 mb-1">
                Test %
              </label>
              <input
                id="ratio-test"
                type="number"
                min={5}
                max={40}
                value={testRatio}
                disabled={training}
                onChange={(e) => setTestRatio(clampInt(e.target.value, 10))}
                className="w-full px-2.5 py-1.5 font-mono text-sm tabular-nums text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
              />
            </div>
          </div>

          {/* Proportional SVG bar (zero inline styles) */}
          <div className="space-y-2">
            <svg
              viewBox="0 0 100 8"
              preserveAspectRatio="none"
              role="img"
              aria-label={`Dataset split ${barTrain}% training, ${barVal}% validation, ${barTest}% test`}
              className="w-full h-2 block"
            >
              <rect x="0" y="0" width={barTrain} height="8" rx="1" className="fill-[#0F2A4A]" />
              <rect x={barTrain} y="0" width={barVal} height="8" className="fill-amber-600" />
              <rect
                x={barTrain + barVal}
                y="0"
                width={barTest}
                height="8"
                rx="1"
                className="fill-slate-800"
              />
            </svg>
            <div className="flex items-center justify-between text-xs text-slate-600 font-mono tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <svg viewBox="0 0 8 8" className="w-2 h-2 shrink-0" aria-hidden="true">
                  <rect width="8" height="8" rx="1" className="fill-[#0F2A4A]" />
                </svg>
                Train {trainRatio}%
              </span>
              <span className="inline-flex items-center gap-1.5">
                <svg viewBox="0 0 8 8" className="w-2 h-2 shrink-0" aria-hidden="true">
                  <rect width="8" height="8" rx="1" className="fill-amber-600" />
                </svg>
                Val {valRatio}%
              </span>
              <span className="inline-flex items-center gap-1.5">
                <svg viewBox="0 0 8 8" className="w-2 h-2 shrink-0" aria-hidden="true">
                  <rect width="8" height="8" rx="1" className="fill-slate-800" />
                </svg>
                Test {testRatio}%
              </span>
            </div>
            {!ratioValid && (
              <p className="text-xs text-red-700 tabular-nums">
                Ratios currently total {ratioSum}%. Enter values summing to 100% (Train 40–90, Val
                5–40, Test 5–40).
              </p>
            )}
          </div>

          <div className="pt-1 space-y-3">
            <div>
              <label htmlFor="split-seed" className="block text-xs font-medium text-slate-700 mb-1">
                Random seed (reproducible stratified shuffle)
              </label>
              <input
                id="split-seed"
                type="number"
                min={1}
                max={999999}
                value={seed}
                disabled={training}
                onChange={(e) => {
                  const n = parseInt(e.target.value, 10);
                  setSeed(Number.isFinite(n) ? Math.max(1, Math.min(999999, n)) : 42);
                }}
                className="w-32 px-2.5 py-1.5 font-mono text-sm tabular-nums text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={forceRefresh}
                disabled={training}
                onChange={(e) => setForceRefresh(e.target.checked)}
                className="accent-[#0F2A4A] rounded-sm"
              />
              <span>Re-download fresh CSV from Hugging Face</span>
            </label>
          </div>

          <button
            type="button"
            disabled={!ratioValid || training || Boolean(status?.isTraining)}
            onClick={handleTrain}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md disabled:opacity-50 transition-colors duration-150 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A]"
          >
            {training ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Training classifier...</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{report ? 'Retrain model' : 'Train model'}</span>
              </>
            )}
          </button>
          {selectedDataset && selectedDataset.approxRows > 8000 && (
            <p className="text-xs text-slate-500">
              Larger datasets ({selectedDataset.approxRows.toLocaleString()} resumes) typically take
              20–45 seconds to run the full 7-model validation sweep.
            </p>
          )}
        </div>
      </section>

      {trainError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 px-4 py-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{trainError}</span>
        </div>
      )}

      {trainNotice && (
        <div
          role="status"
          className="flex items-start gap-2.5 px-4 py-3 text-xs text-green-800 bg-green-50 border border-green-200 rounded-md"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-green-700" aria-hidden="true" />
          <span>{trainNotice}</span>
        </div>
      )}

      {/* Active Evaluation Results */}
      {!report ? (
        <section className="py-12 text-center border border-stone-200 rounded-md bg-[#F6F3ED] px-6">
          <p className="text-sm font-semibold text-slate-900">No trained classifier saved yet</p>
          <p className="mt-1 text-xs text-slate-600 max-w-md mx-auto">
            Select a Hugging Face dataset above and click Train model to run the stratified 70 / 20
            / 10 pipeline and unlock automatic category predictions across your resume library.
          </p>
        </section>
      ) : (
        <section aria-labelledby="results-heading" className="space-y-6">
          <div className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 id="results-heading" className="text-base font-bold text-slate-900">
                Active model evaluation
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">
                Trained {formatShortDate(Date.parse(report.trainedAt))} ·{' '}
                {formatDuration(report.durationMs)} ·{' '}
                {report.dataSource === 'huggingface_live'
                  ? 'Downloaded live from Hugging Face'
                  : 'Loaded from cached Hugging Face CSV'}
              </span>
            </div>

            {/* Flat hairline KPI strip */}
            <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 border-t border-b border-stone-200 divide-y sm:divide-y-0 sm:divide-x divide-stone-200">
              <div className="py-4 pr-4">
                <dt className="text-xs text-slate-500">
                  Test accuracy ({report.split.actualRatio.test}%)
                </dt>
                <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                  {pct(report.testMetrics.accuracy)}
                </dd>
              </div>
              <div className="py-4 sm:px-5">
                <dt className="text-xs text-slate-500">
                  Test top-3 accuracy ({report.split.actualRatio.test}%)
                </dt>
                <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                  {pct(report.testMetrics.top3Accuracy)}
                </dd>
              </div>
              <div className="py-4 pr-4 sm:px-5">
                <dt className="text-xs text-slate-500">Test macro F1</dt>
                <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
                  {pct(report.testMetrics.macroF1)}
                </dd>
              </div>
              <div className="py-4 sm:px-5">
                <dt className="text-xs text-slate-500">
                  Validation macro F1 ({report.split.actualRatio.val}%)
                </dt>
                <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-700">
                  {pct(report.validationMetrics.macroF1)}
                </dd>
              </div>
              <div className="py-4 sm:pl-5 col-span-2 sm:col-span-1">
                <dt className="text-xs text-slate-500">
                  Splits ({report.split.classCount} classes)
                </dt>
                <dd className="mt-1 font-mono text-base sm:text-lg font-semibold tabular-nums text-slate-900">
                  {report.split.counts.train.toLocaleString()} /{' '}
                  {report.split.counts.val.toLocaleString()} /{' '}
                  {report.split.counts.test.toLocaleString()}
                </dd>
              </div>
            </dl>

            <p className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
              <span className="font-medium text-slate-900">{report.winningModel.label}</span>
              <span aria-hidden="true">·</span>
              <a
                href={report.dataset.cardUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#0F2A4A] hover:underline underline-offset-2 font-mono"
              >
                {report.dataset.id}
              </a>
              <span aria-hidden="true">·</span>
              <span>{report.vocabularySize.toLocaleString()} TF-IDF features</span>
              <span aria-hidden="true">·</span>
              <span>Temp T={report.winningModel.calibrationTemperature}</span>
              <span aria-hidden="true">·</span>
              <span>Seed {report.split.seed}</span>
              <span aria-hidden="true">·</span>
              <span>
                {report.split.overlapVerifiedZero
                  ? 'Zero split overlap verified'
                  : 'Overlap check failed'}
              </span>
            </p>
          </div>

          {/* Sub-navigation */}
          <div
            role="tablist"
            aria-label="Evaluation details"
            className="inline-flex items-center gap-1 p-1 bg-[#EFECE6] rounded-md overflow-x-auto max-w-full"
          >
            {(
              [
                ['sweep', 'Validation sweep'],
                ['classes', `Per-class (${report.perClass.length})`],
                ['samples', `Test predictions (${report.testSamples.length})`],
                ['test', 'Test classifier'],
                ['history', `Run history (${history.length})`],
              ] as [ResultTab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeTab === id}
                onClick={() => setActiveTab(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-sm whitespace-nowrap shrink-0 transition-colors duration-150 ${
                  activeTab === id
                    ? 'bg-white text-slate-900 border border-stone-200'
                    : 'text-slate-600 hover:text-slate-900 border border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Tab 1: Validation sweep & split audit */}
          {activeTab === 'sweep' && (
            <div className="space-y-8">
              <div className="overflow-x-auto border-t border-b border-stone-200">
                <table className="w-full text-left border-collapse min-w-[680px]">
                  <thead>
                    <tr className="border-b border-stone-200 bg-[#F2EFE9] text-xs text-slate-600">
                      <th className="py-2.5 pl-3 pr-4 font-semibold">Candidate model</th>
                      <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">
                        Features
                      </th>
                      <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">
                        Val accuracy
                      </th>
                      <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">
                        Val macro F1
                      </th>
                      <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">
                        Val top-3
                      </th>
                      <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">
                        Fit time
                      </th>
                      <th className="py-2.5 pl-4 pr-3 font-semibold text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/80 text-sm">
                    {report.validationSweep.map((cand) => (
                      <tr
                        key={cand.id}
                        className={cand.selected ? 'bg-[#0F2A4A]/5' : 'hover:bg-[#F5F2EC]/80'}
                      >
                        <td className="py-3 pl-3 pr-4 font-medium text-slate-900">{cand.label}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-600">
                          {cand.maxFeatures.toLocaleString()}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-900">
                          {pct(cand.valAccuracy)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums font-semibold text-slate-900">
                          {pct(cand.valMacroF1)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700">
                          {pct(cand.valTop3Accuracy)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-600">
                          {formatDuration(cand.trainTimeMs)}
                        </td>
                        <td className="py-3 pl-4 pr-3 text-right text-xs whitespace-nowrap">
                          {cand.selected ? (
                            <span className="font-semibold text-[#0F2A4A]">Selected</span>
                          ) : (
                            <span className="text-slate-400">Evaluated</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Split & hygiene audit</h3>
                  <dl className="mt-3 divide-y divide-stone-200 border-t border-b border-stone-200 text-xs">
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-slate-500">Raw CSV rows loaded</dt>
                      <dd className="font-mono tabular-nums text-slate-900">
                        {report.split.counts.rawRows.toLocaleString()}
                      </dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-slate-500">Duplicates removed pre-split</dt>
                      <dd className="font-mono tabular-nums text-slate-900">
                        {report.split.counts.duplicatesRemoved.toLocaleString()}
                      </dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-slate-500">Short or unlabeled rows skipped</dt>
                      <dd className="font-mono tabular-nums text-slate-900">
                        {report.split.counts.shortOrInvalidRemoved.toLocaleString()}
                      </dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-slate-500">Rare classes dropped (&lt; 5 rows)</dt>
                      <dd className="font-mono tabular-nums text-slate-900">
                        {report.split.counts.rareClassRemoved.toLocaleString()}
                      </dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-slate-700 font-medium">Training partition (fit)</dt>
                      <dd className="font-mono tabular-nums font-semibold text-slate-900">
                        {report.split.counts.train.toLocaleString()} ({report.split.actualRatio.train}%)
                      </dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-slate-700 font-medium">
                        Validation partition (tuning & calibration)
                      </dt>
                      <dd className="font-mono tabular-nums font-semibold text-slate-900">
                        {report.split.counts.val.toLocaleString()} ({report.split.actualRatio.val}%)
                      </dd>
                    </div>
                    <div className="py-2.5 flex justify-between gap-4">
                      <dt className="text-slate-700 font-medium">Test partition (held-out final)</dt>
                      <dd className="font-mono tabular-nums font-semibold text-slate-900">
                        {report.split.counts.test.toLocaleString()} ({report.split.actualRatio.test}%)
                      </dd>
                    </div>
                  </dl>
                </div>

                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Validation vs. held-out test metrics
                  </h3>
                  <dl className="mt-3 divide-y divide-stone-200 border-t border-b border-stone-200 text-xs">
                    {(
                      [
                        ['Accuracy', report.validationMetrics.accuracy, report.testMetrics.accuracy],
                        [
                          'Top-3 accuracy',
                          report.validationMetrics.top3Accuracy,
                          report.testMetrics.top3Accuracy,
                        ],
                        [
                          'Macro precision',
                          report.validationMetrics.macroPrecision,
                          report.testMetrics.macroPrecision,
                        ],
                        [
                          'Macro recall',
                          report.validationMetrics.macroRecall,
                          report.testMetrics.macroRecall,
                        ],
                        ['Macro F1', report.validationMetrics.macroF1, report.testMetrics.macroF1],
                        [
                          'Weighted F1',
                          report.validationMetrics.weightedF1,
                          report.testMetrics.weightedF1,
                        ],
                      ] as [string, number, number][]
                    ).map(([label, val, test]) => (
                      <div key={label} className="py-2.5 grid grid-cols-[1fr_auto_auto] gap-6">
                        <dt className="text-slate-600">{label}</dt>
                        <dd className="font-mono tabular-nums text-slate-500 text-right w-20">
                          Val {pct(val)}
                        </dd>
                        <dd className="font-mono tabular-nums font-semibold text-slate-900 text-right w-24">
                          Test {pct(test)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>
            </div>
          )}

          {/* Tab 2: Per-class breakdown & confusions */}
          {activeTab === 'classes' && (
            <div className="space-y-8">
              <div className="relative max-w-xs">
                <Search
                  className="w-4 h-4 text-[#966C08] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={classQuery}
                  onChange={(e) => setClassQuery(e.target.value)}
                  placeholder="Filter category or term..."
                  aria-label="Filter categories"
                  className="w-full pl-9 pr-8 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] focus-visible:ring-2 focus-visible:ring-[#D4AF37]/25"
                />
                {classQuery && (
                  <button
                    type="button"
                    onClick={() => setClassQuery('')}
                    aria-label="Clear filter"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-600 hover:text-slate-900"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="overflow-x-auto border-t border-b border-stone-200">
                <table className="w-full text-left border-collapse min-w-[780px]">
                  <thead>
                    <tr className="border-b border-stone-200 bg-[#F2EFE9] text-xs text-slate-600">
                      <th className="py-2.5 pl-3 pr-4 font-semibold">Category</th>
                      <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                        Train / Val / Test
                      </th>
                      <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                        Precision
                      </th>
                      <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                        Recall
                      </th>
                      <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">
                        Test F1
                      </th>
                      <th className="py-2.5 pl-4 pr-3 font-semibold">Top learned terms</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/80 text-sm">
                    {filteredClasses.map((row) => {
                      const f1Width = Math.max(0, Math.min(100, Math.round(row.f1 * 100)));
                      return (
                        <tr key={row.category} className="hover:bg-[#F5F2EC]/80">
                          <td className="py-2.5 pl-3 pr-4 font-medium text-slate-900 whitespace-nowrap">
                            {row.category}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                            {row.trainCount} / {row.valCount} / {row.testCount}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-700">
                            {pct(row.precision, 0)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-xs tabular-nums text-slate-700">
                            {pct(row.recall, 0)}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <div className="flex items-center justify-end gap-2.5">
                              <svg
                                viewBox="0 0 100 6"
                                preserveAspectRatio="none"
                                aria-hidden="true"
                                className="w-16 h-1.5 hidden sm:block shrink-0"
                              >
                                <rect
                                  x="0"
                                  y="0"
                                  width="100"
                                  height="6"
                                  rx="1"
                                  className="fill-[#E8E3DA]"
                                />
                                <rect
                                  x="0"
                                  y="0"
                                  width={f1Width}
                                  height="6"
                                  rx="1"
                                  className="fill-[#0F2A4A]"
                                />
                              </svg>
                              <span className="font-mono text-xs tabular-nums text-slate-900 w-10 text-right">
                                {pct(row.f1, 0)}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 pl-4 pr-3 text-xs text-slate-600">
                            {row.topTerms.join(', ')}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {report.topConfusions.length > 0 && (
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Most frequent test-set confusions
                  </h3>
                  <div className="mt-3 overflow-x-auto border-t border-b border-stone-200">
                    <table className="w-full text-left border-collapse max-w-2xl">
                      <thead>
                        <tr className="border-b border-stone-200 bg-[#F2EFE9] text-xs text-slate-600">
                          <th className="py-2 pl-3 pr-4 font-semibold">Actual category</th>
                          <th className="py-2 px-4 font-semibold">Predicted as</th>
                          <th className="py-2 pl-4 pr-3 font-semibold text-right">Count</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-200/80 text-xs">
                        {report.topConfusions.map((pair) => (
                          <tr key={`${pair.actual}-${pair.predicted}`}>
                            <td className="py-2 pl-3 pr-4 text-slate-900">{pair.actual}</td>
                            <td className="py-2 px-4 text-slate-600">{pair.predicted}</td>
                            <td className="py-2 pl-4 pr-3 text-right font-mono tabular-nums text-slate-900">
                              {pair.count}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Held-out test predictions */}
          {activeTab === 'samples' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  role="group"
                  aria-label="Filter test predictions"
                  className="inline-flex items-center gap-1 p-1 bg-[#EFECE6] rounded-md"
                >
                  {(
                    [
                      ['all', `All (${report.testSamples.length})`],
                      [
                        'correct',
                        `Correct (${report.testSamples.filter((s) => s.correct).length})`,
                      ],
                      [
                        'errors',
                        `Missed (${report.testSamples.filter((s) => !s.correct).length})`,
                      ],
                    ] as [SampleFilter, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSampleFilter(id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap ${
                        sampleFilter === id
                          ? 'bg-white text-slate-900 border border-stone-200'
                          : 'text-slate-600 hover:text-slate-900 border border-transparent'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="text-xs text-slate-500">
                  Random sample drawn strictly from the held-out {report.split.actualRatio.test}%
                  test partition.
                </span>
              </div>

              <div className="overflow-x-auto border-t border-b border-stone-200">
                <table className="w-full text-left border-collapse min-w-[780px]">
                  <thead>
                    <tr className="border-b border-stone-200 bg-[#F2EFE9] text-xs text-slate-600">
                      <th className="py-2.5 pl-3 pr-4 font-semibold">Resume excerpt</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Actual</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Predicted</th>
                      <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                        Confidence
                      </th>
                      <th className="py-2.5 pl-3 pr-3 font-semibold text-right whitespace-nowrap">
                        Outcome
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/80 text-xs">
                    {filteredSamples.map((sample) => (
                      <tr key={sample.id} className="hover:bg-[#F5F2EC]/80 align-top">
                        <td className="py-3 pl-3 pr-4 text-slate-700 leading-relaxed max-w-md">
                          {sample.snippet}
                        </td>
                        <td className="py-3 px-3 font-medium text-slate-900 whitespace-nowrap">
                          {sample.actual}
                        </td>
                        <td className="py-3 px-3 text-slate-700 whitespace-nowrap">
                          {sample.predicted}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {pct(sample.confidence)}
                        </td>
                        <td className="py-3 pl-3 pr-3 text-right whitespace-nowrap">
                          {sample.correct ? (
                            <span className="font-medium text-green-700">Correct</span>
                          ) : (
                            <span className="font-medium text-red-700">Missed</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tab 4: Interactive classifier playground */}
          {activeTab === 'test' && (
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-8 items-start">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="probe-resume-text" className="text-xs font-semibold text-slate-900">
                    Resume text to classify
                  </label>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-500">Load sample:</span>
                    {QUICK_TEST_SAMPLES.map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        onClick={() => {
                          setProbeText(s.text);
                          void handleClassify(s.text);
                        }}
                        className="text-[#0F2A4A] hover:underline underline-offset-2 whitespace-nowrap"
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                {resumes.length > 0 && (
                  <div className="flex items-center gap-2">
                    <label htmlFor="probe-saved-select" className="text-xs text-slate-500 shrink-0">
                      Or from library:
                    </label>
                    <select
                      id="probe-saved-select"
                      defaultValue=""
                      onChange={(e) => {
                        const found = resumes.find((r) => r.id === e.target.value);
                        if (found) {
                          const text = buildResumeClassificationText(found);
                          setProbeText(text);
                          void handleClassify(text);
                        }
                      }}
                      className="px-2.5 py-1 text-xs text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] max-w-xs"
                    >
                      <option value="">Choose a parsed resume...</option>
                      {resumes.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.fullName} {r.headline ? `— ${r.headline}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <textarea
                  id="probe-resume-text"
                  rows={8}
                  value={probeText}
                  onChange={(e) => setProbeText(e.target.value)}
                  placeholder="Paste any English resume summary, skills, or experience to run through the trained classifier..."
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md leading-relaxed focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] focus-visible:ring-2 focus-visible:ring-[#D4AF37]/25"
                />

                <div className="flex items-center justify-between gap-4">
                  <span className="text-xs text-slate-500">
                    Note: The active dataset ({report.dataset.id}) is trained on English resumes.
                  </span>
                  <button
                    type="button"
                    disabled={probing || probeText.trim().length < 10}
                    onClick={() => void handleClassify()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md disabled:opacity-50 whitespace-nowrap"
                  >
                    {probing && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                    <span>Classify</span>
                  </button>
                </div>

                {probeError && (
                  <p role="alert" className="text-xs text-red-700">
                    {probeError}
                  </p>
                )}
              </div>

              <div className="lg:border-l lg:border-stone-200 lg:pl-8 space-y-5">
                {!probeResult ? (
                  <p className="text-xs text-slate-500 pt-1">
                    Click Classify or pick a sample to inspect calibrated category probabilities and
                    matched vocabulary weights from the active model.
                  </p>
                ) : (
                  <>
                    <div>
                      <p className="text-xs text-slate-500">Predicted category</p>
                      <p className="mt-1 text-xl font-bold text-slate-900">
                        {probeResult.topCategory}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600 font-mono tabular-nums">
                        {pct(probeResult.confidence)} confidence · {probeResult.tokenCount} matched
                        vocabulary terms
                      </p>
                    </div>

                    <div className="space-y-2.5 border-t border-stone-200 pt-4">
                      <p className="text-xs font-semibold text-slate-900">Top 5 probabilities</p>
                      {probeResult.predictions.map((item, idx) => {
                        const width = Math.max(2, Math.round(item.probability * 100));
                        return (
                          <div key={item.category} className="space-y-1">
                            <div className="flex items-baseline justify-between gap-2 text-xs">
                              <span
                                className={
                                  idx === 0
                                    ? 'font-semibold text-slate-900 truncate'
                                    : 'text-slate-700 truncate'
                                }
                              >
                                {item.category}
                              </span>
                              <span className="font-mono tabular-nums text-slate-600 shrink-0">
                                {pct(item.probability)}
                              </span>
                            </div>
                            <svg
                              viewBox="0 0 100 5"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="w-full h-1.5 block"
                            >
                              <rect
                                x="0"
                                y="0"
                                width="100"
                                height="5"
                                rx="1"
                                className="fill-[#E8E3DA]"
                              />
                              <rect
                                x="0"
                                y="0"
                                width={width}
                                height="5"
                                rx="1"
                                className={idx === 0 ? 'fill-[#0F2A4A]' : 'fill-slate-400'}
                              />
                            </svg>
                          </div>
                        );
                      })}
                    </div>

                    {probeResult.matchedTerms.length > 0 && (
                      <div className="border-t border-stone-200 pt-4">
                        <p className="text-xs font-semibold text-slate-900">
                          Strongest supporting terms
                        </p>
                        <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                          {probeResult.matchedTerms.map((t) => t.term).join(' · ')}
                        </p>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* Tab 5: Run history */}
          {activeTab === 'history' && (
            <div className="overflow-x-auto border-t border-b border-stone-200">
              <table className="w-full text-left border-collapse min-w-[780px]">
                <thead>
                  <tr className="border-b border-stone-200 bg-[#F2EFE9] text-xs text-slate-600">
                    <th className="py-2.5 pl-3 pr-4 font-semibold">Date</th>
                    <th className="py-2.5 px-3 font-semibold">Dataset</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Split</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Seed</th>
                    <th className="py-2.5 px-3 font-semibold">Winning model</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Val F1</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Test acc</th>
                    <th className="py-2.5 pl-3 pr-3 font-semibold text-right">Test top-3</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200/80 text-xs">
                  {history.map((run) => (
                    <tr
                      key={run.modelId}
                      className={run.modelId === report.modelId ? 'bg-[#0F2A4A]/5' : 'hover:bg-[#F5F2EC]/80'}
                    >
                      <td className="py-2.5 pl-3 pr-4 text-slate-600 whitespace-nowrap">
                        {formatShortDate(Date.parse(run.trainedAt))}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-900 whitespace-nowrap">
                        {run.datasetId}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {run.ratioLabel}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                        {run.seed}
                      </td>
                      <td className="py-2.5 px-3 text-slate-800">{run.winningLabel}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {pct(run.valMacroF1)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {pct(run.testAccuracy)}
                      </td>
                      <td className="py-2.5 pl-3 pr-3 text-right font-mono tabular-nums text-slate-700">
                        {pct(run.testTop3Accuracy)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
