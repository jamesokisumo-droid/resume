import { useId, useMemo, useState, type ChangeEvent, type DragEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FileSearch,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import { checkResumeFile, checkResumeText } from '../lib/api';
import {
  downloadAuditLogCsv,
  downloadResumesInFormat,
  formatResumeForAts,
} from '../lib/export';
import { formatShortDate } from '../lib/format';
import {
  API_LIMIT_SPECS,
  ATS_FIELD_MAPPINGS,
  PARSE_MODE_SPECS,
  RESUME_SCHEMA_SPECS,
} from '../lib/pipelineSchema';
import { RESUME_LIMITS, getUnsupportedFileExtensionError } from '../lib/validation';
import type {
  AtsExportFormat,
  AuditAction,
  AuditLogEntry,
  DocumentReadinessReport,
  DuplicatePolicy,
  IngestionChannel,
  ParseMode,
  PipelineSettings,
} from '../types/pipeline';
import {
  ATS_FORMAT_LABELS,
  AUDIT_ACTIONS,
  AUDIT_ACTION_LABELS,
  DUPLICATE_POLICY_LABELS,
  INGESTION_CHANNEL_LABELS,
  PARSE_MODE_LABELS,
} from '../types/pipeline';
import type { ResumeRecord } from '../types/resume';
import { ReadinessSummary } from './ReadinessSummary';

type StandardsTab = 'check' | 'pipeline' | 'ats' | 'governance';

interface StandardsViewProps {
  settings: PipelineSettings;
  onUpdateSettings: (patch: Partial<PipelineSettings>) => void;
  resumes: ResumeRecord[];
  auditLogs: AuditLogEntry[];
  auditLoading: boolean;
  user: User | null;
  emailVerified: boolean;
  onRecordAudit: (
    action: AuditAction,
    target: string,
    detail: string,
    channel?: IngestionChannel
  ) => void;
}

function formatTimestamp(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

export function StandardsView({
  settings,
  onUpdateSettings,
  resumes,
  auditLogs,
  auditLoading,
  user,
  emailVerified,
  onRecordAudit,
}: StandardsViewProps) {
  const [activeTab, setActiveTab] = useState<StandardsTab>('check');

  // Readiness inspector state
  const [dragging, setDragging] = useState(false);
  const [inspectText, setInspectText] = useState('');
  const [inspectLabel, setInspectLabel] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [report, setReport] = useState<DocumentReadinessReport | null>(null);
  const pdfInputId = useId();
  const allFilesInputId = useId();

  // ATS mapping state
  const [atsFormat, setAtsFormat] = useState<AtsExportFormat>('lever');
  const [previewResumeId, setPreviewResumeId] = useState<string>('');
  const [copied, setCopied] = useState(false);

  // Governance / audit filter state
  const [actionFilter, setActionFilter] = useState<AuditAction | 'all'>('all');
  const [logQuery, setLogQuery] = useState('');

  const runFileCheck = async (file: File) => {
    setInspectError(null);
    if (file.size === 0) {
      setInspectError('The selected file is empty.');
      return;
    }
    if (file.size > RESUME_LIMITS.maxFileSize) {
      setInspectError('This file exceeds the 10 MB limit.');
      return;
    }
    const extError = getUnsupportedFileExtensionError(file.name);
    if (extError) {
      setInspectError(extError);
      return;
    }
    setInspecting(true);
    try {
      const next = await checkResumeFile(file, settings.allowOcr);
      setReport(next);
      onRecordAudit(
        'readiness_check',
        file.name,
        `${next.passCount}/${next.checks.length} passed, ${next.warnCount} warnings, ${next.failCount} failed`
      );
    } catch (err) {
      setInspectError(err instanceof Error ? err.message : 'Could not inspect this file.');
    } finally {
      setInspecting(false);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void runFileCheck(file);
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void runFileCheck(file);
  };

  const handleTextCheck = async () => {
    const trimmed = inspectText.trim();
    if (trimmed.length < 30) {
      setInspectError('Paste at least 30 characters of resume text to inspect.');
      return;
    }
    setInspectError(null);
    setInspecting(true);
    const label = inspectLabel.trim() || 'pasted-resume.txt';
    try {
      const next = await checkResumeText(trimmed, label);
      setReport(next);
      onRecordAudit(
        'readiness_check',
        label,
        `${next.passCount}/${next.checks.length} passed, ${next.warnCount} warnings, ${next.failCount} failed`
      );
    } catch (err) {
      setInspectError(err instanceof Error ? err.message : 'Could not inspect this text.');
    } finally {
      setInspecting(false);
    }
  };

  const selectedPreviewResume = useMemo(() => {
    if (resumes.length === 0) return null;
    return resumes.find((r) => r.id === previewResumeId) ?? resumes[0];
  }, [resumes, previewResumeId]);

  const atsPreviewJson = useMemo(() => {
    if (!selectedPreviewResume) return '';
    return formatResumeForAts(selectedPreviewResume, atsFormat);
  }, [selectedPreviewResume, atsFormat]);

  const handleCopyPreview = async () => {
    if (!atsPreviewJson) return;
    try {
      await navigator.clipboard.writeText(atsPreviewJson);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  const handleAtsExport = (fileType: 'json' | 'csv') => {
    if (resumes.length === 0) return;
    downloadResumesInFormat(resumes, atsFormat, fileType);
    onRecordAudit(
      'export',
      `${ATS_FORMAT_LABELS[atsFormat]} (${fileType.toUpperCase()})`,
      `Exported ${resumes.length} ${resumes.length === 1 ? 'resume' : 'resumes'}`
    );
  };

  const filteredLogs = useMemo(() => {
    const q = logQuery.trim().toLowerCase();
    return auditLogs.filter((entry) => {
      if (actionFilter !== 'all' && entry.action !== actionFilter) return false;
      if (!q) return true;
      return (
        entry.target.toLowerCase().includes(q) ||
        entry.detail.toLowerCase().includes(q) ||
        entry.actor.toLowerCase().includes(q) ||
        AUDIT_ACTION_LABELS[entry.action].toLowerCase().includes(q)
      );
    });
  }, [auditLogs, actionFilter, logQuery]);

  const actorLabel = user?.email || user?.displayName || 'Guest session (local only)';
  const acceptedDateLabel = settings.complianceAcceptedAt
    ? formatShortDate(Date.parse(settings.complianceAcceptedAt))
    : null;

  return (
    <div className="max-w-7xl mx-auto px-6 sm:px-8 py-8 space-y-8">
      <div className="max-w-3xl">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance">
          Parsing standards &amp; governance
        </h1>
        <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
          Check resume formatting before extraction, configure parsing engines and duplicate rules,
          map fields to ATS schemas, and review the workspace audit trail.
        </p>
      </div>

      <div
        role="tablist"
        aria-label="Standards sections"
        className="inline-flex items-center gap-1 p-1 bg-[#EFECE6] rounded-md overflow-x-auto max-w-full"
      >
        {(
          [
            ['check', 'Readiness check'],
            ['pipeline', 'Pipeline & schema'],
            ['ats', 'ATS mapping'],
            ['governance', `Governance & log (${auditLogs.length})`],
          ] as [StandardsTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => setActiveTab(id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-sm whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#0F2A4A] ${
              activeTab === id
                ? 'bg-white text-slate-900 border border-stone-200'
                : 'text-slate-600 hover:text-slate-900 border border-transparent'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab 1: Readiness check */}
      {activeTab === 'check' && (
        <section aria-label="Document readiness inspector" className="space-y-8">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-slate-900">Inspect a file</h2>
              <p className="text-xs text-slate-500">
                Runs deterministic checks without storing the resume or invoking the language model.
              </p>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!dragging) setDragging(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  setDragging(false);
                }}
                onDrop={handleDrop}
                className={`rounded-lg border border-dashed px-6 py-10 text-center transition-colors duration-150 ${
                  dragging
                    ? 'border-[#0F2A4A] bg-[#0F2A4A]/5'
                    : 'border-stone-300 bg-[#F7F4EE]/90 hover:border-stone-400'
                }`}
              >
                <label
                  htmlFor={pdfInputId}
                  className={`block ${inspecting ? 'pointer-events-none opacity-70' : 'cursor-pointer'}`}
                >
                  <div className="mx-auto w-10 h-10 rounded-md bg-[#FBF5DF] border border-[#E6C96E] flex items-center justify-center text-[#B8860B]">
                    <FileSearch className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <p className="mt-3 text-sm font-semibold text-slate-900">
                    {dragging ? 'Drop file to inspect' : 'Drop or tap a resume file to check'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    PDF · DOCX · ODT · RTF · HTML · TXT · MD · PNG · JPG · WEBP · Up to 10 MB
                  </p>
                </label>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <label
                    aria-disabled={inspecting}
                    className={`relative overflow-hidden inline-flex items-center justify-center px-4 py-2 text-xs font-semibold text-white bg-[#0F2A4A] border border-transparent hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md transition-colors duration-150 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#0F2A4A] ${
                      inspecting ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                    }`}
                  >
                    <span className="pointer-events-none">
                      {inspecting ? 'Inspecting...' : 'Choose PDF'}
                    </span>
                    <input
                      id={pdfInputId}
                      type="file"
                      accept="application/pdf,.pdf"
                      disabled={inspecting}
                      onChange={handleFileChange}
                      className="absolute inset-0 z-10 w-full h-full opacity-0 cursor-pointer file:cursor-pointer"
                      aria-label="Choose a PDF resume file to inspect"
                    />
                  </label>
                  <label
                    aria-disabled={inspecting}
                    className={`relative overflow-hidden inline-flex items-center justify-center px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-stone-300 hover:bg-stone-50 active:bg-stone-100 rounded-md transition-colors duration-150 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#0F2A4A] ${
                      inspecting ? 'opacity-50 pointer-events-none' : 'cursor-pointer'
                    }`}
                  >
                    <span className="pointer-events-none">All files</span>
                    <input
                      id={allFilesInputId}
                      type="file"
                      disabled={inspecting}
                      onChange={handleFileChange}
                      className="absolute inset-0 z-10 w-full h-full opacity-0 cursor-pointer file:cursor-pointer"
                      aria-label="Choose any supported resume file to inspect"
                    />
                  </label>
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.allowOcr}
                  onChange={(e) => onUpdateSettings({ allowOcr: e.target.checked })}
                  className="accent-[#0F2A4A] rounded-sm"
                />
                <span>Allow OCR for scanned PDFs and raw images</span>
              </label>
            </div>

            <div className="space-y-3">
              <h2 className="text-sm font-bold text-slate-900">Or inspect pasted text</h2>
              <p className="text-xs text-slate-500">
                Checks section labels, date consistency, bullet density, and extraneous contact details.
              </p>
              <input
                type="text"
                value={inspectLabel}
                onChange={(e) => setInspectLabel(e.target.value)}
                maxLength={RESUME_LIMITS.maxFileName}
                placeholder="Optional label (e.g. candidate-cv.txt)"
                aria-label="Optional label for pasted resume"
                className="w-full px-3 py-2 text-xs text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
              />
              <textarea
                rows={7}
                value={inspectText}
                onChange={(e) => setInspectText(e.target.value)}
                maxLength={RESUME_LIMITS.maxPastedText}
                placeholder="Paste resume text here..."
                aria-label="Resume text to inspect"
                className="w-full px-3 py-2 text-xs text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md leading-relaxed focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
              />
              <div className="flex items-center justify-between gap-3">
                <span className="font-mono text-xs tabular-nums text-slate-500">
                  {inspectText.length.toLocaleString()} chars
                </span>
                <button
                  type="button"
                  disabled={inspecting || inspectText.trim().length < 30}
                  onClick={() => void handleTextCheck()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-900 bg-white border border-stone-200 hover:bg-slate-50 rounded-md disabled:opacity-50 transition-colors duration-150"
                >
                  {inspecting && <Loader2 className="w-3.5 h-3.5 text-[#B8860B] animate-spin" aria-hidden="true" />}
                  Run readiness check
                </button>
              </div>
            </div>
          </div>

          {inspectError && (
            <div
              role="alert"
              className="flex items-start gap-2 px-4 py-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{inspectError}</span>
            </div>
          )}

          {report && (
            <div className="pt-4 border-t border-stone-200 space-y-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-base font-bold text-slate-900 truncate pr-0.5">
                  Report: {report.fileName}
                </h2>
                <button
                  type="button"
                  onClick={() => setReport(null)}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap"
                >
                  Clear report
                </button>
              </div>
              <ReadinessSummary report={report} detailed />
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Pipeline & schema */}
      {activeTab === 'pipeline' && (
        <section aria-label="Pipeline settings and schema" className="space-y-10">
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Default pipeline settings</h2>
              <p className="mt-1 text-xs text-slate-500">
                Applied automatically on the Upload screen. You can override mode, channel, and
                location per upload.
              </p>
            </div>
            <div className="border-t border-b border-stone-200 py-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              <div>
                <label htmlFor="std-parse-mode" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Parsing mode
                </label>
                <select
                  id="std-parse-mode"
                  value={settings.parseMode}
                  onChange={(e) => onUpdateSettings({ parseMode: e.target.value as ParseMode })}
                  className="w-full px-3 py-2 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                >
                  {(['hybrid', 'ai', 'rules'] as const).map((m) => (
                    <option key={m} value={m}>
                      {PARSE_MODE_LABELS[m]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="std-dup-policy" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Duplicate handling
                </label>
                <select
                  id="std-dup-policy"
                  value={settings.duplicatePolicy}
                  onChange={(e) =>
                    onUpdateSettings({ duplicatePolicy: e.target.value as DuplicatePolicy })
                  }
                  className="w-full px-3 py-2 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                >
                  {(['ask', 'skip', 'update', 'allow'] as const).map((p) => (
                    <option key={p} value={p}>
                      {DUPLICATE_POLICY_LABELS[p]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="std-channel" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Default ingestion channel
                </label>
                <select
                  id="std-channel"
                  value={settings.defaultChannel}
                  onChange={(e) =>
                    onUpdateSettings({ defaultChannel: e.target.value as IngestionChannel })
                  }
                  className="w-full px-3 py-2 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                >
                  {(['upload', 'email', 'extension', 'api'] as const).map((c) => (
                    <option key={c} value={c}>
                      {INGESTION_CHANNEL_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer sm:col-span-2 lg:col-span-3">
                <input
                  type="checkbox"
                  checked={settings.allowOcr}
                  onChange={(e) => onUpdateSettings({ allowOcr: e.target.checked })}
                  className="mt-0.5 accent-[#0F2A4A] rounded-sm shrink-0"
                />
                <span>
                  <span className="font-semibold text-slate-900">Enable OCR pre-processing</span>
                  <span className="text-slate-500">
                    {' '}— allow scanned PDFs and raw image files (PNG, JPG, WEBP) to be parsed.
                    When disabled, image-only uploads are blocked before extraction.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer sm:col-span-2 lg:col-span-3">
                <input
                  type="checkbox"
                  checked={settings.normalizeOutput}
                  onChange={(e) => onUpdateSettings({ normalizeOutput: e.target.checked })}
                  className="mt-0.5 accent-[#0F2A4A] rounded-sm shrink-0"
                />
                <span>
                  <span className="font-semibold text-slate-900">
                    Normalize skills, dates, and degrees
                  </span>
                  <span className="text-slate-500">
                    {' '}— map skill aliases (e.g. React.js to React), standardize dates to Month YYYY,
                    and normalize common degree abbreviations.
                  </span>
                </span>
              </label>
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="text-base font-bold text-slate-900">Parsing modes</h2>
            <div className="overflow-x-auto border-t border-b border-stone-200">
              <table className="w-full text-left border-collapse min-w-[760px]">
                <thead>
                  <tr className="border-b border-stone-200 bg-[#F2EFE9] text-xs text-slate-600">
                    <th className="py-2.5 pl-3 pr-4 font-semibold">Mode</th>
                    <th className="py-2.5 px-4 font-semibold">Engine</th>
                    <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Layout tolerance</th>
                    <th className="py-2.5 px-4 font-semibold whitespace-nowrap">OCR</th>
                    <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Translation</th>
                    <th className="py-2.5 pl-4 pr-3 font-semibold">Best for</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200/80 text-xs">
                  {PARSE_MODE_SPECS.map((spec) => (
                    <tr
                      key={spec.id}
                      className={settings.parseMode === spec.id ? 'bg-[#0F2A4A]/5' : ''}
                    >
                      <td className="py-3 pl-3 pr-4 font-semibold text-slate-900 whitespace-nowrap">
                        {spec.name}
                      </td>
                      <td className="py-3 px-4 text-slate-700">{spec.engine}</td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                        {spec.layoutTolerance}
                      </td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                        {spec.ocrSupport}
                      </td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                        {spec.translationSupport}
                      </td>
                      <td className="py-3 pl-4 pr-3 text-slate-600">{spec.bestFor}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="text-base font-bold text-slate-900">
              Extraction schema ({RESUME_SCHEMA_SPECS.length} fields)
            </h2>
            <div className="overflow-x-auto border-t border-b border-stone-200">
              <table className="w-full text-left border-collapse min-w-[820px]">
                <thead>
                  <tr className="border-b border-stone-200 bg-[#F2EFE9] text-xs text-slate-600">
                    <th className="py-2.5 pl-3 pr-4 font-semibold">Field</th>
                    <th className="py-2.5 px-3 font-semibold">Type</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Required</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Level</th>
                    <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Limit</th>
                    <th className="py-2.5 px-4 font-semibold">Description</th>
                    <th className="py-2.5 pl-4 pr-3 font-semibold">Normalization</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200/80 text-xs">
                  {RESUME_SCHEMA_SPECS.map((row) => (
                    <tr key={row.field}>
                      <td className="py-2.5 pl-3 pr-4 font-mono text-slate-900 whitespace-nowrap">
                        {row.field}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                        {row.type}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        {row.required ? 'Required' : 'Optional'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                        {row.granularity}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                        {row.limit}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{row.description}</td>
                      <td className="py-2.5 pl-4 pr-3 text-slate-600">{row.normalization}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="text-base font-bold text-slate-900">Enforced server &amp; API limits</h2>
            <div className="overflow-x-auto border-t border-b border-stone-200">
              <table className="w-full text-left border-collapse min-w-[680px]">
                <thead>
                  <tr className="border-b border-stone-200 bg-[#F2EFE9] text-xs text-slate-600">
                    <th className="py-2.5 pl-3 pr-4 font-semibold">Limit</th>
                    <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Value</th>
                    <th className="py-2.5 px-4 font-semibold">Scope</th>
                    <th className="py-2.5 pl-4 pr-3 font-semibold">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200/80 text-xs">
                  {API_LIMIT_SPECS.map((lim) => (
                    <tr key={lim.name}>
                      <td className="py-2.5 pl-3 pr-4 font-medium text-slate-900 whitespace-nowrap">
                        {lim.name}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {lim.value}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{lim.scope}</td>
                      <td className="py-2.5 pl-4 pr-3 text-slate-600">{lim.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Tab 3: ATS mapping */}
      {activeTab === 'ats' && (
        <section aria-label="ATS field mapping and export" className="space-y-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div
              role="group"
              aria-label="Target ATS format"
              className="inline-flex items-center gap-1 p-1 bg-[#EFECE6] rounded-md overflow-x-auto max-w-full"
            >
              {(['docket', 'lever', 'greenhouse', 'jsonresume'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setAtsFormat(fmt)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-sm whitespace-nowrap shrink-0 transition-colors duration-150 ${
                    atsFormat === fmt
                      ? 'bg-white text-slate-900 border border-stone-200'
                      : 'text-slate-600 hover:text-slate-900 border border-transparent'
                  }`}
                >
                  {ATS_FORMAT_LABELS[fmt]}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={resumes.length === 0}
                onClick={() => handleAtsExport('json')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md disabled:opacity-50 whitespace-nowrap transition-colors duration-150"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Export JSON ({resumes.length})
              </button>
              {atsFormat !== 'jsonresume' ? (
                <button
                  type="button"
                  disabled={resumes.length === 0}
                  onClick={() => handleAtsExport('csv')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-stone-200 hover:bg-slate-50 rounded-md disabled:opacity-50 whitespace-nowrap transition-colors duration-150"
                >
                  <Download className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                  Export CSV
                </button>
              ) : (
                <span className="text-xs text-slate-500">JSON-only schema</span>
              )}
            </div>
          </div>

          <div className="overflow-x-auto border-t border-b border-stone-200">
            <table className="w-full text-left border-collapse min-w-[680px]">
              <thead>
                <tr className="border-b border-stone-200 bg-[#F2EFE9] text-xs text-slate-600">
                  <th className="py-2.5 pl-3 pr-4 font-semibold">Docket field</th>
                  <th className="py-2.5 px-4 font-semibold">
                    {ATS_FORMAT_LABELS[atsFormat]} field
                  </th>
                  <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Target type</th>
                  <th className="py-2.5 pl-4 pr-3 font-semibold">Transform</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200/80 text-xs">
                {ATS_FIELD_MAPPINGS[atsFormat].map((row) => (
                  <tr key={`${row.docketField}-${row.targetField}`}>
                    <td className="py-2.5 pl-3 pr-4 font-mono text-slate-900 whitespace-nowrap">
                      {row.docketField}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[#0F2A4A] whitespace-nowrap">
                      {row.targetField}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                      {row.targetType}
                    </td>
                    <td className="py-2.5 pl-4 pr-3 text-slate-600">{row.transform}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-slate-900">Live mapped preview</h2>
              {selectedPreviewResume && (
                <div className="flex items-center gap-2.5">
                  <select
                    aria-label="Choose resume to preview"
                    value={selectedPreviewResume.id}
                    onChange={(e) => setPreviewResumeId(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] max-w-xs"
                  >
                    {resumes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.fullName}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void handleCopyPreview()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-stone-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-green-700" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                        Copy JSON
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
            {selectedPreviewResume ? (
              <pre className="p-4 text-xs font-mono text-slate-800 bg-[#F6F3ED] border border-stone-200 rounded-md max-h-96 overflow-auto whitespace-pre leading-relaxed">
                {atsPreviewJson}
              </pre>
            ) : (
              <p className="py-8 px-4 text-center text-xs text-slate-500 border border-stone-200 rounded-md bg-[#F6F3ED]">
                Upload or parse a resume first to preview its mapped {ATS_FORMAT_LABELS[atsFormat]}{' '}
                payload.
              </p>
            )}
          </div>
        </section>
      )}

      {/* Tab 4: Governance & log */}
      {activeTab === 'governance' && (
        <section aria-label="Governance and audit log" className="space-y-8">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
            <div className="space-y-3">
              <h2 className="text-base font-bold text-slate-900">
                Data-protection authorization
              </h2>
              <div className="border border-stone-200 rounded-md bg-[#F6F3ED] p-4 space-y-3">
                <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.complianceAccepted}
                    onChange={(e) =>
                      onUpdateSettings({
                        complianceAccepted: e.target.checked,
                        complianceAcceptedAt: e.target.checked ? new Date().toISOString() : null,
                      })
                    }
                    className="mt-0.5 accent-[#0F2A4A] rounded-sm shrink-0"
                  />
                  <span className="leading-relaxed">
                    I confirm I have authorization to process candidate resumes in this workspace
                    under applicable privacy and data-protection policies, including sending text or
                    scans for parsing when AI or Hybrid mode is active.
                  </span>
                </label>
                <p className="text-xs text-slate-500 pl-6">
                  {settings.complianceAccepted
                    ? acceptedDateLabel
                      ? `Confirmed on ${acceptedDateLabel}. Required before uploading or parsing CVs.`
                      : 'Confirmed for this browser.'
                    : 'Not yet confirmed. Uploading and parsing stay blocked until checked.'}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <h2 className="text-base font-bold text-slate-900">Access &amp; isolation</h2>
              <dl className="border-t border-b border-stone-200 divide-y divide-stone-200 text-xs">
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500">Active actor</dt>
                  <dd className="font-medium text-slate-900 truncate">{actorLabel}</dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500">Email verification</dt>
                  <dd className="font-medium text-slate-900">
                    {!user ? 'Not signed in' : emailVerified ? 'Verified (writes enabled)' : 'Pending verification'}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500">Record isolation</dt>
                  <dd className="text-slate-900">Owner-only (scoped to signed-in account)</dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-slate-500">Audit log mode</dt>
                  <dd className="text-slate-900">
                    {user && emailVerified
                      ? 'Append-only cloud database + local cache'
                      : 'Local browser cache only'}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Audit log</h2>
                <p className="text-xs text-slate-500">
                  Cloud audit records are append-only and cannot be edited or deleted from the app.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  aria-label="Filter by action"
                  value={actionFilter}
                  onChange={(e) => setActionFilter(e.target.value as AuditAction | 'all')}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                >
                  <option value="all">All actions</option>
                  {AUDIT_ACTIONS.map((act) => (
                    <option key={act} value={act}>
                      {AUDIT_ACTION_LABELS[act]}
                    </option>
                  ))}
                </select>
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-[#966C08] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={logQuery}
                    onChange={(e) => setLogQuery(e.target.value)}
                    placeholder="Search log..."
                    aria-label="Search audit log"
                    className="pl-8 pr-7 py-1.5 text-xs text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] w-48"
                  />
                  {logQuery && (
                    <button
                      type="button"
                      onClick={() => setLogQuery('')}
                      aria-label="Clear log search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-600 hover:text-slate-900"
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  disabled={filteredLogs.length === 0}
                  onClick={() => downloadAuditLogCsv(filteredLogs)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-stone-200 hover:bg-slate-50 rounded-md disabled:opacity-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                  Export CSV
                </button>
              </div>
            </div>

            {auditLoading && auditLogs.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 border-t border-b border-stone-200">
                Loading audit history...
              </div>
            ) : filteredLogs.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 border-t border-b border-stone-200">
                {auditLogs.length === 0
                  ? 'No events recorded yet. Parsing, readiness checks, edits, exports, and training runs appear here.'
                  : 'No audit events match your current filter.'}
              </div>
            ) : (
              <div className="overflow-x-auto border-t border-b border-stone-200">
                <table className="w-full text-left border-collapse min-w-[780px]">
                  <thead>
                    <tr className="border-b border-stone-200 bg-[#F2EFE9] text-xs text-slate-600">
                      <th className="py-2.5 pl-3 pr-3 font-semibold whitespace-nowrap">Timestamp</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Action</th>
                      <th className="py-2.5 px-3 font-semibold">Target</th>
                      <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Channel</th>
                      <th className="py-2.5 px-3 font-semibold">Actor</th>
                      <th className="py-2.5 pl-3 pr-3 font-semibold">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200/80 text-xs">
                    {filteredLogs.map((entry) => (
                      <tr key={entry.id}>
                        <td className="py-2.5 pl-3 pr-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {formatTimestamp(entry.createdAtMs)}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                          {AUDIT_ACTION_LABELS[entry.action]}
                        </td>
                        <td className="py-2.5 px-3 text-slate-800 max-w-[200px] truncate">
                          {entry.target || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                          {INGESTION_CHANNEL_LABELS[entry.channel]}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 max-w-[180px] truncate">
                          {entry.actor}
                        </td>
                        <td className="py-2.5 pl-3 pr-3 text-slate-600">
                          {entry.detail || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
