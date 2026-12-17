import type {
  AtsExportFormat,
  AuditLogEntry,
} from '../types/pipeline';
import {
  AUDIT_ACTION_LABELS,
  INGESTION_CHANNEL_LABELS,
} from '../types/pipeline';
import type {
  DetectedLanguage,
  ResumeRecord,
  ResumeTranslation,
  ReviewStage,
  SupportedLanguage,
} from '../types/resume';
import { REVIEW_STAGE_LABELS } from '../types/resume';
import { formatDateRange } from './format';

export const RESUME_SECTION_LABELS: Record<
  SupportedLanguage,
  {
    summary: string;
    experience: string;
    education: string;
    skills: string;
    certifications: string;
    languages: string;
    roleFallback: string;
    companyFallback: string;
    institutionFallback: string;
  }
> = {
  en: {
    summary: 'Summary',
    experience: 'Experience',
    education: 'Education',
    skills: 'Skills',
    certifications: 'Certifications',
    languages: 'Languages',
    roleFallback: 'Role not specified',
    companyFallback: 'Company not specified',
    institutionFallback: 'Institution not specified',
  },
  fr: {
    summary: 'Résumé',
    experience: 'Expérience professionnelle',
    education: 'Formation',
    skills: 'Compétences',
    certifications: 'Certifications',
    languages: 'Langues',
    roleFallback: 'Poste non précisé',
    companyFallback: 'Entreprise non précisée',
    institutionFallback: 'Établissement non précisé',
  },
  es: {
    summary: 'Resumen',
    experience: 'Experiencia laboral',
    education: 'Educación',
    skills: 'Habilidades',
    certifications: 'Certificaciones',
    languages: 'Idiomas',
    roleFallback: 'Puesto no especificado',
    companyFallback: 'Empresa no especificada',
    institutionFallback: 'Institución no especificada',
  },
};

export function getSectionLabels(lang: DetectedLanguage) {
  if (lang === 'fr' || lang === 'es' || lang === 'en') {
    return RESUME_SECTION_LABELS[lang];
  }
  return RESUME_SECTION_LABELS.en;
}

export function applyTranslationToResume(
  resume: ResumeRecord,
  targetLanguage: DetectedLanguage,
  translations?: Partial<Record<SupportedLanguage, ResumeTranslation>>
): ResumeRecord {
  if (targetLanguage === resume.contentLanguage || targetLanguage === 'other') {
    return resume;
  }
  const cached = translations?.[targetLanguage];
  if (!cached) return resume;
  return {
    ...resume,
    headline: cached.headline,
    location: cached.location,
    summary: cached.summary,
    skills: cached.skills,
    skillNames: cached.skillNames,
    experience: cached.experience,
    education: cached.education,
    certifications: cached.certifications,
    spokenLanguages: cached.spokenLanguages,
    contentLanguage: cached.language,
  };
}

function toExportObject(resume: ResumeRecord) {
  return {
    id: resume.id,
    fullName: resume.fullName,
    headline: resume.headline,
    email: resume.email,
    phone: resume.phone,
    location: resume.location,
    links: resume.links,
    summary: resume.summary,
    totalYearsExperience: resume.totalYearsExperience,
    seniorityLevel: resume.seniorityLevel,
    skills: resume.skills,
    experience: resume.experience,
    education: resume.education,
    certifications: resume.certifications,
    spokenLanguages: resume.spokenLanguages,
    reviewStage: resume.reviewStage,
    notes: resume.notes,
    sourceLanguage: resume.sourceLanguage,
    contentLanguage: resume.contentLanguage,
    source: {
      fileName: resume.sourceFileName,
      mimeType: resume.sourceMimeType,
      fileSize: resume.sourceFileSize,
    },
    parsedAt: new Date(resume.createdAtMs).toISOString(),
  };
}

export function formatResumeJson(resume: ResumeRecord): string {
  return JSON.stringify(toExportObject(resume), null, 2);
}

const LEVER_STAGE_MAP: Record<ReviewStage, string> = {
  new: 'New Applicant',
  reviewed: 'Reached Out',
  shortlisted: 'On-site',
  archived: 'Archived',
};

function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const trimmed = fullName.trim();
  if (!trimmed) return { firstName: '', lastName: '' };
  const idx = trimmed.search(/\s+/);
  if (idx === -1) return { firstName: trimmed, lastName: '' };
  return {
    firstName: trimmed.slice(0, idx),
    lastName: trimmed.slice(idx).trim(),
  };
}

function inferGreenhouseWebsiteType(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('linkedin.')) return 'linkedin';
    if (host.includes('github.')) return 'portfolio';
    if (host.includes('gitlab.') || host.includes('behance.') || host.includes('dribbble.')) {
      return 'portfolio';
    }
    return 'personal';
  } catch {
    return 'personal';
  }
}

function inferProfileNetwork(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    if (host.includes('linkedin.')) return 'LinkedIn';
    if (host.includes('github.')) return 'GitHub';
    if (host.includes('gitlab.')) return 'GitLab';
    if (host.includes('x.com') || host.includes('twitter.')) return 'X';
    const base = host.split('.')[0] || 'Website';
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return 'Website';
  }
}

export function mapResumeToAtsObject(
  resume: ResumeRecord,
  format: AtsExportFormat
): Record<string, unknown> {
  if (format === 'docket') {
    return toExportObject(resume);
  }

  if (format === 'lever') {
    return {
      name: resume.fullName,
      headline: resume.headline,
      emails: resume.email ? [resume.email] : [],
      phones: resume.phone ? [{ value: resume.phone, type: 'other' }] : [],
      location: resume.location,
      links: resume.links,
      tags: resume.skills.slice(0, 20).map((s) => s.name),
      origin_company: resume.experience[0]?.company ?? '',
      stage: LEVER_STAGE_MAP[resume.reviewStage],
      notes: resume.notes,
    };
  }

  if (format === 'greenhouse') {
    const { firstName, lastName } = splitFullName(resume.fullName);
    return {
      first_name: firstName,
      last_name: lastName,
      title: resume.headline,
      company: resume.experience[0]?.company ?? '',
      email_addresses: resume.email ? [{ value: resume.email, type: 'personal' }] : [],
      phone_numbers: resume.phone ? [{ value: resume.phone, type: 'mobile' }] : [],
      addresses: resume.location ? [{ value: resume.location, type: 'home' }] : [],
      website_addresses: resume.links.map((value) => ({
        value,
        type: inferGreenhouseWebsiteType(value),
      })),
      tags: resume.skills.map((s) => s.name),
      status: resume.reviewStage === 'archived' ? 'rejected' : 'active',
      educations: resume.education.map((edu) => ({
        school_name: edu.institution,
        degree: edu.degree,
        discipline: edu.field,
        end_date: edu.graduationDate,
      })),
    };
  }

  // JSON Resume v1.0
  const skillsByCategory = new Map<string, string[]>();
  for (const skill of resume.skills) {
    const list = skillsByCategory.get(skill.category) ?? [];
    list.push(skill.name);
    skillsByCategory.set(skill.category, list);
  }
  return {
    $schema: 'https://raw.githubusercontent.com/jsonresume/resume-schema/v1.0.0/schema.json',
    basics: {
      name: resume.fullName,
      label: resume.headline,
      email: resume.email,
      phone: resume.phone,
      summary: resume.summary,
      location: {
        address: resume.location,
      },
      profiles: resume.links.map((url) => ({
        network: inferProfileNetwork(url),
        url,
      })),
    },
    work: resume.experience.map((exp) => ({
      name: exp.company,
      position: exp.role,
      startDate: exp.startDate,
      endDate: exp.isCurrent ? '' : exp.endDate,
      highlights: exp.highlights,
    })),
    education: resume.education.map((edu) => ({
      institution: edu.institution,
      area: edu.field,
      studyType: edu.degree,
      endDate: edu.graduationDate,
    })),
    skills: Array.from(skillsByCategory.entries()).map(([name, keywords]) => ({
      name,
      keywords,
    })),
    certificates: resume.certifications.map((name) => ({ name })),
    languages: resume.spokenLanguages.map((language) => ({ language })),
  };
}

export function formatResumeForAts(resume: ResumeRecord, format: AtsExportFormat): string {
  return JSON.stringify(mapResumeToAtsObject(resume, format), null, 2);
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName || 'download';
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function triggerDownload(content: string, fileName: string, mimeType: string) {
  downloadBlob(new Blob([content], { type: mimeType }), fileName);
}

function safeSlug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'resume'
  );
}

function languageFileSuffix(resume: ResumeRecord, activeLanguage?: string): string {
  if (activeLanguage && activeLanguage !== 'other') {
    return `-${activeLanguage}`;
  }
  if (resume.contentLanguage && resume.contentLanguage !== 'other') {
    return `-${resume.contentLanguage}`;
  }
  return '';
}

function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHref(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function formatResumePlainText(resume: ResumeRecord): string {
  const labels = getSectionLabels(resume.contentLanguage);
  const lines: string[] = [];

  lines.push(resume.fullName || 'Candidate');
  if (resume.headline) lines.push(resume.headline);

  const contact = [resume.location, resume.email, resume.phone].filter(Boolean);
  if (contact.length > 0) lines.push(contact.join(' | '));
  if (resume.links.length > 0) lines.push(resume.links.join(' | '));

  if (resume.summary) {
    lines.push('', labels.summary.toUpperCase(), '-'.repeat(labels.summary.length), resume.summary);
  }

  if (resume.experience.length > 0) {
    lines.push('', labels.experience.toUpperCase(), '-'.repeat(labels.experience.length));
    for (const exp of resume.experience) {
      const dates = formatDateRange(exp.startDate, exp.endDate, exp.isCurrent);
      const role = exp.role || labels.roleFallback;
      const company = [exp.company || labels.companyFallback, exp.location].filter(Boolean).join(', ');
      lines.push('', `${role} — ${company}${dates ? ` (${dates})` : ''}`);
      for (const bullet of exp.highlights) {
        lines.push(`  • ${bullet}`);
      }
    }
  }

  if (resume.education.length > 0) {
    lines.push('', labels.education.toUpperCase(), '-'.repeat(labels.education.length));
    for (const edu of resume.education) {
      const detail = [edu.degree, edu.field].filter(Boolean).join(' — ');
      const inst = edu.institution || labels.institutionFallback;
      const date = edu.graduationDate ? ` (${edu.graduationDate})` : '';
      lines.push(`${inst}${detail ? ` — ${detail}` : ''}${date}`);
    }
  }

  if (resume.skills.length > 0) {
    lines.push('', labels.skills.toUpperCase(), '-'.repeat(labels.skills.length));
    lines.push(resume.skills.map((s) => s.name).join(', '));
  }

  if (resume.certifications.length > 0) {
    lines.push('', labels.certifications.toUpperCase(), '-'.repeat(labels.certifications.length));
    for (const cert of resume.certifications) {
      lines.push(`  • ${cert}`);
    }
  }

  if (resume.spokenLanguages.length > 0) {
    lines.push('', labels.languages.toUpperCase(), '-'.repeat(labels.languages.length));
    lines.push(resume.spokenLanguages.join(', '));
  }

  return lines.join('\n').trim() + '\n';
}

export function formatResumeDocumentHtml(resume: ResumeRecord): string {
  const langAttr =
    resume.contentLanguage === 'fr' || resume.contentLanguage === 'es' || resume.contentLanguage === 'en'
      ? resume.contentLanguage
      : 'en';
  const labels = getSectionLabels(resume.contentLanguage);
  const contact = [resume.location, resume.email, resume.phone].filter(Boolean).map(escapeHtml).join(' · ');
  const linksHtml = resume.links
    .map((raw) => {
      const href = safeHref(raw);
      if (!href) return '';
      const text = escapeHtml(raw.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, ''));
      return `<a href="${escapeHtml(href)}">${text}</a>`;
    })
    .filter(Boolean)
    .join(' · ');

  const expHtml = resume.experience
    .map((exp) => {
      const dates = escapeHtml(formatDateRange(exp.startDate, exp.endDate, exp.isCurrent));
      const role = escapeHtml(exp.role || labels.roleFallback);
      const company = escapeHtml(
        [exp.company || labels.companyFallback, exp.location].filter(Boolean).join(' · ')
      );
      const bullets =
        exp.highlights.length > 0
          ? `<ul>${exp.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>`
          : '';
      return `<article class="entry"><div class="entry-head"><div><h3>${role}</h3><p class="sub">${company}</p></div>${dates ? `<span class="date">${dates}</span>` : ''}</div>${bullets}</article>`;
    })
    .join('');

  const eduHtml = resume.education
    .map((edu) => {
      const inst = escapeHtml(edu.institution || labels.institutionFallback);
      const detail = escapeHtml([edu.degree, edu.field].filter(Boolean).join(' · '));
      const date = edu.graduationDate ? `<span class="date">${escapeHtml(edu.graduationDate)}</span>` : '';
      return `<div class="entry-head edu"><div><strong>${inst}</strong>${detail ? `<p class="sub">${detail}</p>` : ''}</div>${date}</div>`;
    })
    .join('');

  const skillsHtml = escapeHtml(resume.skills.map((s) => s.name).join(' · '));
  const certsHtml = resume.certifications.map((c) => `<li>${escapeHtml(c)}</li>`).join('');
  const langsHtml = escapeHtml(resume.spokenLanguages.join(' · '));

  return `<!doctype html>
<html lang="${langAttr}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(resume.fullName || 'Resume')}</title>
<style>
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #0f172a; background: #ffffff; max-width: 780px; margin: 40px auto; padding: 0 28px; line-height: 1.55; }
  header { border-bottom: 1px solid #cbd5e1; padding-bottom: 16px; margin-bottom: 24px; }
  h1 { font-size: 26px; margin: 0 0 4px; color: #0f2a4a; }
  .headline { font-size: 15px; color: #475569; margin: 0 0 8px; }
  .meta { font-size: 12.5px; color: #475569; margin: 0; }
  .meta a { color: #0f2a4a; text-decoration: none; }
  section { margin-bottom: 22px; }
  h2 { font-size: 13px; letter-spacing: 0.06em; text-transform: uppercase; color: #0f2a4a; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; margin: 0 0 12px; }
  h3 { font-size: 14.5px; margin: 0; color: #0f172a; }
  .sub { font-size: 13px; color: #475569; margin: 2px 0 0; }
  .entry { margin-bottom: 16px; }
  .entry-head { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; }
  .edu { margin-bottom: 10px; }
  .date { font-size: 12px; color: #64748b; white-space: nowrap; }
  ul { margin: 6px 0 0 18px; padding: 0; font-size: 13.5px; color: #1e293b; }
  li { margin-bottom: 4px; }
  p.body { font-size: 13.5px; color: #1e293b; margin: 0; }
  @media print { body { margin: 0; max-width: none; padding: 16px 24px; } }
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(resume.fullName || 'Candidate')}</h1>
  ${resume.headline ? `<p class="headline">${escapeHtml(resume.headline)}</p>` : ''}
  ${contact ? `<p class="meta">${contact}</p>` : ''}
  ${linksHtml ? `<p class="meta">${linksHtml}</p>` : ''}
</header>
${resume.summary ? `<section><h2>${escapeHtml(labels.summary)}</h2><p class="body">${escapeHtml(resume.summary)}</p></section>` : ''}
${expHtml ? `<section><h2>${escapeHtml(labels.experience)}</h2>${expHtml}</section>` : ''}
${eduHtml ? `<section><h2>${escapeHtml(labels.education)}</h2>${eduHtml}</section>` : ''}
${skillsHtml ? `<section><h2>${escapeHtml(labels.skills)}</h2><p class="body">${skillsHtml}</p></section>` : ''}
${certsHtml ? `<section><h2>${escapeHtml(labels.certifications)}</h2><ul>${certsHtml}</ul></section>` : ''}
${langsHtml ? `<section><h2>${escapeHtml(labels.languages)}</h2><p class="body">${langsHtml}</p></section>` : ''}
</body>
</html>`;
}

export function downloadResumeText(resume: ResumeRecord, activeLanguage?: string) {
  triggerDownload(
    formatResumePlainText(resume),
    `${safeSlug(resume.fullName)}${languageFileSuffix(resume, activeLanguage)}.txt`,
    'text/plain;charset=utf-8'
  );
}

export function downloadResumeHtml(resume: ResumeRecord, activeLanguage?: string) {
  triggerDownload(
    formatResumeDocumentHtml(resume),
    `${safeSlug(resume.fullName)}${languageFileSuffix(resume, activeLanguage)}.html`,
    'text/html;charset=utf-8'
  );
}

export function downloadResumeJson(resume: ResumeRecord, activeLanguage?: string) {
  triggerDownload(
    formatResumeJson(resume),
    `${safeSlug(resume.fullName)}${languageFileSuffix(resume, activeLanguage)}-parsed.json`,
    'application/json;charset=utf-8'
  );
}

function escapeCsvCell(value: string | number): string {
  const raw = String(value ?? '');
  // Neutralize spreadsheet formula prefixes
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function downloadResumesCsv(resumes: ResumeRecord[]) {
  const headers = [
    'Full Name',
    'Headline',
    'Email',
    'Phone',
    'Location',
    'Years Experience',
    'Seniority',
    'Stage',
    'Source Language',
    'Content Language',
    'Current / Latest Company',
    'Current / Latest Role',
    'Skills',
    'Education',
    'Source File',
    'Parsed At',
  ];

  const rows = resumes.map((r) => {
    const latest = r.experience[0];
    const edu = r.education[0];
    const eduText = edu
      ? [edu.degree, edu.field, edu.institution].filter(Boolean).join(', ')
      : '';
    return [
      r.fullName,
      r.headline,
      r.email,
      r.phone,
      r.location,
      r.totalYearsExperience,
      r.seniorityLevel,
      REVIEW_STAGE_LABELS[r.reviewStage],
      r.sourceLanguage,
      r.contentLanguage,
      latest?.company ?? '',
      latest?.role ?? '',
      r.skills.map((s) => s.name).join('; '),
      eduText,
      r.sourceFileName,
      new Date(r.createdAtMs).toISOString().slice(0, 10),
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const csv = [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
  triggerDownload(
    csv,
    `docket-resumes-${new Date().toISOString().slice(0, 10)}.csv`,
    'text/csv;charset=utf-8'
  );
}

export function downloadResumesInFormat(
  resumes: ResumeRecord[],
  format: AtsExportFormat,
  fileType: 'json' | 'csv'
): void {
  if (resumes.length === 0) return;
  const dateStamp = new Date().toISOString().slice(0, 10);

  if (fileType === 'json' || format === 'jsonresume') {
    const payload =
      format === 'jsonresume' && resumes.length === 1
        ? mapResumeToAtsObject(resumes[0], format)
        : resumes.map((r) => mapResumeToAtsObject(r, format));
    const suffix =
      format === 'jsonresume' && resumes.length === 1
        ? `${safeSlug(resumes[0].fullName)}-jsonresume.json`
        : `docket-${format}-${dateStamp}.json`;
    triggerDownload(JSON.stringify(payload, null, 2), suffix, 'application/json;charset=utf-8');
    return;
  }

  if (format === 'docket') {
    downloadResumesCsv(resumes);
    return;
  }

  if (format === 'lever') {
    const headers = [
      'name',
      'headline',
      'email',
      'phone',
      'location',
      'links',
      'tags',
      'origin_company',
      'stage',
      'notes',
    ];
    const rows = resumes.map((r) =>
      [
        r.fullName,
        r.headline,
        r.email,
        r.phone,
        r.location,
        r.links.join('; '),
        r.skills.slice(0, 20).map((s) => s.name).join('; '),
        r.experience[0]?.company ?? '',
        LEVER_STAGE_MAP[r.reviewStage],
        r.notes,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    const csv = [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
    triggerDownload(csv, `docket-lever-${dateStamp}.csv`, 'text/csv;charset=utf-8');
    return;
  }

  // Greenhouse CSV
  const headers = [
    'first_name',
    'last_name',
    'title',
    'company',
    'email',
    'phone',
    'location',
    'websites',
    'tags',
    'status',
    'education',
  ];
  const rows = resumes.map((r) => {
    const { firstName, lastName } = splitFullName(r.fullName);
    const edu = r.education
      .map((e) => [e.degree, e.field, e.institution].filter(Boolean).join(', '))
      .filter(Boolean)
      .join(' | ');
    return [
      firstName,
      lastName,
      r.headline,
      r.experience[0]?.company ?? '',
      r.email,
      r.phone,
      r.location,
      r.links.join('; '),
      r.skills.map((s) => s.name).join('; '),
      r.reviewStage === 'archived' ? 'rejected' : 'active',
      edu,
    ]
      .map(escapeCsvCell)
      .join(',');
  });
  const csv = [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
  triggerDownload(csv, `docket-greenhouse-${dateStamp}.csv`, 'text/csv;charset=utf-8');
}

export function downloadAuditLogCsv(entries: AuditLogEntry[]): void {
  const headers = ['Timestamp', 'Action', 'Target', 'Channel', 'Actor', 'Storage', 'Detail'];
  const rows = entries.map((entry) =>
    [
      new Date(entry.createdAtMs).toISOString(),
      AUDIT_ACTION_LABELS[entry.action],
      entry.target,
      INGESTION_CHANNEL_LABELS[entry.channel],
      entry.actor,
      entry.persisted ? 'Cloud' : 'Session',
      entry.detail,
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  const csv = [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
  triggerDownload(
    csv,
    `docket-audit-log-${new Date().toISOString().slice(0, 10)}.csv`,
    'text/csv;charset=utf-8'
  );
}
