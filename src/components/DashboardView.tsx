import { useMemo, useState } from 'react';
import { ArrowRight, Download, Upload } from 'lucide-react';
import { formatShortDate, formatYears } from '../lib/format';
import type { ModelStatusResponse } from '../types/model';
import type { AuditLogEntry, PipelineSettings } from '../types/pipeline';
import { AUDIT_ACTION_LABELS, PARSE_MODE_LABELS } from '../types/pipeline';
import type {
  DetectedLanguage,
  ResumeRecord,
  ReviewStage,
  SkillCategory,
} from '../types/resume';
import {
  LANGUAGE_LABELS,
  LANGUAGE_SHORT,
  REVIEW_STAGES,
  REVIEW_STAGE_LABELS,
  SENIORITY_LEVELS,
} from '../types/resume';

type TimeRange = 'all' | '30d' | '7d';
type BreakdownMode = 'stage' | 'seniority' | 'language';

interface DashboardViewProps {
  resumes: ResumeRecord[];
  loading: boolean;
  auditLogs: AuditLogEntry[];
  modelStatus: ModelStatusResponse | null;
  settings: PipelineSettings;
  isSignedIn: boolean;
  onOpenResume: (id: string) => void;
  onOpenResumes: (stage?: ReviewStage) => void;
  onFilterBySkill: (skillName: string) => void;
  onOpenSkills: () => void;
  onOpenUpload: () => void;
  onOpenModel: () => void;
  onOpenStandards: () => void;
  onExportCsv: () => void;
  onSignIn: () => void;
}

const STAGE_TEXT_COLORS: Record<ReviewStage, string> = {
  new: 'text-slate-900 font-medium',
  reviewed: 'text-[#0F2A4A] font-medium',
  shortlisted: 'text-green-700 font-semibold',
  archived: 'text-slate-500',
};

const TIME_RANGE_OPTIONS: { id: TimeRange; label: string }[] = [
  { id: 'all', label: 'All time' },
  { id: '30d', label: '30 days' },
  { id: '7d', label: '7 days' },
];

const BREAKDOWN_OPTIONS: { id: BreakdownMode; label: string }[] = [
  { id: 'stage', label: 'Stage' },
  { id: 'seniority', label: 'Seniority' },
  { id: 'language', label: 'Language' },
];

function formatActivityTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return formatShortDate(ms);
}

export function DashboardView({
  resumes,
  loading,
  auditLogs,
  modelStatus,
  settings,
  isSignedIn,
  onOpenResume,
  onOpenResumes,
  onFilterBySkill,
  onOpenSkills,
  onOpenUpload,
  onOpenModel,
  onOpenStandards,
  onExportCsv,
  onSignIn,
}: DashboardViewProps) {
  const [timeRange, setTimeRange] = useState<TimeRange>('all');
  const [breakdown, setBreakdown] = useState<BreakdownMode>('stage');

  const scopedResumes = useMemo(() => {
    if (timeRange === 'all') return resumes;
    const days = timeRange === '7d' ? 7 : 30;
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    return resumes.filter((r) => r.createdAtMs >= cutoff);
  }, [resumes, timeRange]);

  const metrics = useMemo(() => {
    const skillMap = new Map<string, { name: string; category: SkillCategory; count: number }>();
    const stageCounts: Record<ReviewStage, number> = {
      new: 0,
      reviewed: 0,
      shortlisted: 0,
      archived: 0,
    };
    const seniorityCounts = new Map<string, number>();
    const languageCounts: Record<DetectedLanguage, number> = {
      en: 0,
      es: 0,
      fr: 0,
      other: 0,
    };

    let totalYears = 0;
    let totalRoles = 0;
    let totalSkillMentions = 0;
    let draftCount = 0;

    for (const r of scopedResumes) {
      stageCounts[r.reviewStage] = (stageCounts[r.reviewStage] ?? 0) + 1;
      seniorityCounts.set(r.seniorityLevel, (seniorityCounts.get(r.seniorityLevel) ?? 0) + 1);
      languageCounts[r.sourceLanguage] = (languageCounts[r.sourceLanguage] ?? 0) + 1;
      totalYears += r.totalYearsExperience;
      totalRoles += r.experience.length;
      if (r.isLocalDraft) draftCount += 1;

      const seen = new Set<string>();
      for (const s of r.skills) {
        const key = s.name.trim().toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        totalSkillMentions += 1;
        const existing = skillMap.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          skillMap.set(key, { name: s.name, category: s.category, count: 1 });
        }
      }
    }

    const topSkills = Array.from(skillMap.values())
      .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.name.localeCompare(b.name)))
      .slice(0, 6);

    const total = scopedResumes.length;
    const shortlistPct = total > 0 ? Math.round((stageCounts.shortlisted / total) * 100) : 0;
    const avgYears = total > 0 ? totalYears / total : 0;
    const avgSkills = total > 0 ? (totalSkillMentions / total).toFixed(1) : '0';

    return {
      total,
      draftCount,
      stageCounts,
      seniorityCounts,
      languageCounts,
      shortlistPct,
      uniqueSkills: skillMap.size,
      avgSkills,
      avgYears,
      totalRoles,
      topSkills,
    };
  }, [scopedResumes]);

  const breakdownRows = useMemo(() => {
    if (breakdown === 'stage') {
      return REVIEW_STAGES.map((stage) => ({
        key: stage,
        label: REVIEW_STAGE_LABELS[stage],
        count: metrics.stageCounts[stage],
        accent: stage === 'shortlisted' ? ('gold' as const) : ('navy' as const),
        onClick: () => onOpenResumes(stage),
      }));
    }
    if (breakdown === 'seniority') {
      const populated = SENIORITY_LEVELS.map((level) => ({
        key: level,
        label: level,
        count: metrics.seniorityCounts.get(level) ?? 0,
        accent: 'navy' as const,
        onClick: undefined as (() => void) | undefined,
      })).filter((row) => row.count > 0 || metrics.total === 0);
      return (metrics.total === 0 ? populated.slice(0, 5) : populated).sort((a, b) =>
        b.count !== a.count ? b.count - a.count : 0
      );
    }
    const baseLangs: DetectedLanguage[] =
      metrics.languageCounts.other > 0 ? ['en', 'es', 'fr', 'other'] : ['en', 'es', 'fr'];
    return baseLangs.map((lang) => ({
      key: lang,
      label: LANGUAGE_LABELS[lang],
      count: metrics.languageCounts[lang],
      accent: 'navy' as const,
      onClick: undefined as (() => void) | undefined,
    }));
  }, [breakdown, metrics, onOpenResumes]);

  const maxBreakdownCount = useMemo(
    () => breakdownRows.reduce((max, row) => Math.max(max, row.count), 1),
    [breakdownRows]
  );

  const maxSkillCount = useMemo(
    () => metrics.topSkills.reduce((max, s) => Math.max(max, s.count), 1),
    [metrics.topSkills]
  );

  const recentResumes = useMemo(
    () => [...scopedResumes].sort((a, b) => b.createdAtMs - a.createdAtMs).slice(0, 6),
    [scopedResumes]
  );

  const recentActivity = useMemo(
    () => [...auditLogs].sort((a, b) => b.createdAtMs - a.createdAtMs).slice(0, 6),
    [auditLogs]
  );

  const activeReport = modelStatus?.activeReport ?? null;

  return (
    <div className="max-w-7xl mx-auto px-6 sm:px-8 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Dashboard</h1>
          <p className="mt-1 text-sm text-slate-600">
            Overview of parsed resumes, candidate stages, extracted skills, and classifier readiness.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {resumes.length > 0 && (
            <button
              type="button"
              onClick={onExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-stone-200 hover:bg-[#F7F4EE] rounded-md whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A]"
            >
              <Download className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
              Export CSV
            </button>
          )}
          <div
            role="tablist"
            aria-label="Dashboard time range"
            className="inline-flex items-center p-0.5 bg-[#EFECE6] border border-stone-200 rounded-md shrink-0"
          >
            {TIME_RANGE_OPTIONS.map((opt) => {
              const active = timeRange === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTimeRange(opt.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-sm whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#0F2A4A] ${
                    active
                      ? 'bg-white text-slate-900 font-semibold shadow-2xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {!isSignedIn && resumes.length > 0 && (
        <div className="px-4 py-3 bg-white/95 border border-stone-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-700">
          <span>
            You are viewing {metrics.draftCount} local session{' '}
            {metrics.draftCount === 1 ? 'draft' : 'drafts'}. Sign in to sync parsed profiles and
            translations to your cloud library.
          </span>
          <button
            type="button"
            onClick={onSignIn}
            className="font-semibold text-[#0F2A4A] hover:text-[#163B66] underline underline-offset-4 whitespace-nowrap self-start sm:self-auto"
          >
            Sign in
          </button>
        </div>
      )}

      <section
        aria-label="Key metrics"
        className="bg-[#ECE8E0] border border-stone-200 rounded-lg grid grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden"
      >
        <button
          type="button"
          onClick={() => onOpenResumes()}
          className="bg-white/95 px-5 py-4 text-left hover:bg-[#F7F4EE] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#0F2A4A]"
        >
          <p className="text-xs font-medium text-slate-600">Total resumes</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {loading && resumes.length === 0 ? '—' : metrics.total}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.stageCounts.new} awaiting review
          </p>
        </button>

        <button
          type="button"
          onClick={() => onOpenResumes('shortlisted')}
          className="bg-white/95 px-5 py-4 text-left hover:bg-[#F7F4EE] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#0F2A4A]"
        >
          <p className="text-xs font-medium text-slate-600">Shortlisted</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {loading && resumes.length === 0 ? '—' : metrics.stageCounts.shortlisted}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.total > 0 ? `${metrics.shortlistPct}% of candidates` : 'No candidates yet'}
          </p>
        </button>

        <button
          type="button"
          onClick={onOpenSkills}
          className="bg-white/95 px-5 py-4 text-left hover:bg-[#F7F4EE] transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#0F2A4A]"
        >
          <p className="text-xs font-medium text-slate-600">Unique skills</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {loading && resumes.length === 0 ? '—' : metrics.uniqueSkills}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.total > 0 ? `Avg ${metrics.avgSkills} per resume` : 'Extracted automatically'}
          </p>
        </button>

        <div className="bg-white/95 px-5 py-4">
          <p className="text-xs font-medium text-slate-600">Average experience</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {loading && resumes.length === 0
              ? '—'
              : metrics.total > 0
                ? formatYears(metrics.avgYears)
                : '0 yrs'}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.totalRoles} parsed {metrics.totalRoles === 1 ? 'role' : 'roles'}
          </p>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-7 bg-white/95 border border-stone-200 rounded-lg flex flex-col">
          <div className="px-5 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Candidate breakdown</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Distribution across{' '}
                {breakdown === 'stage'
                  ? 'review stages'
                  : breakdown === 'seniority'
                    ? 'seniority levels'
                    : 'source CV languages'}
              </p>
            </div>
            <div
              role="tablist"
              aria-label="Breakdown dimension"
              className="inline-flex items-center p-0.5 bg-[#ECE8E0] rounded-md shrink-0"
            >
              {BREAKDOWN_OPTIONS.map((opt) => {
                const active = breakdown === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setBreakdown(opt.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#0F2A4A] ${
                      active
                        ? 'bg-white text-slate-900 font-semibold shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="px-5 py-5 flex-1 flex flex-col justify-center space-y-4">
            {breakdownRows.map((row) => {
              const widthPct = metrics.total > 0 ? (row.count / maxBreakdownCount) * 100 : 0;
              const sharePct = metrics.total > 0 ? Math.round((row.count / metrics.total) * 100) : 0;
              const inner = (
                <>
                  <div className="flex items-center justify-between gap-3 text-xs mb-1.5">
                    <span className="font-medium text-slate-800 truncate">{row.label}</span>
                    <span className="font-mono tabular-nums text-slate-600 shrink-0">
                      {row.count} <span className="text-slate-400">· {sharePct}%</span>
                    </span>
                  </div>
                  <svg
                    viewBox="0 0 100 6"
                    preserveAspectRatio="none"
                    className="w-full h-2 rounded-xs overflow-hidden block"
                    aria-hidden="true"
                  >
                    <rect x="0" y="0" width="100" height="6" className="fill-[#E8E3DA]" />
                    <rect
                      x="0"
                      y="0"
                      width={widthPct > 0 ? Math.max(widthPct, 2) : 0}
                      height="6"
                      className={row.accent === 'gold' ? 'fill-[#B8860B]' : 'fill-[#0F2A4A]'}
                    />
                  </svg>
                </>
              );

              return row.onClick ? (
                <button
                  key={row.key}
                  type="button"
                  onClick={row.onClick}
                  className="w-full text-left group rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A]"
                >
                  {inner}
                </button>
              ) : (
                <div key={row.key}>{inner}</div>
              );
            })}
          </div>

          <div className="px-5 py-3 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="truncate tabular-nums">
              {activeReport
                ? `Classifier: ${activeReport.dataset.label} · Test ${(activeReport.testMetrics.accuracy * 100).toFixed(1)}% · ${activeReport.split.classCount} classes`
                : modelStatus?.isTraining
                  ? 'Classifier training in progress'
                  : 'Classifier: not trained yet'}
            </span>
            <button
              type="button"
              onClick={onOpenModel}
              className="inline-flex items-center gap-1 font-medium text-[#0F2A4A] hover:text-[#163B66] whitespace-nowrap shrink-0"
            >
              {activeReport ? 'View model' : 'Train model'}
              <ArrowRight className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
            </button>
          </div>
        </section>

        <section className="lg:col-span-5 bg-white/95 border border-stone-200 rounded-lg flex flex-col">
          <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Top skills</h2>
              <p className="text-xs text-slate-500 mt-0.5">Most frequent across parsed profiles</p>
            </div>
            <button
              type="button"
              onClick={onOpenSkills}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#0F2A4A] hover:text-[#163B66] whitespace-nowrap shrink-0"
            >
              View all
              <ArrowRight className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
            </button>
          </div>

          {metrics.topSkills.length === 0 ? (
            <div className="px-5 py-10 flex-1 flex flex-col items-center justify-center text-center">
              <p className="text-sm font-medium text-slate-800">No skills indexed yet</p>
              <p className="mt-1 text-xs text-slate-500 max-w-xs">
                Upload a resume to automatically extract and rank skills by candidate coverage.
              </p>
            </div>
          ) : (
            <div className="px-5 py-3 flex-1 divide-y divide-stone-200">
              {metrics.topSkills.map((skill) => {
                const ratio = (skill.count / maxSkillCount) * 100;
                return (
                  <button
                    key={skill.name.toLowerCase()}
                    type="button"
                    onClick={() => onFilterBySkill(skill.name)}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[#F7F4EE] -mx-2 px-2 rounded-sm transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#0F2A4A]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-900 truncate">{skill.name}</p>
                      <p className="text-xs text-slate-500 truncate">{skill.category}</p>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <svg
                        viewBox="0 0 100 6"
                        preserveAspectRatio="none"
                        className="w-16 h-1.5 rounded-xs overflow-hidden hidden sm:block"
                        aria-hidden="true"
                      >
                        <rect x="0" y="0" width="100" height="6" className="fill-[#E8E3DA]" />
                        <rect
                          x="0"
                          y="0"
                          width={Math.max(ratio, 8)}
                          height="6"
                          className="fill-[#0F2A4A]"
                        />
                      </svg>
                      <span className="font-mono text-xs tabular-nums text-slate-700 w-6 text-right">
                        {skill.count}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-8 bg-white/95 border border-stone-200 rounded-lg overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Recent resumes</h2>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {timeRange === 'all'
                  ? 'Latest parsed candidate profiles'
                  : `Showing profiles added in the last ${timeRange === '7d' ? '7' : '30'} days`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenResumes()}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#0F2A4A] hover:text-[#163B66] whitespace-nowrap shrink-0"
            >
              View library
              <ArrowRight className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
            </button>
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F6F3ED] border-b border-stone-200 text-xs font-medium text-slate-600">
                  <th className="py-2.5 pl-5 pr-3">Candidate</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Stage</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Experience</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Language</th>
                  <th className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">Added</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200 text-sm">
                {loading && resumes.length === 0 ? (
                  Array.from({ length: 4 }).map((_, idx) => (
                    <tr key={idx}>
                      <td className="py-3 pl-5 pr-3">
                        <div className="h-4 w-36 bg-[#ECE8E0] rounded-xs animate-pulse" />
                        <div className="mt-1.5 h-3 w-48 bg-[#F6F3ED] rounded-xs animate-pulse" />
                      </td>
                      <td className="py-3 px-3">
                        <div className="h-3.5 w-16 bg-[#ECE8E0] rounded-xs animate-pulse" />
                      </td>
                      <td className="py-3 px-3">
                        <div className="h-3.5 w-10 bg-[#ECE8E0] rounded-xs animate-pulse ml-auto" />
                      </td>
                      <td className="py-3 px-3">
                        <div className="h-3.5 w-8 bg-[#ECE8E0] rounded-xs animate-pulse" />
                      </td>
                      <td className="py-3 pl-3 pr-5">
                        <div className="h-3.5 w-20 bg-[#ECE8E0] rounded-xs animate-pulse ml-auto" />
                      </td>
                    </tr>
                  ))
                ) : recentResumes.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-12 text-center">
                      <p className="text-sm font-semibold text-slate-900">
                        {resumes.length === 0
                          ? 'No resumes uploaded yet'
                          : `No resumes added in the last ${timeRange === '7d' ? '7' : '30'} days`}
                      </p>
                      <p className="mt-1 text-xs text-slate-600 max-w-sm mx-auto">
                        {resumes.length === 0
                          ? 'Upload PDF, DOCX, RTF, HTML, ODF, or plain-text resumes to extract structured skills and experience.'
                          : 'Switch back to all time to see earlier profiles, or upload a new resume.'}
                      </p>
                      <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                        {resumes.length > 0 && timeRange !== 'all' && (
                          <button
                            type="button"
                            onClick={() => setTimeRange('all')}
                            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-stone-200 hover:bg-[#F7F4EE] rounded-md transition-colors duration-150 whitespace-nowrap"
                          >
                            Show all time
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={onOpenUpload}
                          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md transition-colors duration-150 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A]"
                        >
                          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                          Upload resume
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  recentResumes.map((r) => (
                    <tr
                      key={r.id}
                      tabIndex={0}
                      onClick={() => onOpenResume(r.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onOpenResume(r.id);
                        }
                      }}
                      className="hover:bg-[#F7F4EE] cursor-pointer transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#0F2A4A]"
                    >
                      <td className="py-3 pl-5 pr-3 max-w-[260px]">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {r.fullName}
                          {r.isLocalDraft && (
                            <span className="font-normal text-slate-500"> · Draft</span>
                          )}
                        </p>
                        <p className="text-xs text-slate-500 truncate mt-0.5">
                          {r.headline || r.sourceFileName}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-xs whitespace-nowrap">
                        <span className={STAGE_TEXT_COLORS[r.reviewStage]}>
                          {REVIEW_STAGE_LABELS[r.reviewStage]}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                        {formatYears(r.totalYearsExperience)}
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600 whitespace-nowrap">
                        {LANGUAGE_SHORT[r.sourceLanguage]}
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                        {formatShortDate(r.createdAtMs)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="lg:col-span-4 bg-white/95 border border-stone-200 rounded-lg flex flex-col">
          <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Recent activity</h2>
              <p className="text-xs text-slate-500 mt-0.5">Parsing, translation, and exports</p>
            </div>
            <button
              type="button"
              onClick={onOpenStandards}
              className="text-xs font-medium text-[#0F2A4A] hover:text-[#163B66] whitespace-nowrap shrink-0"
            >
              Audit log
            </button>
          </div>

          {recentActivity.length === 0 ? (
            <div className="px-5 py-10 flex-1 flex flex-col items-center justify-center text-center">
              <p className="text-sm font-medium text-slate-800">No activity recorded</p>
              <p className="mt-1 text-xs text-slate-500 max-w-xs">
                Uploads, translations, stage updates, and exports appear here as you work.
              </p>
            </div>
          ) : (
            <ul className="px-5 py-2 flex-1 divide-y divide-stone-200">
              {recentActivity.map((entry) => (
                <li key={entry.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">
                      {AUDIT_ACTION_LABELS[entry.action]}
                    </p>
                    <p className="text-xs text-slate-600 truncate mt-0.5">{entry.target}</p>
                  </div>
                  <span className="font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                    {formatActivityTime(entry.createdAtMs)}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <div className="px-5 py-3 border-t border-stone-200 flex items-center justify-between gap-2 text-xs text-slate-600">
            <span className="truncate">
              {PARSE_MODE_LABELS[settings.parseMode]} · OCR {settings.allowOcr ? 'on' : 'off'}
            </span>
            <button
              type="button"
              onClick={onOpenStandards}
              className="font-medium text-[#0F2A4A] hover:text-[#163B66] whitespace-nowrap shrink-0"
            >
              Settings
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
