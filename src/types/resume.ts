import type {
  DocumentReadinessReport,
  IngestionChannel,
  ParseMode,
} from './pipeline.ts';

export type SeniorityLevel =
  | 'Intern'
  | 'Junior'
  | 'Mid-Level'
  | 'Senior'
  | 'Lead'
  | 'Executive'
  | 'Unspecified';

export type SkillCategory =
  | 'Technical'
  | 'Tools'
  | 'Domain'
  | 'Languages'
  | 'Soft Skills';

export type ReviewStage = 'new' | 'reviewed' | 'shortlisted' | 'archived';

export type SupportedLanguage = 'en' | 'es' | 'fr';
export type DetectedLanguage = SupportedLanguage | 'other';
export type SourceLanguageHint = 'auto' | SupportedLanguage;
export type TargetLanguageOption = 'original' | SupportedLanguage;

export interface ParsedSkill {
  name: string;
  category: SkillCategory;
  yearsMentioned: number;
}

export interface ParsedExperience {
  company: string;
  role: string;
  location: string;
  startDate: string;
  endDate: string;
  isCurrent: boolean;
  durationMonths: number;
  highlights: string[];
}

export interface ParsedEducation {
  institution: string;
  degree: string;
  field: string;
  graduationDate: string;
}

export interface ParsedResumeData {
  fullName: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
  links: string[];
  summary: string;
  totalYearsExperience: number;
  seniorityLevel: SeniorityLevel;
  skills: ParsedSkill[];
  skillNames: string[];
  experience: ParsedExperience[];
  education: ParsedEducation[];
  certifications: string[];
  spokenLanguages: string[];
  sourceLanguage: DetectedLanguage;
  contentLanguage: DetectedLanguage;
}

export interface ResumeTranslationContent {
  headline: string;
  location: string;
  summary: string;
  skills: ParsedSkill[];
  skillNames: string[];
  experience: ParsedExperience[];
  education: ParsedEducation[];
  certifications: string[];
  spokenLanguages: string[];
}

export interface ResumeTranslation extends ResumeTranslationContent {
  language: SupportedLanguage;
  ownerId: string;
  updatedAtMs: number;
}

export interface ResumeSource {
  fileName: string;
  mimeType: string;
  fileSize: number;
}

export interface ResumeRecord extends ParsedResumeData {
  id: string;
  ownerId: string;
  sourceFileName: string;
  sourceMimeType: string;
  sourceFileSize: number;
  reviewStage: ReviewStage;
  notes: string;
  createdAtMs: number;
  updatedAtMs: number;
  isLocalDraft?: boolean;
}

export interface ParseOptions {
  sourceLanguage?: SourceLanguageHint;
  targetLanguage?: TargetLanguageOption;
  parseMode?: ParseMode;
  allowOcr?: boolean;
  normalizeOutput?: boolean;
  channel?: IngestionChannel;
  locationOverride?: string;
}

export interface ParseApiResponse {
  parsed: ParsedResumeData;
  source: ResumeSource;
  readiness?: DocumentReadinessReport;
  parseModeUsed?: ParseMode;
  ocrUsed?: boolean;
}

export interface TranslateApiResponse {
  language: SupportedLanguage;
  translation: ResumeTranslationContent;
}

export interface UploadQueueItem {
  id: string;
  fileName: string;
  fileSize: number;
  status: 'queued' | 'parsing' | 'saving' | 'duplicate' | 'done' | 'error';
  error?: string;
  resumeId?: string;
  candidateName?: string;
  skillCount?: number;
  yearsExperience?: number;
  sourceLanguage?: DetectedLanguage;
  contentLanguage?: DetectedLanguage;
  targetLanguage?: TargetLanguageOption;
  isLocalDraft?: boolean;
  readiness?: DocumentReadinessReport;
  parseModeUsed?: ParseMode;
  ocrUsed?: boolean;
  channel?: IngestionChannel;
  duplicateOfId?: string;
  duplicateOfName?: string;
  duplicateReason?: string;
  duplicateOutcome?: 'skipped' | 'updated' | 'saved_new';
  pendingParsed?: ParsedResumeData;
  pendingSource?: ResumeSource;
}

export interface AggregatedSkill {
  key: string;
  name: string;
  category: SkillCategory;
  count: number;
  avgYearsExperience: number;
  candidates: { id: string; fullName: string }[];
}

export const SENIORITY_LEVELS: readonly SeniorityLevel[] = [
  'Intern',
  'Junior',
  'Mid-Level',
  'Senior',
  'Lead',
  'Executive',
  'Unspecified',
];

export const SKILL_CATEGORIES: readonly SkillCategory[] = [
  'Technical',
  'Tools',
  'Domain',
  'Languages',
  'Soft Skills',
];

export const REVIEW_STAGES: readonly ReviewStage[] = [
  'new',
  'reviewed',
  'shortlisted',
  'archived',
];

export const REVIEW_STAGE_LABELS: Record<ReviewStage, string> = {
  new: 'New',
  reviewed: 'Reviewed',
  shortlisted: 'Shortlisted',
  archived: 'Archived',
};

export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[] = ['en', 'es', 'fr'];
export const DETECTED_LANGUAGES: readonly DetectedLanguage[] = ['en', 'es', 'fr', 'other'];

export const LANGUAGE_LABELS: Record<DetectedLanguage, string> = {
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  other: 'Other',
};

export const LANGUAGE_SHORT: Record<DetectedLanguage, string> = {
  en: 'EN',
  es: 'ES',
  fr: 'FR',
  other: 'Other',
};
