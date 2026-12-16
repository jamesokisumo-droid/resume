import type {
  AtsExportFormat,
  AuditLogEntry,
} from '../types/pipeline';
import {
  AUDIT_ACTION_LABELS,
  INGESTION_CHANNEL_LABELS,
} from '../types/pipeline';
import type { ResumeRecord, ReviewStage } from '../types/resume';
import { REVIEW_STAGE_LABELS } from '../types/resume';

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

function triggerDownload(content: string, fileName: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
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

export function downloadResumeJson(resume: ResumeRecord, activeLanguage?: string) {
  const langSuffix =
    activeLanguage && activeLanguage !== 'other' && activeLanguage !== resume.sourceLanguage
      ? `-${activeLanguage}`
      : '';
  triggerDownload(
    formatResumeJson(resume),
    `${safeSlug(resume.fullName)}${langSuffix}-parsed.json`,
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
