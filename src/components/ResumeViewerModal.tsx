import { useEffect, useId, useMemo, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Columns2,
  Download,
  FileText,
  Globe,
  Loader2,
  Paperclip,
  X,
} from 'lucide-react';
import {
  applyTranslationToResume,
  downloadBlob,
  downloadResumeHtml,
  downloadResumeJson,
  downloadResumeText,
  getSectionLabels,
} from '../lib/export';
import { formatDateRange, formatFileSize } from '../lib/format';
import {
  getUploadedFile,
  inferPreviewKind,
  type StoredUploadedFile,
} from '../lib/uploadedFilesStore';
import type { AuditAction } from '../types/pipeline';
import type {
  DetectedLanguage,
  ResumeRecord,
  ResumeTranslation,
  SupportedLanguage,
} from '../types/resume';
import { LANGUAGE_LABELS } from '../types/resume';

const VIEWER_LANGUAGES: readonly SupportedLanguage[] = ['en', 'fr', 'es'];

export type DownloadDocFormat = 'html' | 'txt' | 'json';

interface ResumeViewerModalProps {
  resume: ResumeRecord | null;
  standaloneFile?: StoredUploadedFile | null;
  translations?: Partial<Record<SupportedLanguage, ResumeTranslation>>;
  storedFileVersion: number;
  initialLanguage?: DetectedLanguage;
  onClose: () => void;
  onEnsureTranslation?: (
    resume: ResumeRecord,
    lang: SupportedLanguage
  ) => Promise<ResumeTranslation | null>;
  onAttachOriginalFile?: (resumeId: string, file: File) => Promise<void>;
  onLoadTranslations?: (resume: ResumeRecord) => Promise<void>;
  onRecordAudit?: (action: AuditAction, target: string, detail: string) => void;
}

type PaneMode = 'file' | 'formatted' | 'split';

function canPreviewPdfInline(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.pdfViewerEnabled === 'boolean') {
    return navigator.pdfViewerEnabled;
  }
  return typeof window !== 'undefined' && window.innerWidth >= 1024;
}

export function ResumeViewerModal({
  resume,
  standaloneFile = null,
  translations = {},
  storedFileVersion,
  initialLanguage,
  onClose,
  onEnsureTranslation,
  onAttachOriginalFile,
  onLoadTranslations,
  onRecordAudit,
}: ResumeViewerModalProps) {
  const titleId = useId();
  const attachInputId = useId();

  const [storedFile, setStoredFile] = useState<StoredUploadedFile | null>(standaloneFile);
  const [loadingFile, setLoadingFile] = useState(Boolean(resume));
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [paneMode, setPaneMode] = useState<PaneMode>(resume ? 'formatted' : 'file');
  const [paneChosenManually, setPaneChosenManually] = useState(false);

  const defaultLang: DetectedLanguage = initialLanguage ?? resume?.contentLanguage ?? 'other';
  const [viewLang, setViewLang] = useState<DetectedLanguage>(defaultLang);
  const [translatingTo, setTranslatingTo] = useState<SupportedLanguage | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [downloadFormat, setDownloadFormat] = useState<DownloadDocFormat>('html');
  const [attaching, setAttaching] = useState(false);

  const resumeId = resume?.id ?? null;

  useEffect(() => {
    setViewLang(initialLanguage ?? resume?.contentLanguage ?? 'other');
    setErrorMsg(null);
    setTranslatingTo(null);
    setPaneChosenManually(false);
  }, [resumeId, initialLanguage, resume?.contentLanguage]);

  useEffect(() => {
    if (resume && onLoadTranslations) {
      void onLoadTranslations(resume);
    }
  }, [resume, onLoadTranslations]);

  useEffect(() => {
    let cancelled = false;
    if (!resumeId) {
      setStoredFile(standaloneFile);
      setLoadingFile(false);
      return;
    }
    setLoadingFile(true);
    void getUploadedFile(resumeId)
      .then((found) => {
        if (cancelled) return;
        setStoredFile(found);
        setLoadingFile(false);
      })
      .catch(() => {
        if (cancelled) return;
        setStoredFile(null);
        setLoadingFile(false);
      });
    return () => {
      cancelled = true;
    };
  }, [resumeId, standaloneFile, storedFileVersion]);

  const previewKind = useMemo(() => {
    if (!storedFile) return 'unsupported' as const;
    return inferPreviewKind(storedFile.mimeType, storedFile.fileName);
  }, [storedFile]);

  const inlinePdfSupported = useMemo(() => canPreviewPdfInline(), []);

  useEffect(() => {
    if (paneChosenManually || loadingFile) return;
    if (!resume) {
      setPaneMode('file');
      return;
    }
    const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 1024;
    const canPreviewInline =
      Boolean(storedFile) &&
      (previewKind === 'image' ||
        previewKind === 'text' ||
        (previewKind === 'pdf' && inlinePdfSupported));
    if (canPreviewInline) {
      const openingTranslated =
        Boolean(initialLanguage) &&
        initialLanguage !== 'other' &&
        initialLanguage !== resume.contentLanguage;
      setPaneMode(isDesktop ? 'split' : openingTranslated ? 'formatted' : 'file');
    } else {
      setPaneMode('formatted');
    }
  }, [storedFile, loadingFile, resume, paneChosenManually, previewKind, inlinePdfSupported, initialLanguage]);

  useEffect(() => {
    if (!storedFile) {
      setBlobUrl(null);
      setTextContent(null);
      return;
    }
    const url = URL.createObjectURL(storedFile.blob);
    setBlobUrl(url);

    let cancelled = false;
    if (previewKind === 'text') {
      void storedFile.blob
        .text()
        .then((txt) => {
          if (!cancelled) setTextContent(txt);
        })
        .catch(() => {
          if (!cancelled) setTextContent(null);
        });
    } else {
      setTextContent(null);
    }

    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [storedFile, previewKind]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const displayResume = useMemo(() => {
    if (!resume) return null;
    return applyTranslationToResume(resume, viewLang, translations);
  }, [resume, viewLang, translations]);

  const labels = getSectionLabels(displayResume?.contentLanguage ?? 'en');

  const handleSelectLanguage = async (lang: DetectedLanguage) => {
    if (!resume) return;
    setErrorMsg(null);
    const ensureFormattedVisible = () => {
      if (paneMode === 'file') {
        setPaneMode('formatted');
        setPaneChosenManually(true);
      }
    };

    if (lang === 'other' || lang === resume.contentLanguage || translations[lang]) {
      setViewLang(lang);
      ensureFormattedVisible();
      return;
    }

    if (!onEnsureTranslation) return;
    setTranslatingTo(lang);
    try {
      const result = await onEnsureTranslation(resume, lang);
      if (result) {
        setViewLang(lang);
        ensureFormattedVisible();
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to translate this resume right now.'
      );
    } finally {
      setTranslatingTo(null);
    }
  };

  const handleAttachFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !resume || !onAttachOriginalFile) return;
    setErrorMsg(null);
    setAttaching(true);
    try {
      await onAttachOriginalFile(resume.id, file);
      const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 1024;
      setPaneMode(isDesktop ? 'split' : 'file');
      setPaneChosenManually(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not attach the file.');
    } finally {
      setAttaching(false);
    }
  };

  const handleDownloadOriginal = () => {
    if (!storedFile) return;
    downloadBlob(storedFile.blob, storedFile.fileName);
    onRecordAudit?.(
      'export',
      resume?.fullName || storedFile.fileName,
      `Downloaded original file (${storedFile.fileName})`
    );
  };

  const handleDownloadFormatted = () => {
    if (!displayResume || !resume) return;
    const langCode = viewLang === 'other' ? resume.contentLanguage : viewLang;
    const langName = langCode === 'other' ? 'Original' : LANGUAGE_LABELS[langCode];
    if (downloadFormat === 'txt') {
      downloadResumeText(displayResume, langCode);
      onRecordAudit?.('export', resume.fullName, `Downloaded ${langName} resume (TXT)`);
    } else if (downloadFormat === 'json') {
      downloadResumeJson(displayResume, langCode);
      onRecordAudit?.('export', resume.fullName, `Downloaded ${langName} resume (JSON)`);
    } else {
      downloadResumeHtml(displayResume, langCode);
      onRecordAudit?.('export', resume.fullName, `Downloaded ${langName} resume (HTML)`);
    }
  };

  const headerTitle = resume?.fullName || storedFile?.fileName || 'Uploaded resume';
  const fileName = storedFile?.fileName || resume?.sourceFileName || 'resume';
  const fileSize = storedFile?.fileSize ?? resume?.sourceFileSize ?? 0;

  const isViewingTranslation =
    Boolean(resume) &&
    viewLang !== 'other' &&
    viewLang !== resume?.contentLanguage &&
    Boolean(translations[viewLang]);

  const renderOriginalPane = () => {
    if (loadingFile) {
      return (
        <div className="h-full min-h-[380px] flex items-center justify-center bg-[#F6F3ED] border border-stone-200 rounded-md">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <Loader2 className="w-4 h-4 text-[#B8860B] animate-spin" aria-hidden="true" />
            <span>Loading uploaded file...</span>
          </div>
        </div>
      );
    }

    if (!storedFile || !blobUrl) {
      return (
        <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center px-6 py-10 bg-[#F6F3ED] border border-stone-200 rounded-md">
          <div className="w-10 h-10 rounded-md bg-white border border-stone-200 flex items-center justify-center text-[#B8860B]">
            <FileText className="w-5 h-5" aria-hidden="true" />
          </div>
          <p className="mt-3 text-sm font-semibold text-slate-900">
            Original file not saved on this browser
          </p>
          <p className="mt-1 text-xs text-slate-600 max-w-sm leading-relaxed">
            Uploaded files stay stored locally in the browser where they were added. You can still
            view and translate the parsed resume, or re-attach{' '}
            <span className="font-medium text-slate-800">{fileName}</span> here.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            {resume && onAttachOriginalFile && (
              <label className="relative overflow-hidden inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] rounded-md cursor-pointer whitespace-nowrap">
                {attaching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>Attach original file</span>
                <input
                  id={attachInputId}
                  type="file"
                  onChange={handleAttachFile}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  aria-label="Attach original uploaded resume file"
                />
              </label>
            )}
            {resume && paneMode === 'file' && (
              <button
                type="button"
                onClick={() => {
                  setPaneMode('formatted');
                  setPaneChosenManually(true);
                }}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-stone-300 hover:bg-stone-50 rounded-md whitespace-nowrap"
              >
                View formatted CV
              </button>
            )}
          </div>
        </div>
      );
    }

    if (previewKind === 'pdf') {
      if (!inlinePdfSupported) {
        return (
          <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center px-6 py-10 bg-[#F6F3ED] border border-stone-200 rounded-md">
            <div className="w-10 h-10 rounded-md bg-white border border-stone-200 flex items-center justify-center text-[#B8860B]">
              <FileText className="w-5 h-5" aria-hidden="true" />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-900 break-all max-w-sm">
              {storedFile.fileName}
            </p>
            <p className="mt-1 text-xs text-slate-600 max-w-sm leading-relaxed">
              This browser does not display embedded PDFs inline. Download the PDF to open it in
              your device viewer, or switch to the formatted CV view to read and translate it.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={handleDownloadOriginal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] rounded-md whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Download PDF
              </button>
              {resume && paneMode === 'file' && (
                <button
                  type="button"
                  onClick={() => {
                    setPaneMode('formatted');
                    setPaneChosenManually(true);
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-stone-300 hover:bg-stone-50 rounded-md whitespace-nowrap"
                >
                  View formatted CV
                </button>
              )}
            </div>
          </div>
        );
      }

      return (
        <div className="flex flex-col h-full min-h-[460px] border border-stone-200 rounded-md overflow-hidden bg-white">
          <div className="px-3 py-1.5 bg-[#F6F3ED] border-b border-stone-200 flex items-center justify-between gap-3 text-xs text-slate-600">
            <span className="truncate font-medium text-slate-800">{storedFile.fileName}</span>
            <button
              type="button"
              onClick={handleDownloadOriginal}
              className="text-[#0F2A4A] hover:underline underline-offset-2 font-medium whitespace-nowrap shrink-0"
            >
              Download PDF
            </button>
          </div>
          <iframe
            src={blobUrl}
            title={storedFile.fileName}
            className="w-full flex-1 min-h-[440px] bg-stone-100"
          />
        </div>
      );
    }

    if (previewKind === 'image') {
      return (
        <div className="h-full min-h-[380px] overflow-auto p-4 bg-[#F6F3ED] border border-stone-200 rounded-md flex items-start justify-center">
          <img
            src={blobUrl}
            alt={storedFile.fileName}
            className="max-w-full h-auto rounded-sm border border-stone-200 bg-white"
          />
        </div>
      );
    }

    if (previewKind === 'text' && textContent !== null) {
      return (
        <div className="h-full min-h-[380px] overflow-auto p-5 bg-white border border-stone-200 rounded-md">
          <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-slate-800">
            {textContent}
          </pre>
        </div>
      );
    }

    return (
      <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center px-6 py-10 bg-[#F6F3ED] border border-stone-200 rounded-md">
        <div className="w-10 h-10 rounded-md bg-white border border-stone-200 flex items-center justify-center text-[#B8860B]">
          <FileText className="w-5 h-5" aria-hidden="true" />
        </div>
        <p className="mt-3 text-sm font-semibold text-slate-900">{storedFile.fileName}</p>
        <p className="mt-1 text-xs text-slate-600 max-w-sm leading-relaxed">
          This file format cannot be previewed directly in the browser. Download the original file
          or switch to the formatted CV view to read and translate it.
        </p>
        <button
          type="button"
          onClick={handleDownloadOriginal}
          className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] rounded-md whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          Download original
        </button>
      </div>
    );
  };

  const renderFormattedPane = () => {
    if (!displayResume || !resume) return null;
    const contactParts = [displayResume.location, resume.email, resume.phone].filter(Boolean);

    return (
      <div className="h-full overflow-auto bg-white border border-stone-200 rounded-md p-6 sm:p-8 space-y-6">
        <div className="border-b border-stone-200 pb-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-xl font-bold text-[#0F2A4A]">{resume.fullName}</h3>
            <span className="text-xs text-slate-500">
              {isViewingTranslation
                ? `${LANGUAGE_LABELS[displayResume.contentLanguage]} translation`
                : displayResume.contentLanguage !== 'other'
                  ? LANGUAGE_LABELS[displayResume.contentLanguage]
                  : 'Original'}
            </span>
          </div>
          {displayResume.headline && (
            <p className="mt-1 text-sm text-slate-700">{displayResume.headline}</p>
          )}
          {contactParts.length > 0 && (
            <p className="mt-1.5 text-xs text-slate-500 break-words">{contactParts.join(' · ')}</p>
          )}
        </div>

        {displayResume.summary && (
          <section className="space-y-1.5">
            <h4 className="text-xs font-bold tracking-wide text-[#0F2A4A] border-b border-stone-200/80 pb-1">
              {labels.summary}
            </h4>
            <p className="text-sm text-slate-700 leading-relaxed">{displayResume.summary}</p>
          </section>
        )}

        {displayResume.experience.length > 0 && (
          <section className="space-y-3">
            <h4 className="text-xs font-bold tracking-wide text-[#0F2A4A] border-b border-stone-200/80 pb-1">
              {labels.experience}
            </h4>
            <div className="space-y-4">
              {displayResume.experience.map((exp, idx) => (
                <article key={`${exp.company}-${exp.role}-${idx}`} className="space-y-1">
                  <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {exp.role || labels.roleFallback}
                      </p>
                      <p className="text-xs text-slate-600">
                        {[exp.company || labels.companyFallback, exp.location]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <span className="font-mono text-xs tabular-nums text-slate-500 shrink-0">
                      {formatDateRange(exp.startDate, exp.endDate, exp.isCurrent)}
                    </span>
                  </div>
                  {exp.highlights.length > 0 && (
                    <ul className="list-disc pl-5 space-y-1 text-xs sm:text-sm text-slate-700 leading-relaxed">
                      {exp.highlights.map((bullet, bIdx) => (
                        <li key={bIdx}>{bullet}</li>
                      ))}
                    </ul>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}

        {displayResume.education.length > 0 && (
          <section className="space-y-2">
            <h4 className="text-xs font-bold tracking-wide text-[#0F2A4A] border-b border-stone-200/80 pb-1">
              {labels.education}
            </h4>
            <div className="space-y-2">
              {displayResume.education.map((edu, idx) => (
                <div
                  key={`${edu.institution}-${idx}`}
                  className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {edu.institution || labels.institutionFallback}
                    </p>
                    <p className="text-xs text-slate-600">
                      {[edu.degree, edu.field].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  {edu.graduationDate && (
                    <span className="font-mono text-xs tabular-nums text-slate-500 shrink-0">
                      {edu.graduationDate}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {displayResume.skills.length > 0 && (
          <section className="space-y-1.5">
            <h4 className="text-xs font-bold tracking-wide text-[#0F2A4A] border-b border-stone-200/80 pb-1">
              {labels.skills}
            </h4>
            <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
              {displayResume.skills.map((s) => s.name).join(' · ')}
            </p>
          </section>
        )}

        {displayResume.certifications.length > 0 && (
          <section className="space-y-1.5">
            <h4 className="text-xs font-bold tracking-wide text-[#0F2A4A] border-b border-stone-200/80 pb-1">
              {labels.certifications}
            </h4>
            <ul className="space-y-1 text-xs sm:text-sm text-slate-700">
              {displayResume.certifications.map((cert) => (
                <li key={cert}>{cert}</li>
              ))}
            </ul>
          </section>
        )}

        {displayResume.spokenLanguages.length > 0 && (
          <section className="space-y-1.5">
            <h4 className="text-xs font-bold tracking-wide text-[#0F2A4A] border-b border-stone-200/80 pb-1">
              {labels.languages}
            </h4>
            <p className="text-xs sm:text-sm text-slate-700">
              {displayResume.spokenLanguages.join(' · ')}
            </p>
          </section>
        )}
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5"
    >
      <button
        type="button"
        aria-label="Close resume viewer"
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px]"
      />
      <div className="relative z-10 w-full max-w-6xl h-[92vh] bg-[#FAF8F5] border border-stone-300 rounded-lg flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-white border-b border-stone-200 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base sm:text-lg font-bold text-slate-900 truncate">
              {headerTitle}
            </h2>
            <p className="text-xs text-slate-500 truncate">
              {fileName}
              {fileSize > 0 && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono tabular-nums">{formatFileSize(fileSize)}</span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-2 text-slate-600 hover:text-slate-900 hover:bg-[#F3F0EA] rounded-md shrink-0 focus-visible:outline-2 focus-visible:outline-[#0F2A4A]"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="px-4 sm:px-6 py-2.5 bg-[#F3F0EA] border-b border-stone-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            {resume && (
              <div
                role="tablist"
                aria-label="Viewer layout"
                className="inline-flex items-center gap-1 p-1 bg-white border border-stone-200 rounded-md"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={paneMode === 'file'}
                  onClick={() => {
                    setPaneMode('file');
                    setPaneChosenManually(true);
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap transition-colors duration-150 ${
                    paneMode === 'file'
                      ? 'bg-[#0F2A4A] text-white'
                      : 'text-slate-700 hover:text-slate-900 hover:bg-[#F6F3ED]'
                  }`}
                >
                  Uploaded file
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={paneMode === 'formatted'}
                  onClick={() => {
                    setPaneMode('formatted');
                    setPaneChosenManually(true);
                  }}
                  className={`px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap transition-colors duration-150 ${
                    paneMode === 'formatted'
                      ? 'bg-[#0F2A4A] text-white'
                      : 'text-slate-700 hover:text-slate-900 hover:bg-[#F6F3ED]'
                  }`}
                >
                  Formatted CV
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={paneMode === 'split'}
                  onClick={() => {
                    setPaneMode('split');
                    setPaneChosenManually(true);
                  }}
                  className={`hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap transition-colors duration-150 ${
                    paneMode === 'split'
                      ? 'bg-[#0F2A4A] text-white'
                      : 'text-slate-700 hover:text-slate-900 hover:bg-[#F6F3ED]'
                  }`}
                >
                  <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Side by side
                </button>
              </div>
            )}

            {resume && (
              <div className="inline-flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 whitespace-nowrap">
                  <Globe className="w-3.5 h-3.5 text-[#966C08]" aria-hidden="true" />
                  Translate:
                </span>
                <div
                  role="group"
                  aria-label="Translate resume language"
                  className="inline-flex items-center gap-1 p-1 bg-white border border-stone-200 rounded-md"
                >
                  {resume.contentLanguage === 'other' && (
                    <button
                      type="button"
                      disabled={translatingTo !== null}
                      aria-pressed={viewLang === 'other'}
                      onClick={() => void handleSelectLanguage('other')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap transition-colors duration-150 disabled:opacity-50 ${
                        viewLang === 'other'
                          ? 'bg-[#0F2A4A] text-white'
                          : 'text-slate-700 hover:bg-[#F6F3ED]'
                      }`}
                    >
                      Original
                    </button>
                  )}
                  {VIEWER_LANGUAGES.map((lang) => {
                    const isActive = viewLang === lang && translatingTo === null;
                    const isBusy = translatingTo === lang;
                    return (
                      <button
                        key={lang}
                        type="button"
                        disabled={translatingTo !== null}
                        aria-pressed={viewLang === lang}
                        onClick={() => void handleSelectLanguage(lang)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap transition-colors duration-150 disabled:opacity-60 ${
                          isActive || isBusy
                            ? 'bg-[#0F2A4A] text-white'
                            : 'text-slate-700 hover:bg-[#F6F3ED]'
                        }`}
                      >
                        {isBusy && (
                          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        )}
                        <span>{LANGUAGE_LABELS[lang]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {storedFile && (
              <button
                type="button"
                onClick={handleDownloadOriginal}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-stone-300 hover:bg-stone-50 rounded-md whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                Original
              </button>
            )}
            {resume && (
              <div className="inline-flex items-center gap-1.5">
                <select
                  aria-label="Download format"
                  value={downloadFormat}
                  onChange={(e) => setDownloadFormat(e.target.value as DownloadDocFormat)}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                >
                  <option value="html">HTML (printable)</option>
                  <option value="txt">Plain text (.txt)</option>
                  <option value="json">JSON (.json)</option>
                </select>
                <button
                  type="button"
                  disabled={translatingTo !== null}
                  onClick={handleDownloadFormatted}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md disabled:opacity-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Download
                </button>
              </div>
            )}
          </div>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mx-4 sm:mx-6 mt-3 flex items-center justify-between gap-2 px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md shrink-0"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{errorMsg}</span>
            </span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              aria-label="Dismiss error"
              className="p-0.5 text-red-700 hover:text-red-900"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Content */}
        <div className="flex-1 min-h-0 p-4 sm:p-5 overflow-hidden">
          {!resume || paneMode === 'file' ? (
            renderOriginalPane()
          ) : paneMode === 'formatted' ? (
            <div className="h-full max-w-3xl mx-auto">{renderFormattedPane()}</div>
          ) : (
            <div className="h-full grid grid-cols-1 lg:grid-cols-2 gap-4 min-h-0">
              <div className="min-h-0 h-full">{renderOriginalPane()}</div>
              <div className="min-h-0 h-full">{renderFormattedPane()}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
