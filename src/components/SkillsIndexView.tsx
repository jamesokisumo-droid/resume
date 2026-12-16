import { useMemo, useState } from 'react';
import { Search, Upload, X } from 'lucide-react';
import { formatYears } from '../lib/format';
import type { AggregatedSkill, ResumeRecord, SkillCategory } from '../types/resume';
import { SKILL_CATEGORIES } from '../types/resume';

interface SkillsIndexViewProps {
  resumes: ResumeRecord[];
  onFilterBySkill: (skillName: string) => void;
  onOpenResume: (id: string) => void;
  onGoToUpload: () => void;
}

type SkillSort = 'count' | 'experience' | 'name';

export function SkillsIndexView({
  resumes,
  onFilterBySkill,
  onOpenResume,
  onGoToUpload,
}: SkillsIndexViewProps) {
  const [queryText, setQueryText] = useState('');
  const [category, setCategory] = useState<'all' | SkillCategory>('all');
  const [sortBy, setSortBy] = useState<SkillSort>('count');

  const aggregated = useMemo<AggregatedSkill[]>(() => {
    const map = new Map<
      string,
      {
        name: string;
        category: SkillCategory;
        yearsSum: number;
        candidates: { id: string; fullName: string }[];
      }
    >();

    for (const r of resumes) {
      const seenInResume = new Set<string>();
      for (const s of r.skills) {
        const key = s.name.trim().toLowerCase();
        if (!key || seenInResume.has(key)) continue;
        seenInResume.add(key);
        const existing = map.get(key);
        if (existing) {
          existing.yearsSum += r.totalYearsExperience;
          existing.candidates.push({ id: r.id, fullName: r.fullName });
        } else {
          map.set(key, {
            name: s.name,
            category: s.category,
            yearsSum: r.totalYearsExperience,
            candidates: [{ id: r.id, fullName: r.fullName }],
          });
        }
      }
    }

    return Array.from(map.entries()).map(([key, v]) => ({
      key,
      name: v.name,
      category: v.category,
      count: v.candidates.length,
      avgYearsExperience: v.candidates.length > 0 ? v.yearsSum / v.candidates.length : 0,
      candidates: v.candidates,
    }));
  }, [resumes]);

  const maxCount = useMemo(
    () => aggregated.reduce((max, item) => Math.max(max, item.count), 1),
    [aggregated]
  );

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    const list = aggregated.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (q && !item.key.includes(q)) return false;
      return true;
    });
    list.sort((a, b) => {
      if (sortBy === 'experience') return b.avgYearsExperience - a.avgYearsExperience;
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [aggregated, queryText, category, sortBy]);

  return (
    <div className="max-w-7xl mx-auto px-6 sm:px-8 py-8 space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Skills index</h1>
        <p className="mt-1 text-sm text-slate-600 tabular-nums">
          {aggregated.length} unique {aggregated.length === 1 ? 'skill' : 'skills'} extracted across{' '}
          {resumes.length} {resumes.length === 1 ? 'resume' : 'resumes'}. Select a skill to filter
          candidates.
        </p>
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search
              className="w-4 h-4 text-[#966C08] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Filter skills..."
              aria-label="Filter skills"
              className="w-full pl-9 pr-8 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] focus-visible:ring-2 focus-visible:ring-[#D4AF37]/25"
            />
            {queryText && (
              <button
                type="button"
                onClick={() => setQueryText('')}
                aria-label="Clear skill search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-600 hover:text-slate-900"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Filter by skill category"
            className="inline-flex items-center gap-1 p-1 bg-[#EFECE6] rounded-md overflow-x-auto max-w-full"
          >
            <button
              type="button"
              onClick={() => setCategory('all')}
              className={`px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap shrink-0 transition-colors duration-150 ${
                category === 'all'
                  ? 'bg-white text-slate-900 border border-stone-200'
                  : 'text-slate-600 hover:text-slate-900 border border-transparent'
              }`}
            >
              All
            </button>
            {SKILL_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap shrink-0 transition-colors duration-150 ${
                  category === cat
                    ? 'bg-white text-slate-900 border border-stone-200'
                    : 'text-slate-600 hover:text-slate-900 border border-transparent'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <select
          aria-label="Sort skills"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SkillSort)}
          className="self-start lg:self-auto px-3 py-2 text-xs font-medium text-slate-900 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
        >
          <option value="count">Most candidates</option>
          <option value="experience">Highest avg. experience</option>
          <option value="name">Name A–Z</option>
        </select>
      </div>

      <div className="overflow-x-auto border-t border-b border-stone-200">
        <table className="w-full text-left border-collapse min-w-[680px]">
          <thead>
            <tr className="border-b border-stone-200 bg-[#F2EFE9] text-xs text-slate-600">
              <th className="py-2.5 pl-3 pr-4 font-semibold">Skill</th>
              <th className="py-2.5 px-4 font-semibold">Category</th>
              <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">Candidates</th>
              <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">
                Avg. candidate exp.
              </th>
              <th className="py-2.5 pl-4 pr-3 font-semibold">Matches</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/80 text-sm">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-16 px-4 text-center">
                  <p className="text-sm font-semibold text-slate-900">
                    {aggregated.length === 0 ? 'No skills indexed yet' : 'No matching skills'}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {aggregated.length === 0
                      ? 'Skills are automatically indexed as soon as you parse a resume.'
                      : 'Try clearing the search input or switching category.'}
                  </p>
                  {aggregated.length === 0 && (
                    <button
                      type="button"
                      onClick={onGoToUpload}
                      className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md transition-colors duration-150"
                    >
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      Upload a resume
                    </button>
                  )}
                </td>
              </tr>
            ) : (
              filtered.map((item) => {
                const ratio = Math.max(8, Math.round((item.count / maxCount) * 100));
                const preview = item.candidates.slice(0, 3);
                const extra = item.candidates.length - preview.length;
                return (
                  <tr
                    key={item.key}
                    className="hover:bg-[#F5F2EC]/80 transition-colors duration-100"
                  >
                    <td className="py-3 pl-3 pr-4">
                      <button
                        type="button"
                        onClick={() => onFilterBySkill(item.name)}
                        className="font-semibold text-slate-900 hover:text-[#0F2A4A] text-left focus-visible:outline-2 focus-visible:outline-[#0F2A4A] rounded-sm"
                      >
                        {item.name}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                      {item.category}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="flex items-center justify-end gap-3">
                        <svg
                          viewBox="0 0 100 6"
                          preserveAspectRatio="none"
                          aria-hidden="true"
                          className="w-20 h-1.5 hidden sm:block shrink-0"
                        >
                          <rect x="0" y="0" width="100" height="6" rx="1" className="fill-[#E8E3DA]" />
                          <rect x="0" y="0" width={ratio} height="6" rx="1" className="fill-[#0F2A4A]" />
                        </svg>
                        <span className="font-mono text-xs tabular-nums text-slate-900 w-6 text-right">
                          {item.count}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                      {formatYears(item.avgYearsExperience)}
                    </td>
                    <td className="py-3 pl-4 pr-3 text-xs text-slate-600">
                      <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        {preview.map((c, idx) => (
                          <span key={c.id} className="inline-flex items-center gap-1.5">
                            {idx > 0 && <span aria-hidden="true">·</span>}
                            <button
                              type="button"
                              onClick={() => onOpenResume(c.id)}
                              className="hover:text-[#0F2A4A] hover:underline underline-offset-2"
                            >
                              {c.fullName}
                            </button>
                          </span>
                        ))}
                        {extra > 0 && (
                          <span className="text-slate-400 tabular-nums">+{extra}</span>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
