import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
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
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '')) {
    return false;
  }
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
  const formattedScrollRef = useRef<HTMLDivElement | null>(null);
  const translationReqRef = useRef(0);

  const [storedFile, setStoredFile] = useState<StoredUploadedFile | null>(standaloneFile);
  const [loadingFile, setLoadingFile] = useState(Boolean(resume));
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [paneMode, setPaneMode] = useState<PaneMode>(resume ? 'formatted' : 'file');
  const [paneChosenManually, setPaneChosenManually] = useState(false);

  const defaultLang: DetectedLanguage = initialLanguage ?? resume?.contentLanguage ?? 'other';
  const [viewLang, setViewLang] = useState<DetectedLanguage>(defaultLang);
  const [localTranslations, setLocalTranslations] = useState<
    Partial<Record<SupportedLanguage, ResumeTranslation>>
  >({});
  const [translatingTo, setTranslatingTo] = useState<SupportedLanguage | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastFailedLang, setLastFailedLang] = useState<SupportedLanguage | null>(null);
  const [downloadFormat, setDownloadFormat] = useState<DownloadDocFormat>('html');
  const [attaching, setAttaching] = useState(false);

  const resumeId = resume?.id ?? null;

  useEffect(() => {
    translationReqRef.current += 1;
    setViewLang(initialLanguage ?? resume?.contentLanguage ?? 'other');
    setLocalTranslations({});
    setErrorMsg(null);
    setLastFailedLang(null);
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
    // On desktop show original + formatted/translated CV side by side when inline preview works.
    // On mobile/tablet open directly on the readable CV so translated content is visible immediately.
    setPaneMode(isDesktop && canPreviewInline ? 'split' : 'formatted');
  }, [storedFile, loadingFile, resume, paneChosenManually, previewKind, inlinePdfSupported]);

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

  const effectiveTranslations = useMemo(
    () => ({ ...translations, ...localTranslations }),
    [translations, localTranslations]
  );

  const displayResume = useMemo(() => {
    if (!resume) return null;
    return applyTranslationToResume(resume, viewLang, effectiveTranslations);
  }, [resume, viewLang, effectiveTranslations]);

  const labels = getSectionLabels(displayResume?.contentLanguage ?? 'en');

  const scrollFormattedToTop = () => {
    requestAnimationFrame(() => {
      formattedScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    });
  };

  const handleSelectLanguage = async (lang: DetectedLanguage) => {
    if (!resume) return;
    setErrorMsg(null);
    setLastFailedLang(null);
    setPaneChosenManually(true);
    setPaneMode((prev) => (prev === 'file' ? 'formatted' : prev));

    if (lang === 'other' || lang === resume.contentLanguage || effectiveTranslations[lang]) {
      translationReqRef.current += 1;
      setTranslatingTo(null);
      setViewLang(lang);
      scrollFormattedToTop();
      return;
    }

    if (!onEnsureTranslation) {
      setErrorMsg('Translation is currently unavailable for this resume.');
      return;
    }

    const reqId = ++translationReqRef.current;
    setTranslatingTo(lang);
    scrollFormattedToTop();
    try {
      const result = await onEnsureTranslation(resume, lang);
      if (translationReqRef.current !== reqId) return;
      if (result) {
        setLocalTranslations((prev) => ({ ...prev, [lang]: result }));
        setViewLang(lang);
        setPaneMode((prev) => (prev === 'file' ? 'formatted' : prev));
        scrollFormattedToTop();
      } else {
        setLastFailedLang(lang);
        setErrorMsg(`Could not load the ${LANGUAGE_LABELS[lang]} translation. Please try again.`);
      }
    } catch (err) {
      if (translationReqRef.current !== reqId) return;
      setLastFailedLang(lang);
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to translate this resume right now.'
      );
    } finally {
      if (translationReqRef.current === reqId) {
        setTranslatingTo(null);
      }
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
    resume !== null &&
    viewLang !== 'other' &&
    viewLang !== resume.contentLanguage &&
    Boolean(effectiveTranslations[viewLang]);

  const isIntakeTranslated =
    resume !== null &&
    resume.sourceLanguage !== 'other' &&
    resume.contentLanguage !== 'other' &&
    resume.sourceLanguage !== resume.contentLanguage &&
    viewLang === resume.contentLanguage;

  const isTranslatedView = isViewingTranslation || isIntakeTranslated;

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
    const activeLangLabel =
      displayResume.contentLanguage !== 'other'
        ? LANGUAGE_LABELS[displayResume.contentLanguage]
        : 'Original';
    const hasBodyContent = Boolean(
      displayResume.headline ||
        displayResume.summary ||
        displayResume.experience.length > 0 ||
        displayResume.education.length > 0 ||
        displayResume.skills.length > 0 ||
        displayResume.certifications.length > 0 ||
        displayResume.spokenLanguages.length > 0
    );
    const sourceLabel =
      resume.sourceLanguage !== 'other' && resume.sourceLanguage !== displayResume.contentLanguage
        ? LANGUAGE_LABELS[resume.sourceLanguage]
        : null;

    return (
      <div className="flex flex-col h-full min-h-0 bg-white border border-stone-200 rounded-md overflow-hidden">
        <div className="px-4 py-2 bg-[#F6F3ED] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F2A4A]">
            <Globe className="w-3.5 h-3.5 text-[#966C08] shrink-0" aria-hidden="true" />
            {translatingTo ? (
              <span>Translating to {LANGUAGE_LABELS[translatingTo]}...</span>
            ) : isTranslatedView ? (
              <span>
                Translated CV · {activeLangLabel}
                {sourceLabel ? (
                  <span className="font-normal text-slate-600"> (from {sourceLabel})</span>
                ) : null}
              </span>
            ) : (
              <span>Formatted CV · {activeLangLabel}</span>
            )}
          </span>
          {!translatingTo && !isTranslatedView && (
            <span className="text-[11px] text-slate-500">
              Choose a language above to translate
            </span>
          )}
        </div>

        <div
          ref={formattedScrollRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-8 space-y-6"
        >
          {translatingTo && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-3 px-4 py-3 bg-[#F6F3ED] border border-stone-300 rounded-md text-xs sm:text-sm text-slate-800"
            >
              <Loader2 className="w-4 h-4 text-[#B8860B] animate-spin shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold text-[#0F2A4A]">
                  Translating resume into {LANGUAGE_LABELS[translatingTo]}...
                </p>
                <p className="text-xs text-slate-600">
                  Your translated CV will appear here in a few seconds.
                </p>
              </div>
            </div>
          )}

          <div className={translatingTo ? 'opacity-50 pointer-events-none space-y-6' : 'space-y-6'}>
            <div className="border-b border-stone-200 pb-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-lg sm:text-xl font-bold text-[#0F2A4A]">{resume.fullName}</h3>
                <span className="text-xs text-slate-500">
                  {isTranslatedView ? `${activeLangLabel} translation` : activeLangLabel}
                </span>
              </div>
              {displayResume.headline && (
                <p className="mt-1 text-sm text-slate-700">{displayResume.headline}</p>
              )}
              {contactParts.length > 0 && (
                <p className="mt-1.5 text-xs text-slate-500 break-words">
                  {contactParts.join(' · ')}
                </p>
              )}
            </div>

            {!hasBodyContent && !translatingTo && (
              <div className="py-8 px-4 text-center bg-[#FAF8F5] border border-stone-200 rounded-md space-y-2">
                <p className="text-sm font-semibold text-slate-900">
                  No readable resume sections were extracted
                </p>
                <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
                  This file did not contain structured CV text (such as summary, experience,
                  education, or skills). Try viewing the original file or re-uploading in Hybrid or
                  AI / LLM mode.
                </p>
              </div>
            )}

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
        </div>
      </div>
    );
  };

  const cvTabLabel = translatingTo || isTranslatedView ? 'Translated CV' : 'Formatted CV';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-5"
    >
      <button
        type="button"
        aria-label="Close resume viewer"
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px]"
      />
      <div className="relative z-10 w-full max-w-6xl h-[100dvh] sm:h-[92dvh] bg-[#FAF8F5] border-0 sm:border border-stone-300 rounded-none sm:rounded-lg flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-3.5 sm:px-6 py-2.5 sm:py-3.5 bg-white border-b border-stone-200 flex items-center justify-between gap-3 shrink-0">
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
        <div className="px-3.5 sm:px-6 py-2 sm:py-2.5 bg-[#F3F0EA] border-b border-stone-200 flex flex-wrap items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            {resume && (
              <div
                role="tablist"
                aria-label="Viewer layout"
                className="inline-flex items-center gap-1 p-0.5 sm:p-1 bg-white border border-stone-200 rounded-md"
              >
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
                  {cvTabLabel}
                </button>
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
                  Original file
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
            className="mx-3.5 sm:mx-6 mt-2.5 flex items-start justify-between gap-2 px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md shrink-0"
          >
            <span className="inline-flex items-start gap-2 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="break-words leading-relaxed">{errorMsg}</span>
            </span>
            <div className="inline-flex items-center gap-1.5 shrink-0">
              {lastFailedLang && (
                <button
                  type="button"
                  onClick={() => void handleSelectLanguage(lastFailedLang)}
                  className="px-2 py-0.5 text-xs font-semibold text-red-800 bg-white border border-red-200 hover:bg-red-100 rounded-sm whitespace-nowrap"
                >
                  Retry
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setLastFailedLang(null);
                }}
                aria-label="Dismiss error"
                className="p-0.5 text-red-700 hover:text-red-900"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Content */}
        <div className="flex-1 min-h-0 p-2.5 sm:p-5 overflow-hidden">
          {!resume || paneMode === 'file' ? (
            <div className="h-full min-h-0 overflow-y-auto overscroll-contain">
              {renderOriginalPane()}
            </div>
          ) : paneMode === 'formatted' ? (
            <div className="h-full min-h-0 max-w-3xl mx-auto">{renderFormattedPane()}</div>
          ) : (
            <div className="h-full grid grid-cols-1 lg:grid-cols-2 gap-4 min-h-0">
              <div className="min-h-0 h-full overflow-hidden">{renderOriginalPane()}</div>
              <div className="min-h-0 h-full overflow-hidden">{renderFormattedPane()}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
