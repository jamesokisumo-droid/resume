import { useMemo, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  Eye,
  Loader2,
  Paperclip,
  Search,
  Upload,
  X,
} from 'lucide-react';
import {
  applyTranslationToResume,
  downloadBlob,
  downloadResumeHtml,
  downloadResumeJson,
  downloadResumeText,
  downloadResumesInFormat,
} from '../lib/export';
import { formatFileSize, formatShortDate } from '../lib/format';
import { getUploadedFile } from '../lib/uploadedFilesStore';
import type { AtsExportFormat, AuditAction, AuditLogEntry } from '../types/pipeline';
import { ATS_FORMAT_LABELS } from '../types/pipeline';
import type {
  DetectedLanguage,
  ResumeRecord,
  ResumeTranslation,
  ReviewStage,
  SupportedLanguage,
} from '../types/resume';
import {
  LANGUAGE_LABELS,
  LANGUAGE_SHORT,
  REVIEW_STAGES,
  REVIEW_STAGE_LABELS,
} from '../types/resume';
import type { DownloadDocFormat } from './ResumeViewerModal';

const EXPORT_LANGUAGES: readonly SupportedLanguage[] = ['en', 'fr', 'es'];

type BulkScope = 'all' | 'selected' | ReviewStage;
type BulkFormatKey =
  | 'docket-csv'
  | 'docket-json'
  | 'lever-csv'
  | 'lever-json'
  | 'greenhouse-csv'
  | 'greenhouse-json'
  | 'jsonresume-json';

interface DownloadsViewProps {
  resumes: ResumeRecord[];
  loading: boolean;
  translationsByResume: Record<string, Partial<Record<SupportedLanguage, ResumeTranslation>>>;
  availableFileIds: Set<string>;
  auditLogs: AuditLogEntry[];
  onViewResume: (id: string, initialLang?: DetectedLanguage) => void;
  onEnsureTranslation: (
    resume: ResumeRecord,
    lang: SupportedLanguage
  ) => Promise<ResumeTranslation | null>;
  onAttachOriginalFile: (resumeId: string, file: File) => Promise<void>;
  onRecordAudit: (action: AuditAction, target: string, detail: string) => void;
  onGoToUpload: () => void;
}

const BULK_FORMATS: {
  key: BulkFormatKey;
  label: string;
  format: AtsExportFormat;
  fileType: 'csv' | 'json';
}[] = [
  { key: 'docket-csv', label: `${ATS_FORMAT_LABELS.docket} (CSV)`, format: 'docket', fileType: 'csv' },
  { key: 'docket-json', label: `${ATS_FORMAT_LABELS.docket} (JSON)`, format: 'docket', fileType: 'json' },
  { key: 'lever-csv', label: `${ATS_FORMAT_LABELS.lever} (CSV)`, format: 'lever', fileType: 'csv' },
  { key: 'lever-json', label: `${ATS_FORMAT_LABELS.lever} (JSON)`, format: 'lever', fileType: 'json' },
  {
    key: 'greenhouse-csv',
    label: `${ATS_FORMAT_LABELS.greenhouse} (CSV)`,
    format: 'greenhouse',
    fileType: 'csv',
  },
  {
    key: 'greenhouse-json',
    label: `${ATS_FORMAT_LABELS.greenhouse} (JSON)`,
    format: 'greenhouse',
    fileType: 'json',
  },
  {
    key: 'jsonresume-json',
    label: `${ATS_FORMAT_LABELS.jsonresume} (JSON)`,
    format: 'jsonresume',
    fileType: 'json',
  },
];

export function DownloadsView({
  resumes,
  loading,
  translationsByResume,
  availableFileIds,
  auditLogs,
  onViewResume,
  onEnsureTranslation,
  onAttachOriginalFile,
  onRecordAudit,
  onGoToUpload,
}: DownloadsViewProps) {
  const [queryText, setQueryText] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkScope, setBulkScope] = useState<BulkScope>('all');
  const [bulkFormat, setBulkFormat] = useState<BulkFormatKey>('docket-csv');
  const [defaultLang, setDefaultLang] = useState<'original' | SupportedLanguage>('original');
  const [defaultFormat, setDefaultFormat] = useState<DownloadDocFormat>('html');
  const [rowLangs, setRowLangs] = useState<Record<string, 'original' | SupportedLanguage>>({});
  const [rowFormats, setRowFormats] = useState<Record<string, DownloadDocFormat>>({});
  const [busyRowKey, setBusyRowKey] = useState<string | null>(null);
  const [doneRowId, setDoneRowId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return resumes;
    return resumes.filter((r) => {
      const haystack = [
        r.fullName,
        r.headline,
        r.sourceFileName,
        r.email,
        LANGUAGE_LABELS[r.sourceLanguage],
        LANGUAGE_LABELS[r.contentLanguage],
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [resumes, queryText]);

  const originalAvailableCount = useMemo(
    () => resumes.filter((r) => availableFileIds.has(r.id)).length,
    [resumes, availableFileIds]
  );

  const validSelectedCount = useMemo(
    () => resumes.filter((r) => selectedIds.has(r.id)).length,
    [resumes, selectedIds]
  );

  const allVisibleSelected =
    filtered.length > 0 && filtered.every((r) => selectedIds.has(r.id));

  const recentExports = useMemo(
    () => auditLogs.filter((entry) => entry.action === 'export').slice(0, 8),
    [auditLogs]
  );

  const bulkTargets = useMemo(() => {
    if (bulkScope === 'all') return resumes;
    if (bulkScope === 'selected') return resumes.filter((r) => selectedIds.has(r.id));
    return resumes.filter((r) => r.reviewStage === bulkScope);
  }, [resumes, bulkScope, selectedIds]);

  const toggleRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const r of filtered) next.delete(r.id);
      } else {
        for (const r of filtered) next.add(r.id);
      }
      return next;
    });
  };

  const handleBulkExport = () => {
    if (bulkTargets.length === 0) return;
    setErrorMsg(null);
    const chosen = BULK_FORMATS.find((f) => f.key === bulkFormat) ?? BULK_FORMATS[0];
    downloadResumesInFormat(bulkTargets, chosen.format, chosen.fileType);
    onRecordAudit(
      'export',
      chosen.label,
      `Exported ${bulkTargets.length} ${bulkTargets.length === 1 ? 'resume' : 'resumes'}`
    );
  };

  const handleDownloadOriginal = async (resume: ResumeRecord) => {
    setErrorMsg(null);
    setBusyRowKey(`orig:${resume.id}`);
    try {
      const stored = await getUploadedFile(resume.id);
      if (!stored) {
        setErrorMsg(`The original file for ${resume.fullName} is not stored in this browser.`);
        return;
      }
      downloadBlob(stored.blob, stored.fileName);
      onRecordAudit(
        'export',
        resume.fullName,
        `Downloaded original file (${stored.fileName})`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to download the original file.');
    } finally {
      setBusyRowKey(null);
    }
  };

  const handleAttachFile = async (resume: ResumeRecord, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setBusyRowKey(`attach:${resume.id}`);
    try {
      await onAttachOriginalFile(resume.id, file);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not attach the file.');
    } finally {
      setBusyRowKey(null);
    }
  };

  const handleDownloadFormatted = async (resume: ResumeRecord) => {
    setErrorMsg(null);
    const chosenLang = rowLangs[resume.id] ?? defaultLang;
    const chosenFormat = rowFormats[resume.id] ?? defaultFormat;
    const existingTranslations = translationsByResume[resume.id] ?? {};

    let targetLang: DetectedLanguage =
      chosenLang === 'original' ? resume.contentLanguage : chosenLang;
    let resolvedMap = existingTranslations;

    setBusyRowKey(`doc:${resume.id}`);
    try {
      if (
        chosenLang !== 'original' &&
        chosenLang !== resume.contentLanguage &&
        !existingTranslations[chosenLang]
      ) {
        const created = await onEnsureTranslation(resume, chosenLang);
        if (!created) return;
        resolvedMap = { ...existingTranslations, [chosenLang]: created };
        targetLang = chosenLang;
      }

      const record = applyTranslationToResume(resume, targetLang, resolvedMap);
      const langLabel = targetLang === 'other' ? 'Original' : LANGUAGE_LABELS[targetLang];

      if (chosenFormat === 'txt') {
        downloadResumeText(record, targetLang);
        onRecordAudit('export', resume.fullName, `Downloaded ${langLabel} resume (TXT)`);
      } else if (chosenFormat === 'json') {
        downloadResumeJson(record, targetLang);
        onRecordAudit('export', resume.fullName, `Downloaded ${langLabel} resume (JSON)`);
      } else {
        downloadResumeHtml(record, targetLang);
        onRecordAudit('export', resume.fullName, `Downloaded ${langLabel} resume (HTML)`);
      }

      setDoneRowId(resume.id);
      window.setTimeout(() => {
        setDoneRowId((curr) => (curr === resume.id ? null : curr));
      }, 1600);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to translate and download this resume.'
      );
    } finally {
      setBusyRowKey(null);
    }
  };

  const effectiveRowLang = (resume: ResumeRecord): 'original' | SupportedLanguage =>
    rowLangs[resume.id] ?? defaultLang;

  const effectiveRowFormat = (resume: ResumeRecord): DownloadDocFormat =>
    rowFormats[resume.id] ?? defaultFormat;

  const getCachedLanguages = (resume: ResumeRecord): SupportedLanguage[] => {
    const map = translationsByResume[resume.id] ?? {};
    return EXPORT_LANGUAGES.filter((lang) => Boolean(map[lang]) && lang !== resume.contentLanguage);
  };

  return (
    <div className="max-w-7xl mx-auto px-6 sm:px-8 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Downloads</h1>
        <p className="mt-1 text-sm text-slate-600">
          Download original uploaded resumes, translated CVs in English, French, or Spanish, and
          bulk spreadsheet or JSON exports.
        </p>
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-b border-stone-200 divide-y lg:divide-y-0 lg:divide-x divide-stone-200">
        <div className="py-4 pr-4">
          <p className="text-xs text-slate-500">Available resumes</p>
          <p className="mt-1 font-mono text-xl font-medium tabular-nums text-slate-900">
            {resumes.length}
          </p>
        </div>
        <div className="py-4 pl-4 lg:px-6">
          <p className="text-xs text-slate-500">Originals on this device</p>
          <p className="mt-1 font-mono text-xl font-medium tabular-nums text-slate-900">
            {originalAvailableCount}
          </p>
        </div>
        <div className="py-4 pr-4 lg:px-6">
          <p className="text-xs text-slate-500">Selected for export</p>
          <p className="mt-1 font-mono text-xl font-medium tabular-nums text-slate-900">
            {validSelectedCount}
          </p>
        </div>
        <div className="py-4 pl-4 lg:pl-6">
          <p className="text-xs text-slate-500">Recent downloads</p>
          <p className="mt-1 font-mono text-xl font-medium tabular-nums text-slate-900">
            {recentExports.length}
          </p>
        </div>
      </div>

      {/* Bulk export bar */}
      <section
        aria-labelledby="bulk-export-heading"
        className="p-4 bg-white border border-stone-200 rounded-md flex flex-col lg:flex-row lg:items-center justify-between gap-4"
      >
        <div className="min-w-0">
          <h2 id="bulk-export-heading" className="text-sm font-bold text-slate-900">
            Bulk export
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Export candidate summaries together in Docket, Lever, Greenhouse, or JSON Resume format.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <select
            aria-label="Resumes to include"
            value={bulkScope}
            onChange={(e) => setBulkScope(e.target.value as BulkScope)}
            className="px-3 py-2 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
          >
            <option value="all">All resumes ({resumes.length})</option>
            <option value="selected">Selected ({validSelectedCount})</option>
            {REVIEW_STAGES.map((stage) => {
              const count = resumes.filter((r) => r.reviewStage === stage).length;
              return (
                <option key={stage} value={stage}>
                  {REVIEW_STAGE_LABELS[stage]} ({count})
                </option>
              );
            })}
          </select>
          <select
            aria-label="Bulk export format"
            value={bulkFormat}
            onChange={(e) => setBulkFormat(e.target.value as BulkFormatKey)}
            className="px-3 py-2 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
          >
            {BULK_FORMATS.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={bulkTargets.length === 0}
            onClick={handleBulkExport}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md disabled:opacity-45 whitespace-nowrap transition-colors duration-150"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export ({bulkTargets.length})
          </button>
        </div>
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{errorMsg}</span>
          </span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Dismiss error"
            className="p-0.5 text-red-700 hover:text-red-900 shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Search & defaults */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search
            className="w-4 h-4 text-[#966C08] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search candidate or file name..."
            aria-label="Search downloadable resumes"
            className="w-full pl-9 pr-8 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] focus-visible:ring-2 focus-visible:ring-[#D4AF37]/25"
          />
          {queryText && (
            <button
              type="button"
              onClick={() => setQueryText('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-600 hover:text-slate-900"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600">
          <span className="font-medium text-slate-700 whitespace-nowrap">Default for all:</span>
          <select
            aria-label="Default download language"
            value={defaultLang}
            onChange={(e) => {
              const val = e.target.value as 'original' | SupportedLanguage;
              setDefaultLang(val);
              setRowLangs({});
            }}
            className="px-2.5 py-2 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
          >
            <option value="original">Original language</option>
            {EXPORT_LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>
                {LANGUAGE_LABELS[lang]}
              </option>
            ))}
          </select>
          <select
            aria-label="Default download file format"
            value={defaultFormat}
            onChange={(e) => {
              const val = e.target.value as DownloadDocFormat;
              setDefaultFormat(val);
              setRowFormats({});
            }}
            className="px-2.5 py-2 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
          >
            <option value="html">HTML (printable)</option>
            <option value="txt">Plain text (.txt)</option>
            <option value="json">JSON (.json)</option>
          </select>
        </div>
      </div>

      {/* Individual resumes table */}
      <div className="overflow-x-auto border-t border-b border-stone-200">
        <table className="w-full text-left border-collapse min-w-[860px]">
          <thead>
            <tr className="border-b border-stone-200 bg-[#F2EFE9] text-xs text-slate-600">
              <th className="py-2.5 pl-3 pr-2 w-9">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  disabled={filtered.length === 0}
                  onChange={toggleAllVisible}
                  aria-label="Select all visible resumes"
                  className="accent-[#0F2A4A] rounded-sm"
                />
              </th>
              <th className="py-2.5 px-3 font-semibold">Candidate &amp; file</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Languages</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Original file</th>
              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Download CV</th>
              <th className="py-2.5 pl-3 pr-3 font-semibold text-right whitespace-nowrap">Preview</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/80 text-sm">
            {loading ? (
              Array.from({ length: 5 }).map((_, idx) => (
                <tr key={idx} className="h-14">
                  <td className="py-3 pl-3 pr-2">
                    <div className="h-4 w-4 bg-[#EFECE6] rounded animate-pulse" />
                  </td>
                  <td className="py-3 px-3">
                    <div className="h-4 w-36 bg-[#EFECE6] rounded animate-pulse" />
                    <div className="mt-1.5 h-3 w-48 bg-[#F2EFE9] rounded animate-pulse" />
                  </td>
                  <td className="py-3 px-3">
                    <div className="h-3.5 w-20 bg-[#EFECE6] rounded animate-pulse" />
                  </td>
                  <td className="py-3 px-3">
                    <div className="h-7 w-28 bg-[#EFECE6] rounded animate-pulse" />
                  </td>
                  <td className="py-3 px-3">
                    <div className="h-7 w-52 bg-[#EFECE6] rounded animate-pulse" />
                  </td>
                  <td className="py-3 pl-3 pr-3">
                    <div className="h-7 w-16 ml-auto bg-[#EFECE6] rounded animate-pulse" />
                  </td>
                </tr>
              ))
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-16 px-4 text-center">
                  <p className="text-sm font-semibold text-slate-900">
                    {queryText.trim()
                      ? 'No resumes match your search'
                      : 'No resumes available to download yet'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
                    {queryText.trim()
                      ? 'Try a different candidate name or file name.'
                      : 'Upload a resume first to preview, translate, and download it here.'}
                  </p>
                  <div className="mt-5">
                    {queryText.trim() ? (
                      <button
                        type="button"
                        onClick={() => setQueryText('')}
                        className="px-4 py-2 text-xs font-semibold text-slate-900 bg-white border border-stone-200 hover:bg-slate-50 rounded-md"
                      >
                        Clear search
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onGoToUpload}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] rounded-md"
                      >
                        <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                        Upload resume
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              filtered.map((r) => {
                const hasOriginal = availableFileIds.has(r.id);
                const rowLang = effectiveRowLang(r);
                const rowFormat = effectiveRowFormat(r);
                const cached = getCachedLanguages(r);
                const isBusyOrig = busyRowKey === `orig:${r.id}`;
                const isBusyAttach = busyRowKey === `attach:${r.id}`;
                const isBusyDoc = busyRowKey === `doc:${r.id}`;
                const isDoneDoc = doneRowId === r.id;
                const needsTranslate =
                  rowLang !== 'original' &&
                  rowLang !== r.contentLanguage &&
                  !cached.includes(rowLang);

                return (
                  <tr key={r.id} className="hover:bg-[#F5F2EC]/70 transition-colors duration-100">
                    <td className="py-3 pl-3 pr-2 align-middle">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(r.id)}
                        onChange={() => toggleRow(r.id)}
                        aria-label={`Select ${r.fullName}`}
                        className="accent-[#0F2A4A] rounded-sm"
                      />
                    </td>
                    <td className="py-3 px-3 align-middle">
                      <div className="font-semibold text-slate-900 truncate max-w-[240px]">
                        {r.fullName}
                        {r.isLocalDraft && (
                          <span className="ml-2 text-xs font-normal text-slate-500">Draft</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 truncate max-w-[280px]">
                        <span>{r.sourceFileName}</span>
                        {r.sourceFileSize > 0 && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span className="font-mono tabular-nums">
                              {formatFileSize(r.sourceFileSize)}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono tabular-nums">
                          {formatShortDate(r.createdAtMs)}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-3 align-middle text-xs text-slate-600 whitespace-nowrap">
                      <span className="font-mono text-slate-800">
                        {r.contentLanguage === 'other'
                          ? 'Original'
                          : LANGUAGE_SHORT[r.contentLanguage]}
                      </span>
                      {cached.length > 0 && (
                        <span className="text-slate-500">
                          <span aria-hidden="true"> · </span>
                          {cached.map((l) => LANGUAGE_SHORT[l]).join(', ')} ready
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 align-middle whitespace-nowrap">
                      {hasOriginal ? (
                        <button
                          type="button"
                          disabled={busyRowKey !== null}
                          onClick={() => void handleDownloadOriginal(r)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-stone-300 hover:bg-stone-50 rounded-md disabled:opacity-50 whitespace-nowrap"
                        >
                          {isBusyOrig ? (
                            <Loader2
                              className="w-3.5 h-3.5 text-[#B8860B] animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <Download className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                          )}
                          Original
                        </button>
                      ) : (
                        <label className="relative overflow-hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-[#F6F3ED] border border-stone-200 hover:text-slate-900 hover:border-stone-300 rounded-md cursor-pointer whitespace-nowrap">
                          {isBusyAttach ? (
                            <Loader2
                              className="w-3.5 h-3.5 text-[#B8860B] animate-spin"
                              aria-hidden="true"
                            />
                          ) : (
                            <Paperclip className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                          )}
                          <span>Attach file</span>
                          <input
                            type="file"
                            onChange={(e) => void handleAttachFile(r, e)}
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                            aria-label={`Attach original file for ${r.fullName}`}
                          />
                        </label>
                      )}
                    </td>
                    <td className="py-3 px-3 align-middle whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <select
                          aria-label={`Language for ${r.fullName}`}
                          value={rowLang}
                          onChange={(e) =>
                            setRowLangs((prev) => ({
                              ...prev,
                              [r.id]: e.target.value as 'original' | SupportedLanguage,
                            }))
                          }
                          className="px-2 py-1.5 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                        >
                          <option value="original">Original</option>
                          {EXPORT_LANGUAGES.map((lang) => (
                            <option key={lang} value={lang}>
                              {LANGUAGE_LABELS[lang]}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label={`Format for ${r.fullName}`}
                          value={rowFormat}
                          onChange={(e) =>
                            setRowFormats((prev) => ({
                              ...prev,
                              [r.id]: e.target.value as DownloadDocFormat,
                            }))
                          }
                          className="px-2 py-1.5 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                        >
                          <option value="html">HTML</option>
                          <option value="txt">TXT</option>
                          <option value="json">JSON</option>
                        </select>
                        <button
                          type="button"
                          disabled={busyRowKey !== null}
                          onClick={() => void handleDownloadFormatted(r)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md disabled:opacity-50 whitespace-nowrap"
                        >
                          {isBusyDoc ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                              {needsTranslate ? 'Translating...' : 'Preparing...'}
                            </>
                          ) : isDoneDoc ? (
                            <>
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              Saved
                            </>
                          ) : (
                            <>
                              <Download className="w-3.5 h-3.5" aria-hidden="true" />
                              Download
                            </>
                          )}
                        </button>
                      </div>
                    </td>
                    <td className="py-3 pl-3 pr-3 align-middle text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          onViewResume(
                            r.id,
                            rowLang === 'original' ||
                              (rowLang !== r.contentLanguage && !cached.includes(rowLang))
                              ? r.contentLanguage
                              : rowLang
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F2A4A] bg-white border border-stone-200 hover:bg-[#F5F2EC] rounded-md whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                        View
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {recentExports.length > 0 && (
        <section aria-labelledby="recent-downloads-heading" className="pt-2 space-y-3">
          <h2 id="recent-downloads-heading" className="text-sm font-bold text-slate-900">
            Recent download activity
          </h2>
          <div className="border-t border-b border-stone-200 divide-y divide-stone-200/80 text-xs">
            {recentExports.map((entry) => (
              <div
                key={entry.id}
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-4"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900">{entry.target}</span>
                  <span className="text-slate-400 mx-1.5" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-600">{entry.detail}</span>
                </div>
                <span className="font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                  {formatShortDate(entry.createdAtMs)}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
