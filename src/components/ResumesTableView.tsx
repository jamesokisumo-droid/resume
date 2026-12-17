import { useEffect, useMemo, useState } from 'react';
import { Eye, Search, Upload, X } from 'lucide-react';
import { formatShortDate, formatYears } from '../lib/format';
import type { ResumeRecord, ReviewStage, SupportedLanguage } from '../types/resume';
import {
  LANGUAGE_LABELS,
  LANGUAGE_SHORT,
  REVIEW_STAGES,
  REVIEW_STAGE_LABELS,
  SUPPORTED_LANGUAGES,
} from '../types/resume';

interface ResumesTableViewProps {
  resumes: ResumeRecord[];
  loading: boolean;
  skillFilter: string | null;
  initialStageFilter?: 'all' | ReviewStage;
  onClearSkillFilter: () => void;
  onOpenResume: (id: string) => void;
  onViewResume: (id: string) => void;
  onGoToUpload: () => void;
  isSignedIn: boolean;
  onSignIn: () => void;
}

type SortOption = 'newest' | 'experience' | 'skills' | 'name';

const STAGE_TEXT_COLORS: Record<ReviewStage, string> = {
  new: 'text-slate-900 font-medium',
  reviewed: 'text-[#0F2A4A] font-medium',
  shortlisted: 'text-green-700 font-semibold',
  archived: 'text-slate-500',
};

export function ResumesTableView({
  resumes,
  loading,
  skillFilter,
  initialStageFilter = 'all',
  onClearSkillFilter,
  onOpenResume,
  onViewResume,
  onGoToUpload,
  isSignedIn,
  onSignIn,
}: ResumesTableViewProps) {
  const [queryText, setQueryText] = useState('');
  const [stageFilter, setStageFilter] = useState<'all' | ReviewStage>(initialStageFilter);

  useEffect(() => {
    setStageFilter(initialStageFilter);
  }, [initialStageFilter]);
  const [languageFilter, setLanguageFilter] = useState<'all' | SupportedLanguage>('all');
  const [minYears, setMinYears] = useState<number>(0);
  const [sortBy, setSortBy] = useState<SortOption>('newest');

  const summary = useMemo(() => {
    const skillSet = new Set<string>();
    let totalYears = 0;
    let shortlisted = 0;
    for (const r of resumes) {
      totalYears += r.totalYearsExperience;
      if (r.reviewStage === 'shortlisted') shortlisted++;
      for (const s of r.skillNames) skillSet.add(s);
    }
    return {
      total: resumes.length,
      uniqueSkills: skillSet.size,
      avgYears: resumes.length > 0 ? totalYears / resumes.length : 0,
      shortlisted,
    };
  }, [resumes]);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    const activeSkill = skillFilter?.trim().toLowerCase() || '';

    const list = resumes.filter((r) => {
      if (stageFilter !== 'all' && r.reviewStage !== stageFilter) return false;
      if (languageFilter !== 'all' && r.sourceLanguage !== languageFilter && r.contentLanguage !== languageFilter) {
        return false;
      }
      if (minYears > 0 && r.totalYearsExperience < minYears) return false;
      if (activeSkill && !r.skillNames.includes(activeSkill)) return false;
      if (!q) return true;
      const haystack = [
        r.fullName,
        r.headline,
        r.location,
        r.sourceFileName,
        LANGUAGE_LABELS[r.sourceLanguage],
        LANGUAGE_LABELS[r.contentLanguage],
        ...r.skillNames,
        ...r.experience.map((e) => `${e.company} ${e.role}`),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    list.sort((a, b) => {
      if (sortBy === 'experience') return b.totalYearsExperience - a.totalYearsExperience;
      if (sortBy === 'skills') return b.skills.length - a.skills.length;
      if (sortBy === 'name') return a.fullName.localeCompare(b.fullName);
      return b.createdAtMs - a.createdAtMs;
    });

    return list;
  }, [resumes, queryText, stageFilter, languageFilter, minYears, sortBy, skillFilter]);

  const hasFilters = Boolean(
    queryText.trim() || stageFilter !== 'all' || languageFilter !== 'all' || minYears > 0 || skillFilter
  );
  const draftCount = resumes.filter((r) => r.isLocalDraft).length;

  const resetFilters = () => {
    setQueryText('');
    setStageFilter('all');
    setLanguageFilter('all');
    setMinYears(0);
    if (skillFilter) onClearSkillFilter();
  };

  return (
    <div className="max-w-7xl mx-auto px-6 sm:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Resumes</h1>
          <p className="mt-1 text-sm text-slate-600">
            Search, filter, and review every parsed candidate profile.
          </p>
        </div>
      </div>

      {/* Flat horizontal KPI strip — no nested cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-b border-stone-200 divide-y lg:divide-y-0 lg:divide-x divide-stone-200">
        <div className="py-4 pr-4">
          <p className="text-xs text-slate-500">Total resumes</p>
          <p className="mt-1 font-mono text-xl font-medium tabular-nums text-slate-900">
            {summary.total}
          </p>
        </div>
        <div className="py-4 pl-4 lg:px-6">
          <p className="text-xs text-slate-500">Unique skills</p>
          <p className="mt-1 font-mono text-xl font-medium tabular-nums text-slate-900">
            {summary.uniqueSkills}
          </p>
        </div>
        <div className="py-4 pr-4 lg:px-6">
          <p className="text-xs text-slate-500">Average experience</p>
          <p className="mt-1 font-mono text-xl font-medium tabular-nums text-slate-900">
            {formatYears(summary.avgYears)}
          </p>
        </div>
        <div className="py-4 pl-4 lg:pl-6">
          <p className="text-xs text-slate-500">Shortlisted</p>
          <p className="mt-1 font-mono text-xl font-medium tabular-nums text-slate-900">
            {summary.shortlisted}
          </p>
        </div>
      </div>

      {!isSignedIn && draftCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 py-3 px-4 bg-[#F6F3ED] border border-stone-200 rounded-md text-xs text-slate-700">
          <span>
            <span className="tabular-nums font-semibold">{draftCount}</span>{' '}
            {draftCount === 1 ? 'resume is' : 'resumes are'} stored only in this browser session.
            Sign in to save them permanently.
          </span>
          <button
            type="button"
            onClick={onSignIn}
            className="font-semibold text-[#0F2A4A] hover:text-[#163B66] underline underline-offset-4 whitespace-nowrap"
          >
            Sign in
          </button>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search
              className="w-4 h-4 text-[#966C08] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Search name, role, company, skill..."
              aria-label="Search resumes"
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

          <div
            role="group"
            aria-label="Filter by stage"
            className="inline-flex items-center gap-1 p-1 bg-[#EFECE6] rounded-md overflow-x-auto max-w-full"
          >
            <button
              type="button"
              onClick={() => setStageFilter('all')}
              className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors duration-150 whitespace-nowrap shrink-0 ${
                stageFilter === 'all'
                  ? 'bg-white text-slate-900 border border-stone-200'
                  : 'text-slate-600 hover:text-slate-900 border border-transparent'
              }`}
            >
              All
            </button>
            {REVIEW_STAGES.map((stage) => (
              <button
                key={stage}
                type="button"
                onClick={() => setStageFilter(stage)}
                className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors duration-150 whitespace-nowrap shrink-0 ${
                  stageFilter === stage
                    ? 'bg-white text-slate-900 border border-stone-200'
                    : 'text-slate-600 hover:text-slate-900 border border-transparent'
                }`}
              >
                {REVIEW_STAGE_LABELS[stage]}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {skillFilter && (
            <button
              type="button"
              onClick={onClearSkillFilter}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0F2A4A] bg-[#0F2A4A]/10 border border-[#0F2A4A]/25 hover:bg-[#0F2A4A]/15 rounded-md whitespace-nowrap"
            >
              <span>Skill: {skillFilter}</span>
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}

          <select
            aria-label="Filter by language"
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value as 'all' | SupportedLanguage)}
            className="px-3 py-2 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
          >
            <option value="all">All languages</option>
            {SUPPORTED_LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>
                {LANGUAGE_LABELS[lang]}
              </option>
            ))}
          </select>

          <select
            aria-label="Minimum experience"
            value={minYears}
            onChange={(e) => setMinYears(Number(e.target.value))}
            className="px-3 py-2 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
          >
            <option value={0}>Any experience</option>
            <option value={2}>2+ years</option>
            <option value={5}>5+ years</option>
            <option value={8}>8+ years</option>
            <option value={10}>10+ years</option>
          </select>

          <select
            aria-label="Sort resumes"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            className="px-3 py-2 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
          >
            <option value="newest">Newest first</option>
            <option value="experience">Most experience</option>
            <option value="skills">Most skills</option>
            <option value="name">Name A–Z</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto border-t border-b border-stone-200">
        <table className="w-full text-left border-collapse min-w-[780px]">
          <thead>
            <tr className="border-b border-stone-200 bg-[#F2EFE9] text-xs text-slate-600">
              <th className="py-2.5 pl-3 pr-4 font-semibold">Candidate</th>
              <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">Experience</th>
              <th className="py-2.5 px-4 font-semibold">Top skills</th>
              <th className="py-2.5 px-4 font-semibold">Latest company</th>
              <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Language</th>
              <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Stage</th>
              <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">Added</th>
              <th className="py-2.5 pl-4 pr-3 font-semibold text-right whitespace-nowrap">Resume</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/80 text-sm">
            {loading ? (
              Array.from({ length: 6 }).map((_, idx) => (
                <tr key={idx} className="h-14">
                  <td className="py-3 pl-3 pr-4">
                    <div className="h-4 w-36 bg-[#EFECE6] rounded animate-pulse" />
                    <div className="mt-1.5 h-3 w-48 bg-[#F2EFE9] rounded animate-pulse" />
                  </td>
                  <td className="py-3 px-4">
                    <div className="h-3.5 w-12 ml-auto bg-[#EFECE6] rounded animate-pulse" />
                  </td>
                  <td className="py-3 px-4">
                    <div className="h-3.5 w-52 bg-[#EFECE6] rounded animate-pulse" />
                  </td>
                  <td className="py-3 px-4">
                    <div className="h-3.5 w-28 bg-[#EFECE6] rounded animate-pulse" />
                  </td>
                  <td className="py-3 px-4">
                    <div className="h-3.5 w-12 bg-[#EFECE6] rounded animate-pulse" />
                  </td>
                  <td className="py-3 px-4">
                    <div className="h-3.5 w-16 bg-[#EFECE6] rounded animate-pulse" />
                  </td>
                  <td className="py-3 px-4">
                    <div className="h-3.5 w-20 ml-auto bg-[#EFECE6] rounded animate-pulse" />
                  </td>
                  <td className="py-3 pl-4 pr-3">
                    <div className="h-6 w-16 ml-auto bg-[#EFECE6] rounded animate-pulse" />
                  </td>
                </tr>
              ))
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-16 px-4 text-center">
                  <p className="text-sm font-semibold text-slate-900">
                    {hasFilters ? 'No resumes match your filters' : 'No resumes uploaded yet'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
                    {hasFilters
                      ? 'Adjust your search query, stage, or experience threshold to see other candidates.'
                      : 'Upload a PDF, DOCX, text, or image resume to automatically extract skills and work history.'}
                  </p>
                  <div className="mt-5">
                    {hasFilters ? (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="px-4 py-2 text-xs font-semibold text-slate-900 bg-white border border-stone-200 hover:bg-slate-50 rounded-md transition-colors duration-150"
                      >
                        Reset filters
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onGoToUpload}
                        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md transition-colors duration-150"
                      >
                        <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                        Upload first resume
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              filtered.map((r) => {
                const topSkills = r.skills.slice(0, 4).map((s) => s.name);
                const extra = r.skills.length - topSkills.length;
                const latestCompany = r.experience[0]?.company || '—';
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
                    <td className="py-3 pl-3 pr-4">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">{r.fullName}</span>
                        {r.isLocalDraft && (
                          <span className="text-xs text-slate-500 font-normal">Draft</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 truncate max-w-[260px]">
                        {r.headline || r.sourceFileName}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-900 whitespace-nowrap">
                      {formatYears(r.totalYearsExperience)}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 max-w-[320px]">
                      {topSkills.length > 0 ? (
                        <span className="line-clamp-1">
                          {topSkills.join(' · ')}
                          {extra > 0 && (
                            <span className="text-slate-500 tabular-nums"> +{extra}</span>
                          )}
                        </span>
                      ) : (
                        <span className="text-slate-400">None listed</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700 truncate max-w-[180px]">
                      {latestCompany}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {r.sourceLanguage !== r.contentLanguage
                        ? `${LANGUAGE_SHORT[r.sourceLanguage]} → ${LANGUAGE_SHORT[r.contentLanguage]}`
                        : r.sourceLanguage !== 'other'
                          ? LANGUAGE_SHORT[r.sourceLanguage]
                          : '—'}
                    </td>
                    <td className={`py-3 px-4 text-xs whitespace-nowrap ${STAGE_TEXT_COLORS[r.reviewStage]}`}>
                      {REVIEW_STAGE_LABELS[r.reviewStage]}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                      {formatShortDate(r.createdAtMs)}
                    </td>
                    <td className="py-3 pl-4 pr-3 text-right whitespace-nowrap">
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
              })
            )}
          </tbody>
        </table>
      </div>

      {!loading && filtered.length > 0 && (
        <p className="text-xs text-slate-500 tabular-nums">
          Showing {filtered.length} of {resumes.length}{' '}
          {resumes.length === 1 ? 'resume' : 'resumes'}
        </p>
      )}
    </div>
  );
}
