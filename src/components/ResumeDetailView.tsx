import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Eye,
  Globe,
  Loader2,
  Pencil,
  Trash2,
} from 'lucide-react';
import { predictCategory } from '../lib/api';
import { formatResumeJson } from '../lib/export';
import {
  formatDateRange,
  formatDurationMonths,
  formatFileSize,
  formatShortDate,
  formatYears,
} from '../lib/format';
import { RESUME_LIMITS } from '../lib/validation';
import type {
  DetectedLanguage,
  ParsedResumeData,
  ResumeRecord,
  ResumeTranslation,
  ReviewStage,
  SkillCategory,
  SupportedLanguage,
} from '../types/resume';
import {
  LANGUAGE_LABELS,
  REVIEW_STAGES,
  REVIEW_STAGE_LABELS,
  SKILL_CATEGORIES,
} from '../types/resume';
import type { ModelPredictionResponse } from '../types/model';
import { buildResumeClassificationText } from './ModelTrainingView';
import { ResumeEditForm } from './ResumeEditForm';

const DETAIL_LANGUAGES: readonly SupportedLanguage[] = ['en', 'fr', 'es'];

interface ResumeDetailViewProps {
  resume: ResumeRecord;
  translations: Partial<Record<SupportedLanguage, ResumeTranslation>>;
  activeLanguage: DetectedLanguage;
  translatingTo: SupportedLanguage | null;
  translationError: string | null;
  onSelectLanguage: (lang: DetectedLanguage) => void;
  isSignedIn: boolean;
  onBack: () => void;
  onUpdateStage: (id: string, stage: ReviewStage) => Promise<void>;
  onUpdateNotes: (id: string, notes: string) => Promise<void>;
  onUpdateProfile: (id: string, data: ParsedResumeData) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onSaveDraft: (resume: ResumeRecord) => Promise<void>;
  onFilterBySkill: (skillName: string) => void;
  onViewUploaded: () => void;
  activeModelId: string | null;
  onOpenModel: () => void;
}

export function ResumeDetailView({
  resume,
  translations,
  activeLanguage,
  translatingTo,
  translationError,
  onSelectLanguage,
  isSignedIn,
  onBack,
  onUpdateStage,
  onUpdateNotes,
  onUpdateProfile,
  onDelete,
  onSaveDraft,
  onFilterBySkill,
  onViewUploaded,
  activeModelId,
  onOpenModel,
}: ResumeDetailViewProps) {
  const [viewMode, setViewMode] = useState<'profile' | 'json'>('profile');
  const [editing, setEditing] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [skillCategory, setSkillCategory] = useState<'all' | SkillCategory>('all');
  const [notesDraft, setNotesDraft] = useState(resume.notes);
  const [savingNotes, setSavingNotes] = useState(false);
  const [notesSaved, setNotesSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [prediction, setPrediction] = useState<ModelPredictionResponse | null>(null);
  const [predicting, setPredicting] = useState(false);

  useEffect(() => {
    setNotesDraft(resume.notes);
    setEditing(false);
    setViewMode('profile');
    setSkillCategory('all');
    setConfirmDelete(false);
    setNotesSaved(false);
  }, [resume.id]);

  const activeTranslation =
    activeLanguage !== resume.contentLanguage && activeLanguage !== 'other'
      ? translations[activeLanguage] ?? null
      : null;

  const display = useMemo<ResumeRecord>(() => {
    if (!activeTranslation) return resume;
    return {
      ...resume,
      headline: activeTranslation.headline,
      location: activeTranslation.location,
      summary: activeTranslation.summary,
      skills: activeTranslation.skills,
      skillNames: activeTranslation.skillNames,
      experience: activeTranslation.experience,
      education: activeTranslation.education,
      certifications: activeTranslation.certifications,
      spokenLanguages: activeTranslation.spokenLanguages,
      contentLanguage: activeTranslation.language,
    };
  }, [resume, activeTranslation]);

  const englishForClassification = useMemo(() => {
    if (resume.contentLanguage === 'en') return resume;
    const enTr = translations.en;
    if (enTr) {
      return {
        ...resume,
        headline: enTr.headline,
        location: enTr.location,
        summary: enTr.summary,
        skills: enTr.skills,
        skillNames: enTr.skillNames,
        experience: enTr.experience,
        education: enTr.education,
        certifications: enTr.certifications,
        spokenLanguages: enTr.spokenLanguages,
        contentLanguage: 'en' as const,
      };
    }
    return resume;
  }, [resume, translations.en]);

  const hasEnglishText = englishForClassification.contentLanguage === 'en';
  const classificationText = useMemo(
    () => buildResumeClassificationText(englishForClassification),
    [englishForClassification]
  );

  useEffect(() => {
    if (!activeModelId || classificationText.length < 15) {
      setPrediction(null);
      setPredicting(false);
      return;
    }
    let cancelled = false;
    setPredicting(true);
    void predictCategory(classificationText)
      .then((res) => {
        if (!cancelled) setPrediction(res);
      })
      .catch(() => {
        if (!cancelled) setPrediction(null);
      })
      .finally(() => {
        if (!cancelled) setPredicting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeModelId, classificationText]);

  const isViewingTranslation = activeLanguage !== resume.contentLanguage && Boolean(activeTranslation);

  const presentCategories = useMemo(() => {
    const set = new Set(display.skills.map((s) => s.category));
    return SKILL_CATEGORIES.filter((c) => set.has(c));
  }, [display.skills]);

  const visibleSkills = useMemo(() => {
    if (skillCategory === 'all') return display.skills;
    return display.skills.filter((s) => s.category === skillCategory);
  }, [display.skills, skillCategory]);

  const jsonOutput = useMemo(() => formatResumeJson(display), [display]);
  const notesDirty = notesDraft !== resume.notes;

  const languageNote =
    isViewingTranslation && resume.sourceLanguage !== 'other'
      ? `Translated from ${LANGUAGE_LABELS[resume.sourceLanguage]} to ${LANGUAGE_LABELS[display.contentLanguage]}`
      : isViewingTranslation
        ? `Viewing ${LANGUAGE_LABELS[display.contentLanguage]} translation`
        : resume.sourceLanguage !== resume.contentLanguage && resume.sourceLanguage !== 'other'
          ? `Translated from ${LANGUAGE_LABELS[resume.sourceLanguage]} to ${LANGUAGE_LABELS[resume.contentLanguage]}`
          : resume.sourceLanguage !== 'other'
            ? LANGUAGE_LABELS[resume.sourceLanguage]
            : '';

  const metaParts = [
    display.location,
    resume.email,
    resume.phone,
    resume.sourceFileName,
    languageNote,
    `Parsed ${formatShortDate(resume.createdAtMs)}`,
  ].filter(Boolean);

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(jsonOutput);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleSaveNotes = async () => {
    if (!notesDirty || savingNotes) return;
    setSavingNotes(true);
    try {
      await onUpdateNotes(resume.id, notesDraft);
      setNotesSaved(true);
      window.setTimeout(() => setNotesSaved(false), 1800);
    } catch {
      // Error feedback is rendered by App's banner
    } finally {
      setSavingNotes(false);
    }
  };

  const handleSaveProfile = async (updated: ParsedResumeData) => {
    setSavingProfile(true);
    try {
      await onUpdateProfile(resume.id, updated);
      setEditing(false);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await onDelete(resume.id);
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveDraftClick = async () => {
    setSavingDraft(true);
    try {
      await onSaveDraft(resume);
    } finally {
      setSavingDraft(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-6 sm:px-8 py-7">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 mb-5 focus-visible:outline-2 focus-visible:outline-[#0F2A4A] rounded-sm"
      >
        <ArrowLeft className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
        Back to resumes
      </button>

      {resume.isLocalDraft && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 py-3 px-4 bg-[#F6F3ED] border border-stone-200 rounded-md text-xs text-slate-700">
          <span>
            This parsed profile is a session draft and is not saved to your cloud library yet.
          </span>
          <button
            type="button"
            onClick={handleSaveDraftClick}
            disabled={savingDraft}
            className="font-semibold text-[#0F2A4A] hover:text-[#163B66] underline underline-offset-4 disabled:opacity-50 whitespace-nowrap"
          >
            {savingDraft
              ? 'Saving...'
              : isSignedIn
                ? 'Save to library'
                : 'Sign in to save'}
          </button>
        </div>
      )}

      {/* Header */}
      <header className="border-b border-stone-200 pb-6 space-y-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
            {resume.fullName}
          </h1>
          {display.headline && (
            <p className="mt-1 text-base text-slate-600">{display.headline}</p>
          )}
          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            {metaParts.map((part, idx) => (
              <span key={`${part}-${idx}`} className="inline-flex items-center gap-2">
                {idx > 0 && <span aria-hidden="true">·</span>}
                <span className="break-all">{part}</span>
              </span>
            ))}
          </div>
          {resume.links.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {resume.links.map((url) => {
                const label = url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
                return (
                  <a
                    key={url}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[#0F2A4A] hover:underline underline-offset-2"
                  >
                    <span className="truncate max-w-[260px]">{label}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                  </a>
                );
              })}
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-3">
            <div
              role="tablist"
              aria-label="Profile format"
              className="inline-flex items-center gap-1 p-1 bg-[#EFECE6] rounded-md"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'profile' && !editing}
                onClick={() => {
                  setViewMode('profile');
                  setEditing(false);
                }}
                className={`px-3 py-1 text-xs font-medium rounded-sm whitespace-nowrap transition-colors duration-150 ${
                  viewMode === 'profile' && !editing
                    ? 'bg-white text-slate-900 border border-stone-200'
                    : 'text-slate-600 hover:text-slate-900 border border-transparent'
                }`}
              >
                Profile
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'json' && !editing}
                onClick={() => {
                  setViewMode('json');
                  setEditing(false);
                }}
                className={`px-3 py-1 text-xs font-medium rounded-sm whitespace-nowrap transition-colors duration-150 ${
                  viewMode === 'json' && !editing
                    ? 'bg-white text-slate-900 border border-stone-200'
                    : 'text-slate-600 hover:text-slate-900 border border-transparent'
                }`}
              >
                JSON
              </button>
            </div>

            <div
              role="group"
              aria-label="Translate CV"
              className="inline-flex items-center gap-1 p-1 bg-[#EFECE6] rounded-md"
            >
              <Globe className="w-3.5 h-3.5 text-[#966C08] mx-1 shrink-0" aria-hidden="true" />
              <span className="text-xs font-medium text-slate-600 pr-1 whitespace-nowrap">
                Translate
              </span>
              {resume.contentLanguage === 'other' && (
                <button
                  type="button"
                  disabled={translatingTo !== null}
                  onClick={() => onSelectLanguage('other')}
                  aria-pressed={activeLanguage === 'other'}
                  className={`px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap transition-colors duration-150 disabled:opacity-50 ${
                    activeLanguage === 'other'
                      ? 'bg-white text-slate-900 border border-stone-200'
                      : 'text-slate-600 hover:text-slate-900 border border-transparent'
                  }`}
                >
                  Original
                </button>
              )}
              {DETAIL_LANGUAGES.map((lang) => {
                const isSelected = activeLanguage === lang && !translatingTo;
                const isBusy = translatingTo === lang;
                return (
                  <button
                    key={lang}
                    type="button"
                    disabled={translatingTo !== null}
                    onClick={() => onSelectLanguage(lang)}
                    aria-pressed={activeLanguage === lang}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap transition-colors duration-150 disabled:opacity-60 ${
                      isSelected || isBusy
                        ? 'bg-white text-slate-900 border border-stone-200'
                        : 'text-slate-600 hover:text-slate-900 border border-transparent'
                    }`}
                  >
                    {isBusy && <Loader2 className="w-3 h-3 animate-spin text-[#B8860B]" aria-hidden="true" />}
                    <span>{LANGUAGE_LABELS[lang]}</span>
                  </button>
                );
              })}
            </div>

            <div
              role="group"
              aria-label="Review stage"
              className="inline-flex items-center gap-1 p-1 bg-[#EFECE6] rounded-md"
            >
              {REVIEW_STAGES.map((stage) => (
                <button
                  key={stage}
                  type="button"
                  onClick={() => {
                    if (resume.reviewStage !== stage) {
                      void onUpdateStage(resume.id, stage);
                    }
                  }}
                  aria-pressed={resume.reviewStage === stage}
                  className={`px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap transition-colors duration-150 ${
                    resume.reviewStage === stage
                      ? 'bg-white text-slate-900 border border-stone-200'
                      : 'text-slate-600 hover:text-slate-900 border border-transparent'
                  }`}
                >
                  {REVIEW_STAGE_LABELS[stage]}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onViewUploaded}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md whitespace-nowrap transition-colors duration-150"
            >
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              View resume
            </button>

            <button
              type="button"
              onClick={() => {
                if (!editing && activeLanguage !== resume.contentLanguage) {
                  onSelectLanguage(resume.contentLanguage);
                }
                setEditing((v) => !v);
                setViewMode('profile');
                setConfirmDelete(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-stone-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              <Pencil className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
              {editing ? 'Cancel edit' : isViewingTranslation ? 'Edit original' : 'Edit'}
            </button>

            <button
              type="button"
              onClick={handleCopyJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-stone-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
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

            {confirmDelete ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={deleting}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                >
                  {deleting ? 'Deleting...' : 'Confirm delete'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  disabled={deleting}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label="Delete resume"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700 bg-white border border-stone-200 hover:border-red-200 rounded-md whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Delete
              </button>
            )}
          </div>
        </div>
        {translationError && (
          <div
            role="alert"
            className="flex items-center gap-2 px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{translationError}</span>
          </div>
        )}
      </header>

      {/* Body */}
      {editing ? (
        <ResumeEditForm
          resume={resume}
          saving={savingProfile}
          onSave={handleSaveProfile}
          onCancel={() => setEditing(false)}
        />
      ) : viewMode === 'json' ? (
        <div className="pt-6 space-y-3">
          <p className="text-xs text-slate-500">
            Structured output extracted from {resume.sourceFileName}.
          </p>
          <pre className="p-5 bg-[#F6F3ED] border border-stone-200 rounded-lg font-mono text-xs text-slate-800 overflow-x-auto leading-relaxed">
            {jsonOutput}
          </pre>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-10 lg:gap-12 pt-7 items-start">
          {/* Main column */}
          <div className="space-y-9 min-w-0">
            {display.summary && (
              <section aria-labelledby="summary-heading">
                <h2 id="summary-heading" className="text-base font-bold text-slate-900">
                  Summary
                </h2>
                <p className="mt-2.5 text-[15px] leading-relaxed text-slate-700 max-w-[68ch]">
                  {display.summary}
                </p>
              </section>
            )}

            <section aria-labelledby="experience-heading">
              <div className="flex items-baseline justify-between gap-4">
                <h2 id="experience-heading" className="text-base font-bold text-slate-900">
                  Experience
                </h2>
                <span className="font-mono text-xs tabular-nums text-slate-500">
                  {formatYears(resume.totalYearsExperience)} total
                </span>
              </div>

              {display.experience.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No work experience entries found.</p>
              ) : (
                <div className="mt-3 divide-y divide-stone-200 border-t border-stone-200">
                  {display.experience.map((exp, idx) => {
                    const duration = formatDurationMonths(exp.durationMonths);
                    return (
                      <article key={`${exp.company}-${exp.role}-${idx}`} className="py-5 first:pt-4">
                        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 sm:gap-4">
                          <div className="min-w-0">
                            <h3 className="text-[15px] font-bold text-slate-900">
                              {exp.role || 'Role not specified'}
                            </h3>
                            <p className="text-sm text-slate-600">
                              {exp.company || 'Company not specified'}
                              {exp.location && (
                                <span className="text-slate-500"> · {exp.location}</span>
                              )}
                            </p>
                          </div>
                          <div className="text-left sm:text-right shrink-0">
                            <p className="font-mono text-xs tabular-nums text-slate-700">
                              {formatDateRange(exp.startDate, exp.endDate, exp.isCurrent)}
                            </p>
                            {duration && (
                              <p className="font-mono text-xs tabular-nums text-slate-500 mt-0.5">
                                {duration}
                              </p>
                            )}
                          </div>
                        </div>

                        {exp.highlights.length > 0 && (
                          <ul className="mt-3 space-y-1.5 list-disc pl-5 text-sm text-slate-700 leading-relaxed max-w-[68ch]">
                            {exp.highlights.map((item, hIdx) => (
                              <li key={hIdx}>{item}</li>
                            ))}
                          </ul>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            <section aria-labelledby="education-heading">
              <h2 id="education-heading" className="text-base font-bold text-slate-900">
                Education
              </h2>
              {display.education.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No education entries found.</p>
              ) : (
                <div className="mt-3 divide-y divide-stone-200 border-t border-stone-200">
                  {display.education.map((edu, idx) => (
                    <div
                      key={`${edu.institution}-${idx}`}
                      className="py-3.5 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1"
                    >
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          {edu.institution || 'Institution not specified'}
                        </p>
                        <p className="text-sm text-slate-600">
                          {[edu.degree, edu.field].filter(Boolean).join(' · ') || 'Degree not listed'}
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
              )}
            </section>

            {(display.certifications.length > 0 || display.spokenLanguages.length > 0) && (
              <section className="grid grid-cols-1 sm:grid-cols-2 gap-8 pt-6 border-t border-stone-200">
                {display.certifications.length > 0 && (
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">Certifications</h2>
                    <ul className="mt-2.5 space-y-1.5 text-sm text-slate-700">
                      {display.certifications.map((cert) => (
                        <li key={cert}>{cert}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {display.spokenLanguages.length > 0 && (
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">Languages</h2>
                    <p className="mt-2.5 text-sm text-slate-700">
                      {display.spokenLanguages.join(' · ')}
                    </p>
                  </div>
                )}
              </section>
            )}

            <section aria-labelledby="notes-heading" className="pt-6 border-t border-stone-200">
              <div className="flex items-center justify-between gap-4">
                <label htmlFor="reviewer-notes" id="notes-heading" className="text-sm font-semibold text-slate-900">
                  Private notes
                </label>
                {notesSaved && (
                  <span className="text-xs text-green-700 font-medium">Saved</span>
                )}
              </div>
              <textarea
                id="reviewer-notes"
                rows={4}
                value={notesDraft}
                onChange={(e) => {
                  setNotesDraft(e.target.value);
                  if (notesSaved) setNotesSaved(false);
                }}
                maxLength={RESUME_LIMITS.maxNotes}
                placeholder="Add interview takeaways, follow-up questions, or role fit notes..."
                className="mt-2.5 w-full px-3 py-2.5 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md leading-relaxed focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] focus-visible:ring-2 focus-visible:ring-[#D4AF37]/25"
              />
              <div className="mt-2 flex items-center justify-between gap-4">
                <span className="font-mono text-xs tabular-nums text-slate-400">
                  {notesDraft.length}/{RESUME_LIMITS.maxNotes}
                </span>
                <button
                  type="button"
                  onClick={handleSaveNotes}
                  disabled={!notesDirty || savingNotes}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md disabled:opacity-40 transition-colors duration-150"
                >
                  {savingNotes ? 'Saving...' : 'Save note'}
                </button>
              </div>
            </section>
          </div>

          {/* Right rail */}
          <aside className="space-y-8 lg:border-l lg:border-stone-200 lg:pl-8">
            <section aria-labelledby="overview-heading">
              <h2 id="overview-heading" className="text-sm font-bold text-slate-900">
                Overview
              </h2>
              <dl className="mt-3 divide-y divide-stone-200 border-t border-b border-stone-200 text-xs">
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Total experience</dt>
                  <dd className="font-mono tabular-nums font-medium text-slate-900">
                    {formatYears(resume.totalYearsExperience)}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Seniority</dt>
                  <dd className="font-medium text-slate-900">{resume.seniorityLevel}</dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Skills extracted</dt>
                  <dd className="font-mono tabular-nums font-medium text-slate-900">
                    {resume.skills.length}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Roles parsed</dt>
                  <dd className="font-mono tabular-nums font-medium text-slate-900">
                    {resume.experience.length}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Source language</dt>
                  <dd className="font-medium text-slate-900">
                    {resume.sourceLanguage === 'other'
                      ? 'Not detected'
                      : LANGUAGE_LABELS[resume.sourceLanguage]}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Viewing</dt>
                  <dd className="font-medium text-slate-900">
                    {display.contentLanguage === 'other'
                      ? 'Original'
                      : LANGUAGE_LABELS[display.contentLanguage]}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Source size</dt>
                  <dd className="font-mono tabular-nums text-slate-700">
                    {formatFileSize(resume.sourceFileSize)}
                  </dd>
                </div>
              </dl>
            </section>

            {activeModelId && (
              <section aria-labelledby="classification-heading">
                <div className="flex items-baseline justify-between gap-2">
                  <h2 id="classification-heading" className="text-sm font-bold text-slate-900">
                    Predicted category
                  </h2>
                  <button
                    type="button"
                    onClick={onOpenModel}
                    className="text-xs font-medium text-[#0F2A4A] hover:underline underline-offset-2 whitespace-nowrap"
                  >
                    Model
                  </button>
                </div>

                {predicting && !prediction ? (
                  <p className="mt-3 text-xs text-slate-500">Classifying...</p>
                ) : prediction ? (
                  <div className="mt-3 pt-3 border-t border-b border-stone-200 pb-3.5 space-y-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {prediction.topCategory}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
                        {(prediction.confidence * 100).toFixed(1)}% confidence
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      {prediction.predictions.slice(0, 3).map((item, idx) => {
                        const width = Math.max(2, Math.round(item.probability * 100));
                        return (
                          <div key={item.category} className="space-y-0.5">
                            <div className="flex items-baseline justify-between gap-2 text-xs">
                              <span
                                className={
                                  idx === 0
                                    ? 'text-slate-800 font-medium truncate'
                                    : 'text-slate-500 truncate'
                                }
                              >
                                {item.category}
                              </span>
                              <span className="font-mono tabular-nums text-slate-500 shrink-0">
                                {(item.probability * 100).toFixed(0)}%
                              </span>
                            </div>
                            <svg
                              viewBox="0 0 100 4"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                              className="w-full h-1 block"
                            >
                              <rect
                                x="0"
                                y="0"
                                width="100"
                                height="4"
                                rx="1"
                                className="fill-[#E8E3DA]"
                              />
                              <rect
                                x="0"
                                y="0"
                                width={width}
                                height="4"
                                rx="1"
                                className={idx === 0 ? 'fill-[#0F2A4A]' : 'fill-slate-400'}
                              />
                            </svg>
                          </div>
                        );
                      })}
                    </div>

                    {prediction.matchedTerms.length > 0 && (
                      <p className="text-xs text-slate-500 leading-snug">
                        Matched:{' '}
                        {prediction.matchedTerms
                          .slice(0, 5)
                          .map((t) => t.term)
                          .join(', ')}
                      </p>
                    )}

                    {!hasEnglishText && (
                      <p className="text-xs text-amber-800">
                        Classifier was trained on English resumes. Switch to English above for
                        higher accuracy.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-slate-500">Not enough text to classify.</p>
                )}
              </section>
            )}

            <section aria-labelledby="skills-heading">
              <div className="flex items-baseline justify-between gap-2">
                <h2 id="skills-heading" className="text-sm font-bold text-slate-900">
                  Skills
                </h2>
                <span className="font-mono text-xs tabular-nums text-slate-500">
                  {visibleSkills.length}
                </span>
              </div>

              {display.skills.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">No skills extracted.</p>
              ) : (
                <>
                  {presentCategories.length > 1 && (
                    <div className="mt-3 flex flex-wrap gap-1 p-1 bg-[#EFECE6] rounded-md">
                      <button
                        type="button"
                        onClick={() => setSkillCategory('all')}
                        className={`px-2 py-1 text-xs font-medium rounded-sm whitespace-nowrap ${
                          skillCategory === 'all'
                            ? 'bg-white text-slate-900 border border-stone-200'
                            : 'text-slate-600 hover:text-slate-900 border border-transparent'
                        }`}
                      >
                        All
                      </button>
                      {presentCategories.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setSkillCategory(cat)}
                          className={`px-2 py-1 text-xs font-medium rounded-sm whitespace-nowrap ${
                            skillCategory === cat
                              ? 'bg-white text-slate-900 border border-stone-200'
                              : 'text-slate-600 hover:text-slate-900 border border-transparent'
                          }`}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  )}

                  <ul className="mt-3 divide-y divide-stone-200/80 border-t border-b border-stone-200">
                    {visibleSkills.map((skill) => (
                      <li key={skill.name} className="py-2 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => onFilterBySkill(skill.name)}
                          className="text-xs font-medium text-slate-900 hover:text-[#0F2A4A] text-left truncate focus-visible:outline-2 focus-visible:outline-[#0F2A4A] rounded-sm"
                          title={`Filter resumes with ${skill.name}`}
                        >
                          {skill.name}
                        </button>
                        <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">
                          {skill.yearsMentioned > 0 ? (
                            <span className="font-mono tabular-nums text-slate-700">
                              {formatYears(skill.yearsMentioned)}
                            </span>
                          ) : (
                            skill.category
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
