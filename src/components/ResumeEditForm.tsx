import { useState, type FormEvent } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { RESUME_LIMITS, sanitizeParsedResume } from '../lib/validation';
import type {
  ParsedExperience,
  ParsedResumeData,
  ParsedSkill,
  ResumeRecord,
  SeniorityLevel,
  SkillCategory,
} from '../types/resume';
import { SENIORITY_LEVELS, SKILL_CATEGORIES } from '../types/resume';

interface ResumeEditFormProps {
  resume: ResumeRecord;
  saving: boolean;
  onSave: (updated: ParsedResumeData) => Promise<void>;
  onCancel: () => void;
}

export function ResumeEditForm({ resume, saving, onSave, onCancel }: ResumeEditFormProps) {
  const [fullName, setFullName] = useState(resume.fullName);
  const [headline, setHeadline] = useState(resume.headline);
  const [email, setEmail] = useState(resume.email);
  const [phone, setPhone] = useState(resume.phone);
  const [location, setLocation] = useState(resume.location);
  const [linksText, setLinksText] = useState(resume.links.join('\n'));
  const [totalYears, setTotalYears] = useState(String(resume.totalYearsExperience));
  const [seniority, setSeniority] = useState<SeniorityLevel>(resume.seniorityLevel);
  const [summary, setSummary] = useState(resume.summary);
  const [skills, setSkills] = useState<ParsedSkill[]>(() => resume.skills.map((s) => ({ ...s })));
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillCategory, setNewSkillCategory] = useState<SkillCategory>('Technical');
  const [newSkillYears, setNewSkillYears] = useState('');
  const [experience, setExperience] = useState<ParsedExperience[]>(() =>
    resume.experience.map((e) => ({ ...e, highlights: [...e.highlights] }))
  );
  const [certificationsText, setCertificationsText] = useState(resume.certifications.join(', '));
  const [languagesText, setLanguagesText] = useState(resume.spokenLanguages.join(', '));
  const [error, setError] = useState('');

  const handleAddSkill = () => {
    const trimmed = newSkillName.trim();
    if (!trimmed) return;
    if (skills.length >= RESUME_LIMITS.maxSkills) {
      setError(`You can store up to ${RESUME_LIMITS.maxSkills} skills per resume.`);
      return;
    }
    if (skills.some((s) => s.name.toLowerCase() === trimmed.toLowerCase())) {
      setNewSkillName('');
      return;
    }
    setSkills((prev) => [
      ...prev,
      {
        name: trimmed.slice(0, RESUME_LIMITS.maxSkillName),
        category: newSkillCategory,
        yearsMentioned: Number(newSkillYears) > 0 ? Number(newSkillYears) : 0,
      },
    ]);
    setNewSkillName('');
    setNewSkillYears('');
    setError('');
  };

  const handleRemoveSkill = (index: number) => {
    setSkills((prev) => prev.filter((_, i) => i !== index));
  };

  const handleUpdateExperience = (index: number, patch: Partial<ParsedExperience>) => {
    setExperience((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  const handleAddExperience = () => {
    if (experience.length >= RESUME_LIMITS.maxExperience) return;
    setExperience((prev) => [
      ...prev,
      {
        company: '',
        role: '',
        location: '',
        startDate: '',
        endDate: '',
        isCurrent: false,
        durationMonths: 0,
        highlights: [],
      },
    ]);
  };

  const handleRemoveExperience = (index: number) => {
    setExperience((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      setError('Candidate name is required.');
      return;
    }
    setError('');
    const sanitized = sanitizeParsedResume({
      fullName,
      headline,
      email,
      phone,
      location,
      links: linksText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
      summary,
      totalYearsExperience: Number(totalYears),
      seniorityLevel: seniority,
      skills,
      experience,
      education: resume.education,
      certifications: certificationsText
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean),
      spokenLanguages: languagesText
        .split(',')
        .map((l) => l.trim())
        .filter(Boolean),
      sourceLanguage: resume.sourceLanguage,
      contentLanguage: resume.contentLanguage,
    });

    try {
      await onSave(sanitized);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save changes.');
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-8 pt-6">
      {error && (
        <div role="alert" className="px-4 py-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
          {error}
        </div>
      )}

      <section className="space-y-4">
        <h2 className="text-base font-bold text-slate-900">Candidate details</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label htmlFor="edit-name" className="block text-xs font-semibold text-slate-700 mb-1">
              Full name
            </label>
            <input
              id="edit-name"
              type="text"
              required
              maxLength={RESUME_LIMITS.maxFullName}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
            />
          </div>
          <div>
            <label htmlFor="edit-headline" className="block text-xs font-semibold text-slate-700 mb-1">
              Headline
            </label>
            <input
              id="edit-headline"
              type="text"
              maxLength={RESUME_LIMITS.maxHeadline}
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              className="w-full px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
            />
          </div>
          <div>
            <label htmlFor="edit-location" className="block text-xs font-semibold text-slate-700 mb-1">
              Location
            </label>
            <input
              id="edit-location"
              type="text"
              maxLength={RESUME_LIMITS.maxLocation}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="w-full px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
            />
          </div>
          <div>
            <label htmlFor="edit-email" className="block text-xs font-semibold text-slate-700 mb-1">
              Email
            </label>
            <input
              id="edit-email"
              type="email"
              maxLength={RESUME_LIMITS.maxEmail}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
            />
          </div>
          <div>
            <label htmlFor="edit-phone" className="block text-xs font-semibold text-slate-700 mb-1">
              Phone
            </label>
            <input
              id="edit-phone"
              type="text"
              maxLength={RESUME_LIMITS.maxPhone}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="edit-years" className="block text-xs font-semibold text-slate-700 mb-1">
                Total years
              </label>
              <input
                id="edit-years"
                type="number"
                step="0.5"
                min={0}
                max={RESUME_LIMITS.maxYearsExperience}
                value={totalYears}
                onChange={(e) => setTotalYears(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
              />
            </div>
            <div>
              <label htmlFor="edit-seniority" className="block text-xs font-semibold text-slate-700 mb-1">
                Seniority
              </label>
              <select
                id="edit-seniority"
                value={seniority}
                onChange={(e) => setSeniority(e.target.value as SeniorityLevel)}
                className="w-full px-2.5 py-2 text-sm text-slate-900 border border-gray-300 rounded-md bg-gray-200 focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
              >
                {SENIORITY_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div>
            <label htmlFor="edit-summary" className="block text-xs font-semibold text-slate-700 mb-1">
              Summary
            </label>
            <textarea
              id="edit-summary"
              rows={4}
              maxLength={RESUME_LIMITS.maxSummary}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="w-full px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md leading-relaxed focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
            />
          </div>
          <div>
            <label htmlFor="edit-links" className="block text-xs font-semibold text-slate-700 mb-1">
              Links (one URL per line, up to 5)
            </label>
            <textarea
              id="edit-links"
              rows={4}
              value={linksText}
              onChange={(e) => setLinksText(e.target.value)}
              placeholder="https://github.com/username"
              className="w-full px-3 py-2 text-sm font-mono text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md leading-relaxed focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
            />
          </div>
        </div>
      </section>

      <section className="space-y-4 pt-6 border-t border-stone-200">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">
            Skills <span className="font-mono text-xs font-normal text-slate-500 tabular-nums">({skills.length}/{RESUME_LIMITS.maxSkills})</span>
          </h2>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[180px] max-w-xs">
            <label htmlFor="add-skill-name" className="block text-xs font-semibold text-slate-700 mb-1">
              Add skill
            </label>
            <input
              id="add-skill-name"
              type="text"
              value={newSkillName}
              onChange={(e) => setNewSkillName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddSkill();
                }
              }}
              placeholder="e.g. Kubernetes"
              maxLength={RESUME_LIMITS.maxSkillName}
              className="w-full px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
            />
          </div>
          <div>
            <label htmlFor="add-skill-cat" className="block text-xs font-semibold text-slate-700 mb-1">
              Category
            </label>
            <select
              id="add-skill-cat"
              value={newSkillCategory}
              onChange={(e) => setNewSkillCategory(e.target.value as SkillCategory)}
              className="px-3 py-2 text-sm text-slate-900 border border-gray-300 rounded-md bg-gray-200 focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
            >
              {SKILL_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="w-24">
            <label htmlFor="add-skill-yrs" className="block text-xs font-semibold text-slate-700 mb-1">
              Years
            </label>
            <input
              id="add-skill-yrs"
              type="number"
              min={0}
              max={RESUME_LIMITS.maxSkillYears}
              step="0.5"
              value={newSkillYears}
              onChange={(e) => setNewSkillYears(e.target.value)}
              placeholder="0"
              className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
            />
          </div>
          <button
            type="button"
            onClick={handleAddSkill}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-900 bg-white border border-stone-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
            Add
          </button>
        </div>

        {skills.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 divide-y sm:divide-y-0 border-t border-b border-stone-200 py-2">
            {skills.map((skill, idx) => (
              <div
                key={`${skill.name}-${idx}`}
                className="flex items-center justify-between gap-2 py-2 text-sm"
              >
                <div className="min-w-0 truncate">
                  <span className="font-medium text-slate-900">{skill.name}</span>
                  <span className="text-xs text-slate-500"> · {skill.category}</span>
                  {skill.yearsMentioned > 0 && (
                    <span className="text-xs font-mono tabular-nums text-slate-500">
                      {' '}
                      · {skill.yearsMentioned}y
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveSkill(idx)}
                  aria-label={`Remove ${skill.name}`}
                  className="p-1 text-slate-400 hover:text-red-700 rounded-sm shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-4 pt-6 border-t border-stone-200">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-base font-bold text-slate-900">Experience</h2>
          {experience.length < RESUME_LIMITS.maxExperience && (
            <button
              type="button"
              onClick={handleAddExperience}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F2A4A] hover:text-[#163B66] whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add role
            </button>
          )}
        </div>

        <div className="divide-y divide-stone-200 border-t border-b border-stone-200">
          {experience.map((exp, idx) => (
            <div key={idx} className="py-5 space-y-3">
              <div className="flex items-center justify-between gap-4">
                <span className="text-xs font-semibold text-slate-500 tabular-nums">
                  Role {idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => handleRemoveExperience(idx)}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-red-700"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Remove
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <input
                  type="text"
                  value={exp.role}
                  onChange={(e) => handleUpdateExperience(idx, { role: e.target.value })}
                  placeholder="Job title"
                  aria-label={`Role ${idx + 1} title`}
                  maxLength={RESUME_LIMITS.maxRole}
                  className="px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                />
                <input
                  type="text"
                  value={exp.company}
                  onChange={(e) => handleUpdateExperience(idx, { company: e.target.value })}
                  placeholder="Company"
                  aria-label={`Role ${idx + 1} company`}
                  maxLength={RESUME_LIMITS.maxCompany}
                  className="px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                />
                <input
                  type="text"
                  value={exp.startDate}
                  onChange={(e) => handleUpdateExperience(idx, { startDate: e.target.value })}
                  placeholder="Start (e.g. Mar 2022)"
                  aria-label={`Role ${idx + 1} start date`}
                  maxLength={RESUME_LIMITS.maxDateStr}
                  className="px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                />
                <input
                  type="text"
                  value={exp.endDate}
                  onChange={(e) =>
                    handleUpdateExperience(idx, {
                      endDate: e.target.value,
                      isCurrent: e.target.value.trim().toLowerCase() === 'present',
                    })
                  }
                  placeholder="End (e.g. Present)"
                  aria-label={`Role ${idx + 1} end date`}
                  maxLength={RESUME_LIMITS.maxDateStr}
                  className="px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
                />
              </div>
              <textarea
                rows={3}
                value={exp.highlights.join('\n')}
                onChange={(e) =>
                  handleUpdateExperience(idx, {
                    highlights: e.target.value
                      .split('\n')
                      .slice(0, RESUME_LIMITS.maxHighlights),
                  })
                }
                placeholder="Key highlights (one per line)"
                aria-label={`Role ${idx + 1} highlights`}
                className="w-full px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md leading-relaxed focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
              />
            </div>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
        <div>
          <label htmlFor="edit-certs" className="block text-xs font-semibold text-slate-700 mb-1">
            Certifications (comma-separated)
          </label>
          <input
            id="edit-certs"
            type="text"
            value={certificationsText}
            onChange={(e) => setCertificationsText(e.target.value)}
            className="w-full px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
          />
        </div>
        <div>
          <label htmlFor="edit-langs" className="block text-xs font-semibold text-slate-700 mb-1">
            Spoken languages (comma-separated)
          </label>
          <input
            id="edit-langs"
            type="text"
            value={languagesText}
            onChange={(e) => setLanguagesText(e.target.value)}
            className="w-full px-3 py-2 text-sm text-slate-900 placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-md focus:outline-none focus:bg-gray-100 focus:border-[#B8860B]"
          />
        </div>
      </section>

      <div className="flex items-center justify-end gap-3 pt-4 border-t border-stone-200">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-stone-200 hover:bg-slate-50 rounded-md disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2 text-sm font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save changes'}
        </button>
      </div>
    </form>
  );
}
