import type {
  DetectedLanguage,
  ParsedEducation,
  ParsedExperience,
  ParsedResumeData,
  ParsedSkill,
  ResumeTranslationContent,
  ReviewStage,
  SeniorityLevel,
  SkillCategory,
  SourceLanguageHint,
  SupportedLanguage,
  TargetLanguageOption,
} from '../types/resume.ts';
import {
  DETECTED_LANGUAGES,
  REVIEW_STAGES,
  SENIORITY_LEVELS,
  SKILL_CATEGORIES,
  SUPPORTED_LANGUAGES,
} from '../types/resume.ts';

/**
 * Volumetric bounds synchronized verbatim with firebase-blueprint.json
 * and firestore.rules so every payload satisfies security rules before write.
 */
export const RESUME_LIMITS = {
  idPattern: /^[a-zA-Z0-9_\-]+$/,
  maxIdLength: 128,
  maxFileName: 200,
  maxMimeType: 120,
  maxFileSize: 10 * 1024 * 1024, // 10485760 bytes
  maxFullName: 120,
  maxHeadline: 200,
  maxEmail: 200,
  maxPhone: 60,
  maxLocation: 160,
  maxLinks: 5,
  maxLinkLength: 300,
  maxSummary: 2000,
  maxYearsExperience: 70,
  maxSkills: 40,
  maxSkillName: 80,
  maxSkillYears: 50,
  maxExperience: 20,
  maxCompany: 140,
  maxRole: 140,
  maxExpLocation: 120,
  maxDateStr: 40,
  maxDurationMonths: 840,
  maxHighlights: 8,
  maxHighlightLength: 400,
  maxEducation: 10,
  maxInstitution: 160,
  maxDegree: 140,
  maxField: 140,
  maxCertifications: 15,
  maxCertificationLength: 160,
  maxSpokenLanguages: 10,
  maxSpokenLanguageLength: 60,
  maxNotes: 4000,
  maxPastedText: 150000,
} as const;

export const SUPPORTED_RESUME_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.odt',
  '.rtf',
  '.html',
  '.htm',
  '.txt',
  '.md',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
] as const;

const SUPPORTED_EXT_SET = new Set<string>(SUPPORTED_RESUME_EXTENSIONS);
const GENERIC_MOBILE_EXT_SET = new Set<string>(['.bin', '.tmp']);

export function getUnsupportedFileExtensionError(fileName: string): string | null {
  const base = (fileName || '').trim().split(/[\\/]/).pop() || '';
  const dotIndex = base.lastIndexOf('.');
  if (dotIndex <= 0 || dotIndex === base.length - 1) {
    // Allow extensionless filenames (common with mobile content:// pickers) so server magic-byte checks validate them.
    return null;
  }
  const ext = base.slice(dotIndex).toLowerCase();
  if (SUPPORTED_EXT_SET.has(ext) || GENERIC_MOBILE_EXT_SET.has(ext)) {
    return null;
  }
  return `Unsupported file format (${ext}). Upload PDF, DOCX, ODT, RTF, HTML, TXT, MD, PNG, JPG, or WEBP.`;
}

export function cleanString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\u0000/g, '').trim().slice(0, maxLen);
}

export function clampNumber(value: unknown, min: number, max: number, decimals = 1): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return min;
  const clamped = Math.min(max, Math.max(min, num));
  const factor = Math.pow(10, decimals);
  return Math.round(clamped * factor) / factor;
}

export function sanitizeHttpUrl(value: unknown): string {
  const raw = cleanString(value, RESUME_LIMITS.maxLinkLength);
  if (!raw) return '';
  const withScheme = /^https?:\/\//i.test(raw)
    ? raw
    : /^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(raw)
      ? `https://${raw}`
      : '';
  if (!withScheme) return '';
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString().slice(0, RESUME_LIMITS.maxLinkLength);
  } catch {
    return '';
  }
}

export function normalizeSeniority(value: unknown): SeniorityLevel {
  if (typeof value === 'string' && (SENIORITY_LEVELS as readonly string[]).includes(value)) {
    return value as SeniorityLevel;
  }
  return 'Unspecified';
}

export function normalizeSkillCategory(value: unknown): SkillCategory {
  if (typeof value === 'string' && (SKILL_CATEGORIES as readonly string[]).includes(value)) {
    return value as SkillCategory;
  }
  return 'Technical';
}

export function normalizeReviewStage(value: unknown): ReviewStage {
  if (typeof value === 'string' && (REVIEW_STAGES as readonly string[]).includes(value)) {
    return value as ReviewStage;
  }
  return 'new';
}

export function normalizeSupportedLanguage(value: unknown): SupportedLanguage | null {
  if (typeof value === 'string' && (SUPPORTED_LANGUAGES as readonly string[]).includes(value)) {
    return value as SupportedLanguage;
  }
  return null;
}

export function normalizeDetectedLanguage(value: unknown): DetectedLanguage {
  if (typeof value === 'string' && (DETECTED_LANGUAGES as readonly string[]).includes(value)) {
    return value as DetectedLanguage;
  }
  return 'other';
}

export function normalizeSourceHint(value: unknown): SourceLanguageHint {
  if (value === 'auto') return 'auto';
  return normalizeSupportedLanguage(value) ?? 'auto';
}

export function normalizeTargetLanguage(value: unknown): TargetLanguageOption {
  if (value === 'original') return 'original';
  return normalizeSupportedLanguage(value) ?? 'original';
}

export function deriveSkillNames(skills: ParsedSkill[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const skill of skills) {
    const key = cleanString(skill.name, RESUME_LIMITS.maxSkillName)
      .toLowerCase()
      .slice(0, RESUME_LIMITS.maxSkillName);
    if (key && !seen.has(key)) {
      seen.add(key);
      names.push(key);
      if (names.length >= RESUME_LIMITS.maxSkills) break;
    }
  }
  return names;
}

export function sanitizeParsedResume(raw: unknown): ParsedResumeData {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  const linksSeen = new Set<string>();
  const links: string[] = [];
  if (Array.isArray(obj.links)) {
    for (const item of obj.links) {
      const safe = sanitizeHttpUrl(item);
      if (safe && !linksSeen.has(safe.toLowerCase())) {
        linksSeen.add(safe.toLowerCase());
        links.push(safe);
        if (links.length >= RESUME_LIMITS.maxLinks) break;
      }
    }
  }

  const skillSeen = new Set<string>();
  const skills: ParsedSkill[] = [];
  if (Array.isArray(obj.skills)) {
    for (const item of obj.skills) {
      if (!item || typeof item !== 'object') continue;
      const s = item as Record<string, unknown>;
      const name = cleanString(s.name, RESUME_LIMITS.maxSkillName);
      if (!name) continue;
      const key = name.toLowerCase();
      if (skillSeen.has(key)) continue;
      skillSeen.add(key);
      skills.push({
        name,
        category: normalizeSkillCategory(s.category),
        yearsMentioned: clampNumber(s.yearsMentioned, 0, RESUME_LIMITS.maxSkillYears, 1),
      });
      if (skills.length >= RESUME_LIMITS.maxSkills) break;
    }
  }

  const experience: ParsedExperience[] = [];
  if (Array.isArray(obj.experience)) {
    for (const item of obj.experience) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Record<string, unknown>;
      const company = cleanString(e.company, RESUME_LIMITS.maxCompany);
      const role = cleanString(e.role, RESUME_LIMITS.maxRole);
      if (!company && !role) continue;
      const highlights: string[] = [];
      if (Array.isArray(e.highlights)) {
        for (const h of e.highlights) {
          const text = cleanString(h, RESUME_LIMITS.maxHighlightLength);
          if (text) {
            highlights.push(text);
            if (highlights.length >= RESUME_LIMITS.maxHighlights) break;
          }
        }
      }
      experience.push({
        company,
        role,
        location: cleanString(e.location, RESUME_LIMITS.maxExpLocation),
        startDate: cleanString(e.startDate, RESUME_LIMITS.maxDateStr),
        endDate: cleanString(e.endDate, RESUME_LIMITS.maxDateStr),
        isCurrent: Boolean(e.isCurrent),
        durationMonths: clampNumber(e.durationMonths, 0, RESUME_LIMITS.maxDurationMonths, 0),
        highlights,
      });
      if (experience.length >= RESUME_LIMITS.maxExperience) break;
    }
  }

  const education: ParsedEducation[] = [];
  if (Array.isArray(obj.education)) {
    for (const item of obj.education) {
      if (!item || typeof item !== 'object') continue;
      const ed = item as Record<string, unknown>;
      const institution = cleanString(ed.institution, RESUME_LIMITS.maxInstitution);
      const degree = cleanString(ed.degree, RESUME_LIMITS.maxDegree);
      if (!institution && !degree) continue;
      education.push({
        institution,
        degree,
        field: cleanString(ed.field, RESUME_LIMITS.maxField),
        graduationDate: cleanString(ed.graduationDate, RESUME_LIMITS.maxDateStr),
      });
      if (education.length >= RESUME_LIMITS.maxEducation) break;
    }
  }

  const certifications: string[] = [];
  if (Array.isArray(obj.certifications)) {
    const seen = new Set<string>();
    for (const c of obj.certifications) {
      const text = cleanString(c, RESUME_LIMITS.maxCertificationLength);
      if (text && !seen.has(text.toLowerCase())) {
        seen.add(text.toLowerCase());
        certifications.push(text);
        if (certifications.length >= RESUME_LIMITS.maxCertifications) break;
      }
    }
  }

  const spokenLanguages: string[] = [];
  if (Array.isArray(obj.spokenLanguages)) {
    const seen = new Set<string>();
    for (const l of obj.spokenLanguages) {
      const text = cleanString(l, RESUME_LIMITS.maxSpokenLanguageLength);
      if (text && !seen.has(text.toLowerCase())) {
        seen.add(text.toLowerCase());
        spokenLanguages.push(text);
        if (spokenLanguages.length >= RESUME_LIMITS.maxSpokenLanguages) break;
      }
    }
  }

  const fullName = cleanString(obj.fullName, RESUME_LIMITS.maxFullName) || 'Unnamed Candidate';
  const sourceLanguage = normalizeDetectedLanguage(obj.sourceLanguage ?? obj.detectedLanguage);
  const rawContentLang = obj.contentLanguage;
  const contentLanguage =
    rawContentLang !== undefined ? normalizeDetectedLanguage(rawContentLang) : sourceLanguage;

  return {
    fullName,
    headline: cleanString(obj.headline, RESUME_LIMITS.maxHeadline),
    email: cleanString(obj.email, RESUME_LIMITS.maxEmail),
    phone: cleanString(obj.phone, RESUME_LIMITS.maxPhone),
    location: cleanString(obj.location, RESUME_LIMITS.maxLocation),
    links,
    summary: cleanString(obj.summary, RESUME_LIMITS.maxSummary),
    totalYearsExperience: clampNumber(obj.totalYearsExperience, 0, RESUME_LIMITS.maxYearsExperience, 1),
    seniorityLevel: normalizeSeniority(obj.seniorityLevel),
    skills,
    skillNames: deriveSkillNames(skills),
    experience,
    education,
    certifications,
    spokenLanguages,
    sourceLanguage,
    contentLanguage,
  };
}

export function sanitizeTranslationContent(raw: unknown): ResumeTranslationContent {
  const full = sanitizeParsedResume(raw);
  return {
    headline: full.headline,
    location: full.location,
    summary: full.summary,
    skills: full.skills,
    skillNames: full.skillNames,
    experience: full.experience,
    education: full.education,
    certifications: full.certifications,
    spokenLanguages: full.spokenLanguages,
  };
}
