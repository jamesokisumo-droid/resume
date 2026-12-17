import { useId, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  Loader2,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import { formatFileSize, formatShortDate, formatYears } from '../lib/format';
import { SAMPLE_RESUMES } from '../lib/sampleResume';
import { RESUME_LIMITS } from '../lib/validation';
import type {
  DocumentReadinessReport,
  IngestionChannel,
  ParseMode,
  PipelineSettings,
} from '../types/pipeline';
import {
  INGESTION_CHANNEL_LABELS,
  PARSE_MODE_LABELS,
} from '../types/pipeline';
import type {
  ParseOptions,
  ResumeRecord,
  SourceLanguageHint,
  SupportedLanguage,
  TargetLanguageOption,
  UploadQueueItem,
} from '../types/resume';
import {
  LANGUAGE_LABELS,
  LANGUAGE_SHORT,
  REVIEW_STAGE_LABELS,
} from '../types/resume';
import { ReadinessSummary } from './ReadinessSummary';

const SHORT_MODE_LABELS: Record<ParseMode, string> = {
  hybrid: 'Hybrid',
  ai: 'AI',
  rules: 'Rules',
};

interface UploadViewProps {
  queue: UploadQueueItem[];
  recentResumes: ResumeRecord[];
  onUploadFiles: (files: File[], options: ParseOptions) => void;
  onParseText: (text: string, label: string, options: ParseOptions) => void;
  onClearCompletedQueue: () => void;
  onOpenResume: (id: string) => void;
  onViewResume: (id: string) => void;
  onViewQueueFile?: (queueId: string) => void;
  availableQueueFileIds?: Set<string>;
  onViewAllResumes: () => void;
  isSignedIn: boolean;
  onSignIn: () => void;
  settings: PipelineSettings;
  onUpdateSettings: (patch: Partial<PipelineSettings>) => void;
  onResolveDuplicate: (queueId: string, resolution: 'skip' | 'update' | 'save_new') => void;
  onCheckText: (text: string, label: string) => Promise<DocumentReadinessReport>;
  onOpenStandards: () => void;
}

export function UploadView({
  queue,
  recentResumes,
  onUploadFiles,
  onParseText,
  onClearCompletedQueue,
  onOpenResume,
  onViewResume,
  onViewQueueFile,
  availableQueueFileIds,
  onViewAllResumes,
  isSignedIn,
  onSignIn,
  settings,
  onUpdateSettings,
  onResolveDuplicate,
  onCheckText,
  onOpenStandards,
}: UploadViewProps) {
  const [mode, setMode] = useState<'file' | 'text'>('file');
  const [dragging, setDragging] = useState(false);
  const [sourceLanguage, setSourceLanguage] = useState<SourceLanguageHint>('auto');
  const [targetLanguage, setTargetLanguage] = useState<TargetLanguageOption>('original');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [channelOverride, setChannelOverride] = useState<IngestionChannel | null>(null);
  const [locationOverride, setLocationOverride] = useState('');
  const [complianceReminder, setComplianceReminder] = useState(false);
  const [pastedText, setPastedText] = useState('');
  const [textLabel, setTextLabel] = useState('');
  const [textError, setTextError] = useState('');
  const [checkingText, setCheckingText] = useState(false);
  const [textReadiness, setTextReadiness] = useState<DocumentReadinessReport | null>(null);
  const [expandedQueueIds, setExpandedQueueIds] = useState<Record<string, boolean>>({});
  const pdfInputId = useId();
  const allFilesInputId = useId();
  const complianceRef = useRef<HTMLInputElement>(null);

  const activeChannel = channelOverride ?? settings.defaultChannel;

  const currentOptions = (): ParseOptions => ({
    sourceLanguage,
    targetLanguage,
    parseMode: settings.parseMode,
    allowOcr: settings.allowOcr,
    normalizeOutput: settings.normalizeOutput,
    channel: activeChannel,
    locationOverride: locationOverride.trim() || undefined,
  });

  const requireCompliance = (): boolean => {
    if (settings.complianceAccepted) return true;
    setComplianceReminder(true);
    complianceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    complianceRef.current?.focus({ preventScroll: true });
    return false;
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!dragging) setDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;
    if (!requireCompliance()) return;
    onUploadFiles(files, currentOptions());
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    if (!requireCompliance()) return;
    onUploadFiles(files, currentOptions());
  };

  const handleSubmitText = (e: FormEvent) => {
    e.preventDefault();
    if (!requireCompliance()) return;
    const trimmed = pastedText.trim();
    if (trimmed.length < 30) {
      setTextError('Paste at least 30 characters of resume text to parse.');
      return;
    }
    setTextError('');
    setTextReadiness(null);
    onParseText(trimmed, textLabel.trim() || 'pasted-resume.txt', currentOptions());
    setPastedText('');
    setTextLabel('');
  };

  const handleCheckPastedText = async () => {
    const trimmed = pastedText.trim();
    if (trimmed.length < 30) {
      setTextError('Paste at least 30 characters of resume text to inspect.');
      return;
    }
    setTextError('');
    setCheckingText(true);
    try {
      const report = await onCheckText(trimmed, textLabel.trim() || 'pasted-resume.txt');
      setTextReadiness(report);
    } catch (err) {
      setTextError(err instanceof Error ? err.message : 'Unable to check resume readiness.');
    } finally {
      setCheckingText(false);
    }
  };

  const handleLoadSample = (lang: SupportedLanguage = 'en') => {
    const sample = SAMPLE_RESUMES[lang];
    setTextLabel(sample.label);
    setPastedText(sample.text);
    setTextError('');
    setTextReadiness(null);
  };

  const toggleQueueReadiness = (id: string) => {
    setExpandedQueueIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const hasFinishedQueue = queue.some((q) => q.status === 'done' || q.status === 'error');
  const isParsingAny = queue.some(
    (q) => q.status === 'queued' || q.status === 'parsing' || q.status === 'saving'
  );

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-8 py-5 sm:py-10 space-y-8 sm:space-y-10">
      <section aria-labelledby="upload-heading">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 sm:gap-4">
          <div className="max-w-2xl">
            <h1
              id="upload-heading"
              className="text-xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance"
            >
              Parse a resume
            </h1>
            <p className="mt-1 sm:mt-2 text-xs sm:text-base text-slate-600 leading-relaxed">
              Upload one or more resumes to automatically extract categorized skills, work history,
              total experience, and structured candidate details.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Input method"
            className="inline-flex items-center gap-1 p-1 bg-[#EFECE6] rounded-md self-start sm:self-auto shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'file'}
              onClick={() => setMode('file')}
              className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors duration-150 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#0F2A4A] ${
                mode === 'file'
                  ? 'bg-white text-slate-900 border border-stone-200'
                  : 'text-slate-600 hover:text-slate-900 border border-transparent'
              }`}
            >
              Upload files
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'text'}
              onClick={() => setMode('text')}
              className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors duration-150 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#0F2A4A] ${
                mode === 'text'
                  ? 'bg-white text-slate-900 border border-stone-200'
                  : 'text-slate-600 hover:text-slate-900 border border-transparent'
              }`}
            >
              Paste text
            </button>
          </div>
        </div>

        <div className="mt-3 sm:mt-5 border border-stone-200 rounded-md bg-white text-xs divide-y divide-stone-200">
          <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-4 py-2.5 sm:py-3 px-3 sm:px-4">
            <div className="flex flex-wrap items-center gap-2.5 sm:gap-4">
              <label className="inline-flex items-center gap-2 text-slate-600">
                <span className="font-medium text-slate-700 whitespace-nowrap">CV language</span>
                <select
                  value={sourceLanguage}
                  onChange={(e) => setSourceLanguage(e.target.value as SourceLanguageHint)}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                >
                  <option value="auto">Auto-detect</option>
                  <option value="en">English</option>
                  <option value="es">Spanish</option>
                  <option value="fr">French</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-2 text-slate-600">
                <span className="font-medium text-slate-700 whitespace-nowrap">Translate to</span>
                <select
                  value={targetLanguage}
                  onChange={(e) => setTargetLanguage(e.target.value as TargetLanguageOption)}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                >
                  <option value="original">Keep original</option>
                  <option value="en">English</option>
                  <option value="es">Spanish</option>
                  <option value="fr">French</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-2 text-slate-600">
                <span className="font-medium text-slate-700 whitespace-nowrap">Mode</span>
                <select
                  value={settings.parseMode}
                  onChange={(e) => onUpdateSettings({ parseMode: e.target.value as ParseMode })}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                >
                  {(['hybrid', 'ai', 'rules'] as const).map((m) => (
                    <option key={m} value={m}>
                      {PARSE_MODE_LABELS[m]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced((v) => !v)}
                className="inline-flex items-center gap-1.5 font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#0F2A4A] rounded-sm"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                Channel &amp; overrides
                {showAdvanced ? (
                  <ChevronUp className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={onOpenStandards}
                className="font-medium text-[#0F2A4A] hover:text-[#163B66] underline underline-offset-4 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#0F2A4A] rounded-sm"
              >
                Standards
              </button>
            </div>
          </div>

          {showAdvanced && (
            <div className="px-4 py-3.5 bg-[#F6F3ED] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-end">
              <label className="block space-y-1 text-slate-600">
                <span className="font-medium text-slate-700 block">Ingestion channel</span>
                <select
                  value={activeChannel}
                  onChange={(e) => setChannelOverride(e.target.value as IngestionChannel)}
                  className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                >
                  {(['upload', 'email', 'extension', 'api'] as const).map((c) => (
                    <option key={c} value={c}>
                      {INGESTION_CHANNEL_LABELS[c]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-slate-600">
                <span className="font-medium text-slate-700 block">Location override (optional)</span>
                <input
                  type="text"
                  value={locationOverride}
                  onChange={(e) => setLocationOverride(e.target.value)}
                  maxLength={RESUME_LIMITS.maxLocation}
                  placeholder="e.g. Austin, TX"
                  className="w-full px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                />
              </label>

              <label className="flex items-center gap-2 text-slate-700 cursor-pointer pb-1.5">
                <input
                  type="checkbox"
                  checked={settings.allowOcr}
                  onChange={(e) => onUpdateSettings({ allowOcr: e.target.checked })}
                  className="accent-[#0F2A4A] rounded-sm shrink-0"
                />
                <span>Allow OCR for scans &amp; images</span>
              </label>

              <label className="flex items-center gap-2 text-slate-700 cursor-pointer pb-1.5">
                <input
                  type="checkbox"
                  checked={settings.normalizeOutput}
                  onChange={(e) => onUpdateSettings({ normalizeOutput: e.target.checked })}
                  className="accent-[#0F2A4A] rounded-sm shrink-0"
                />
                <span>Normalize skills &amp; dates</span>
              </label>
            </div>
          )}

          {settings.parseMode === 'rules' && (
            <p className="px-4 py-2 text-xs text-slate-600 bg-[#F6F3ED]">
              Rule-based mode runs offline without external model calls. It keeps the original
              language and requires text-based files (DOCX, ODT, RTF, HTML, TXT, MD, or pasted text).
            </p>
          )}
        </div>

        <div className="mt-3">
          {!settings.complianceAccepted ? (
            <div
              className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 py-2.5 px-4 border rounded-md text-xs transition-colors duration-150 ${
                complianceReminder
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : 'bg-[#F6F3ED] border-stone-200 text-slate-700'
              }`}
            >
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  ref={complianceRef}
                  type="checkbox"
                  checked={false}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setComplianceReminder(false);
                      onUpdateSettings({
                        complianceAccepted: true,
                        complianceAcceptedAt: new Date().toISOString(),
                      });
                    }
                  }}
                  className="mt-0.5 accent-[#0F2A4A] rounded-sm shrink-0"
                />
                <span>
                  I confirm I have authorization to process these candidate resumes under applicable
                  data-protection policies.
                  {complianceReminder && (
                    <span className="font-semibold text-red-700">
                      {' '}Confirm before uploading or parsing.
                    </span>
                  )}
                </span>
              </label>
              <button
                type="button"
                onClick={onOpenStandards}
                className="self-start sm:self-center ml-6 sm:ml-0 font-medium text-[#0F2A4A] hover:text-[#163B66] underline underline-offset-4 whitespace-nowrap shrink-0"
              >
                Governance
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3 px-1 text-xs text-slate-500">
              <span>
                Data-processing authorization confirmed
                {!settings.allowOcr ? ' · OCR disabled (text-only files)' : ''}
                {targetLanguage !== 'original'
                  ? ` · Translating to ${LANGUAGE_LABELS[targetLanguage]}`
                  : ''}
                .
              </span>
              <button
                type="button"
                onClick={onOpenStandards}
                className="text-slate-600 hover:text-slate-900 underline underline-offset-4 whitespace-nowrap shrink-0"
              >
                Manage in Standards
              </button>
            </div>
          )}
        </div>

        <div className="mt-3 sm:mt-4">
          {mode === 'file' ? (
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`rounded-lg border border-dashed px-4 sm:px-6 py-7 sm:py-16 text-center transition-colors duration-150 ${
                dragging
                  ? 'border-[#0F2A4A] bg-[#0F2A4A]/5'
                  : 'border-stone-300 bg-[#F7F4EE]/90 hover:border-stone-400'
              }`}
            >
              <label
                htmlFor={pdfInputId}
                onClick={(e) => {
                  if (!requireCompliance()) {
                    e.preventDefault();
                  }
                }}
                className="block cursor-pointer"
              >
                <div className="mx-auto w-10 h-10 rounded-md bg-[#FBF5DF] border border-[#E6C96E] flex items-center justify-center text-[#B8860B]">
                  <Upload className="w-5 h-5" aria-hidden="true" />
                </div>
                <p className="mt-3 sm:mt-4 text-base font-semibold text-slate-900">
                  {dragging ? 'Drop resumes to start parsing' : 'Drop or tap to upload a resume'}
                </p>
                <p className="mt-1 sm:mt-1.5 text-xs text-slate-500">
                  PDF · DOCX · ODT · RTF · HTML · TXT · MD · PNG · JPG · WEBP · Up to 10 MB
                </p>
              </label>
              <div className="mt-4 sm:mt-6 flex flex-wrap items-center justify-center gap-3">
                <label className="relative overflow-hidden inline-flex items-center justify-center px-5 py-2.5 text-sm font-semibold text-white bg-[#0F2A4A] border border-transparent hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md transition-colors duration-150 whitespace-nowrap cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#0F2A4A]">
                  <span className="pointer-events-none">Choose PDF</span>
                  <input
                    id={pdfInputId}
                    type="file"
                    accept="application/pdf,.pdf"
                    onClick={(e) => {
                      if (!requireCompliance()) {
                        e.preventDefault();
                      }
                    }}
                    onChange={handleFileChange}
                    className="absolute inset-0 z-10 w-full h-full opacity-0 cursor-pointer file:cursor-pointer"
                    aria-label="Choose a PDF resume file"
                  />
                </label>
                <label className="relative overflow-hidden inline-flex items-center justify-center px-4 py-2.5 text-sm font-medium text-slate-800 bg-white border border-stone-300 hover:bg-stone-50 active:bg-stone-100 rounded-md transition-colors duration-150 whitespace-nowrap cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#0F2A4A]">
                  <span className="pointer-events-none">All files</span>
                  <input
                    id={allFilesInputId}
                    type="file"
                    multiple
                    onClick={(e) => {
                      if (!requireCompliance()) {
                        e.preventDefault();
                      }
                    }}
                    onChange={handleFileChange}
                    className="absolute inset-0 z-10 w-full h-full opacity-0 cursor-pointer file:cursor-pointer"
                    aria-label="Choose resume files of any supported format"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setMode('text');
                    handleLoadSample();
                  }}
                  className="text-sm font-medium text-slate-700 hover:text-[#0F2A4A] underline underline-offset-4 transition-colors duration-150 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A] rounded-sm px-1"
                >
                  Try with sample resume
                </button>
              </div>
              {complianceReminder && !settings.complianceAccepted && (
                <p className="mt-3 text-xs font-medium text-red-700" role="alert">
                  Confirm the authorization checkbox above before choosing files.
                </p>
              )}
            </div>
          ) : (
            <form
              onSubmit={handleSubmitText}
              className="rounded-lg border border-stone-200 bg-white p-5 sm:p-6 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex-1 max-w-sm">
                  <label htmlFor="resume-label" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    File label (optional)
                  </label>
                  <input
                    id="resume-label"
                    type="text"
                    value={textLabel}
                    onChange={(e) => setTextLabel(e.target.value)}
                    maxLength={RESUME_LIMITS.maxFileName}
                    placeholder="e.g. priya-nair.txt"
                    className="w-full px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] focus-visible:ring-2 focus-visible:ring-[#D4AF37]/25"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3 self-start sm:self-end pb-1 text-xs">
                  <span className="text-slate-500">Load sample:</span>
                  {(['en', 'es', 'fr'] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => handleLoadSample(lang)}
                      className="font-medium text-[#0F2A4A] hover:text-[#163B66] underline underline-offset-4 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#0F2A4A] rounded-sm"
                    >
                      {LANGUAGE_LABELS[lang]}
                    </button>
                  ))}
                  {pastedText && (
                    <button
                      type="button"
                      onClick={() => {
                        setPastedText('');
                        setTextLabel('');
                        setTextError('');
                        setTextReadiness(null);
                      }}
                      className="font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#0F2A4A] rounded-sm ml-1"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label htmlFor="resume-text" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Resume text
                </label>
                <textarea
                  id="resume-text"
                  rows={10}
                  value={pastedText}
                  onChange={(e) => {
                    setPastedText(e.target.value);
                    if (textError) setTextError('');
                    if (textReadiness) setTextReadiness(null);
                  }}
                  maxLength={RESUME_LIMITS.maxPastedText}
                  placeholder="Paste the full resume or CV text here..."
                  className="w-full px-3 py-2.5 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md leading-relaxed focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] focus-visible:ring-2 focus-visible:ring-[#D4AF37]/25"
                />
                <div className="mt-1.5 flex items-center justify-between gap-4">
                  <p className="text-xs text-red-700" role="alert">
                    {textError}
                  </p>
                  <span className="font-mono text-xs tabular-nums text-slate-500">
                    {pastedText.length.toLocaleString()} chars
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <p className="text-xs text-slate-500">
                  {isSignedIn
                    ? 'Parsed profiles save automatically to your library.'
                    : 'Parsed profiles stay in this session until you sign in.'}
                </p>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={checkingText || pastedText.trim().length < 30}
                    onClick={() => void handleCheckPastedText()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-stone-200 hover:bg-slate-50 rounded-md transition-colors duration-150 disabled:opacity-50 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#0F2A4A]"
                  >
                    {checkingText && (
                      <Loader2 className="w-3.5 h-3.5 text-[#B8860B] animate-spin" aria-hidden="true" />
                    )}
                    Check readiness
                  </button>
                  <button
                    type="submit"
                    disabled={isParsingAny && pastedText.trim().length < 30}
                    className="px-5 py-2 text-sm font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md transition-colors duration-150 disabled:opacity-50 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A]"
                  >
                    Parse resume
                  </button>
                </div>
              </div>

              {textReadiness && (
                <div className="pt-4 border-t border-stone-200">
                  <ReadinessSummary report={textReadiness} />
                </div>
              )}
            </form>
          )}
        </div>

        {!isSignedIn && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 py-3 px-4 bg-[#F6F3ED] border border-stone-200 rounded-md text-xs text-slate-600">
            <span>
              You can test parsing right away. Sign in to save parsed resumes to your permanent
              library.
            </span>
            <button
              type="button"
              onClick={onSignIn}
              className="font-semibold text-[#0F2A4A] hover:text-[#163B66] underline underline-offset-4 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#0F2A4A] rounded-sm"
            >
              Sign in
            </button>
          </div>
        )}
      </section>

      {queue.length > 0 && (
        <section aria-labelledby="queue-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <h2 id="queue-heading" className="text-base font-bold text-slate-900">
              Processing queue
            </h2>
            {hasFinishedQueue && (
              <button
                type="button"
                onClick={onClearCompletedQueue}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#0F2A4A] rounded-sm"
              >
                Clear finished
              </button>
            )}
          </div>
          <div className="border-t border-b border-stone-200 divide-y divide-stone-200">
            {queue.map((item) => {
              const isExpanded = Boolean(expandedQueueIds[item.id]);
              return (
                <div key={item.id} className="py-3.5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-sm">
                        {(item.status === 'parsing' ||
                          item.status === 'saving' ||
                          item.status === 'queued') && (
                          <Loader2
                            className="w-4 h-4 text-[#B8860B] animate-spin shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        {item.status === 'done' && (
                          <Check className="w-4 h-4 text-green-700 shrink-0" aria-hidden="true" />
                        )}
                        {item.status === 'duplicate' && (
                          <AlertTriangle
                            className="w-4 h-4 text-amber-700 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        {item.status === 'error' && (
                          <AlertCircle
                            className="w-4 h-4 text-red-700 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span className="font-medium text-slate-900 truncate">
                          {item.candidateName || item.fileName}
                        </span>
                        <span className="text-xs text-slate-400 shrink-0" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-xs tabular-nums text-slate-500 shrink-0">
                          {formatFileSize(item.fileSize)}
                        </span>
                      </div>
                      <p className="mt-1 pl-6 text-xs text-slate-600">
                        {item.status === 'queued' && 'Queued for parsing'}
                        {item.status === 'parsing' &&
                          (item.targetLanguage && item.targetLanguage !== 'original'
                            ? `Parsing and translating ${item.fileName} to ${LANGUAGE_LABELS[item.targetLanguage]}...`
                            : `Extracting skills and experience from ${item.fileName}...`)}
                        {item.status === 'saving' && 'Saving structured profile...'}
                        {item.status === 'duplicate' && (
                          <span className="text-amber-800">
                            Matches existing profile for{' '}
                            <span className="font-semibold">
                              {item.duplicateOfName || 'candidate'}
                            </span>
                            {item.duplicateReason ? ` (${item.duplicateReason})` : ''}. Choose how
                            to proceed.
                          </span>
                        )}
                        {item.status === 'done' && (
                          <span>
                            {item.fileName}
                            <span aria-hidden="true"> · </span>
                            <span className="tabular-nums">{item.skillCount ?? 0} skills</span>
                            <span aria-hidden="true"> · </span>
                            <span className="tabular-nums">
                              {formatYears(item.yearsExperience ?? 0)}
                            </span>
                            {item.parseModeUsed && (
                              <>
                                <span aria-hidden="true"> · </span>
                                <span>{SHORT_MODE_LABELS[item.parseModeUsed]}</span>
                              </>
                            )}
                            {item.ocrUsed && ' · OCR'}
                            {item.sourceLanguage &&
                              item.contentLanguage &&
                              item.sourceLanguage !== item.contentLanguage && (
                                <>
                                  <span aria-hidden="true"> · </span>
                                  <span>
                                    {LANGUAGE_LABELS[item.sourceLanguage]} to{' '}
                                    {LANGUAGE_LABELS[item.contentLanguage]}
                                  </span>
                                </>
                              )}
                            {item.sourceLanguage &&
                              item.sourceLanguage === item.contentLanguage &&
                              item.sourceLanguage !== 'other' && (
                                <>
                                  <span aria-hidden="true"> · </span>
                                  <span>{LANGUAGE_LABELS[item.sourceLanguage]}</span>
                                </>
                              )}
                            {item.duplicateOutcome === 'skipped'
                              ? ' · Skipped duplicate'
                              : item.duplicateOutcome === 'updated'
                                ? ' · Updated existing'
                                : item.isLocalDraft
                                  ? ' · Session draft'
                                  : ' · Saved'}
                          </span>
                        )}
                        {item.status === 'error' && (
                          <span className="text-red-700">
                            {item.error || 'Failed to parse resume.'}
                          </span>
                        )}
                      </p>

                      {item.readiness && (
                        <div className="mt-1.5 pl-6">
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => toggleQueueReadiness(item.id)}
                            className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 tabular-nums focus-visible:outline-2 focus-visible:outline-[#0F2A4A] rounded-sm"
                          >
                            <span>
                              {item.readiness.passCount}/{item.readiness.checks.length} checks
                              passed
                              {item.readiness.warnCount > 0
                                ? ` · ${item.readiness.warnCount} ${item.readiness.warnCount === 1 ? 'warning' : 'warnings'}`
                                : ''}
                              {item.readiness.failCount > 0
                                ? ` · ${item.readiness.failCount} failed`
                                : ''}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                            ) : (
                              <ChevronDown
                                className="w-3.5 h-3.5 text-slate-400"
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        </div>
                      )}
                    </div>

                    {item.status !== 'done' &&
                      item.status !== 'duplicate' &&
                      onViewQueueFile &&
                      availableQueueFileIds?.has(item.id) && (
                        <button
                          type="button"
                          onClick={() => onViewQueueFile(item.id)}
                          className="self-start sm:self-center ml-6 sm:ml-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F2A4A] bg-white border border-stone-300 hover:bg-[#F5F2EC] rounded-md whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#0F2A4A]"
                        >
                          <Eye className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                          View file
                        </button>
                      )}

                    {item.status === 'duplicate' && (
                      <div className="self-start sm:self-center ml-6 sm:ml-0 flex flex-wrap items-center gap-2 shrink-0">
                        {onViewQueueFile && availableQueueFileIds?.has(item.id) && (
                          <button
                            type="button"
                            onClick={() => onViewQueueFile(item.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0F2A4A] bg-white border border-stone-300 hover:bg-[#F5F2EC] rounded-md whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                            View
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onResolveDuplicate(item.id, 'skip')}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-stone-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
                        >
                          Skip
                        </button>
                        <button
                          type="button"
                          onClick={() => onResolveDuplicate(item.id, 'update')}
                          className="px-2.5 py-1 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md whitespace-nowrap"
                        >
                          Update existing
                        </button>
                        <button
                          type="button"
                          onClick={() => onResolveDuplicate(item.id, 'save_new')}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-stone-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
                        >
                          Save as new
                        </button>
                      </div>
                    )}

                    {item.status === 'done' && item.resumeId && (
                      <div className="self-start sm:self-center ml-6 sm:ml-0 flex flex-wrap items-center gap-2.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onViewResume(item.resumeId!)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A]"
                        >
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          View &amp; translate
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenResume(item.resumeId!)}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F2A4A] hover:text-[#163B66] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#0F2A4A] rounded-sm"
                        >
                          Open profile
                          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>

                  {item.readiness && isExpanded && (
                    <div className="pl-6">
                      <div className="p-3 bg-[#F6F3ED] border border-stone-200 rounded-md">
                        <ReadinessSummary report={item.readiness} />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {recentResumes.length > 0 ? (
        <section aria-labelledby="recent-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <h2 id="recent-heading" className="text-base font-bold text-slate-900">
              Recent resumes
            </h2>
            <button
              type="button"
              onClick={onViewAllResumes}
              className="text-xs font-medium text-[#0F2A4A] hover:text-[#163B66] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#0F2A4A] rounded-sm"
            >
              View all ({recentResumes.length})
            </button>
          </div>
          <div className="overflow-x-auto border-t border-b border-stone-200">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-stone-200 text-xs font-semibold text-slate-600 bg-[#F2EFE9]">
                  <th className="py-2.5 pr-4 pl-2 font-semibold">Candidate</th>
                  <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">Experience</th>
                  <th className="py-2.5 px-4 font-semibold">Top skills</th>
                  <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Language</th>
                  <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Stage</th>
                  <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">Added</th>
                  <th className="py-2.5 pl-4 pr-2 font-semibold text-right whitespace-nowrap">Resume</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200/80 text-sm">
                {recentResumes.slice(0, 5).map((r) => {
                  const previewSkills = r.skills.slice(0, 3).map((s) => s.name);
                  const remaining = r.skills.length - previewSkills.length;
                  return (
                    <tr
                      key={r.id}
                      onClick={() => onOpenResume(r.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onOpenResume(r.id);
                        }
                      }}
                      tabIndex={0}
                      className="hover:bg-[#F5F2EC]/80 cursor-pointer transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#0F2A4A]"
                    >
                      <td className="py-3 pr-4 pl-2">
                        <div className="font-semibold text-slate-900">
                          {r.fullName}
                          {r.isLocalDraft && (
                            <span className="ml-2 text-xs font-normal text-slate-500">Draft</span>
                          )}
                        </div>
                        {r.headline && (
                          <div className="text-xs text-slate-500 truncate max-w-xs">{r.headline}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-900 whitespace-nowrap">
                        {formatYears(r.totalYearsExperience)}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {previewSkills.length > 0 ? (
                          <span>
                            {previewSkills.join(' · ')}
                            {remaining > 0 && (
                              <span className="text-slate-500 tabular-nums"> +{remaining}</span>
                            )}
                          </span>
                        ) : (
                          <span className="text-slate-400">None listed</span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                        {r.sourceLanguage !== r.contentLanguage
                          ? `${LANGUAGE_SHORT[r.sourceLanguage]} → ${LANGUAGE_SHORT[r.contentLanguage]}`
                          : r.sourceLanguage !== 'other'
                            ? LANGUAGE_SHORT[r.sourceLanguage]
                            : '—'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {REVIEW_STAGE_LABELS[r.reviewStage]}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                        {formatShortDate(r.createdAtMs)}
                      </td>
                      <td className="py-3 pl-4 pr-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onViewResume(r.id);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#0F2A4A] bg-white border border-stone-200 hover:bg-[#F5F2EC] rounded-md whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                          View
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section aria-label="Extracted fields" className="grid grid-cols-1 md:grid-cols-3 gap-8 pt-6 border-t border-stone-200">
          <div>
            <h2 className="text-sm font-bold text-slate-900">01. Skills and categories</h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Deduplicates technologies, tools, programming languages, and domain skills mentioned
              anywhere in the resume, along with stated years.
            </p>
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">02. Experience timeline</h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Structures every role with employer, title, dates, duration, and key highlights while
              calculating non-overlapping total experience.
            </p>
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">03. Translate and export</h2>
            <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
              Translate uploaded CVs between English, Spanish, and French on intake or on demand,
              edit any field inline, and export clean JSON or CSV.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
