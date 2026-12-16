import type { DetectedLanguage } from './resume.ts';

export type ParseMode = 'ai' | 'hybrid' | 'rules';

export type DuplicatePolicy = 'ask' | 'skip' | 'update' | 'allow';

export type IngestionChannel = 'upload' | 'email' | 'extension' | 'api';

export type AtsExportFormat = 'docket' | 'lever' | 'greenhouse' | 'jsonresume';

export type ReadinessStatus = 'pass' | 'warn' | 'fail';

export interface ReadinessCheckItem {
  id: string;
  label: string;
  status: ReadinessStatus;
  detail: string;
}

export interface DocumentLayoutStats {
  format: string;
  mimeType: string;
  hasSelectableText: boolean;
  requiresOcr: boolean;
  charCount: number;
  wordCount: number;
  lineCount: number;
  bulletCount: number;
  longParagraphCount: number;
  tableCount: number;
  textBoxCount: number;
  imageOrDrawingCount: number;
  sectionsFound: string[];
  sectionsMissing: string[];
  dateFormatsFound: string[];
  emailCount: number;
  phoneCount: number;
  hasReferencesSection: boolean;
  detectedLanguageHint: DetectedLanguage;
}

export interface DocumentReadinessReport {
  fileName: string;
  fileSize: number;
  overall: ReadinessStatus;
  passCount: number;
  warnCount: number;
  failCount: number;
  canParse: boolean;
  blockingReason?: string;
  stats: DocumentLayoutStats;
  checks: ReadinessCheckItem[];
  textPreview: string;
}

export interface PipelineSettings {
  parseMode: ParseMode;
  allowOcr: boolean;
  normalizeOutput: boolean;
  duplicatePolicy: DuplicatePolicy;
  defaultChannel: IngestionChannel;
  complianceAccepted: boolean;
  complianceAcceptedAt: string | null;
}

export const DEFAULT_PIPELINE_SETTINGS: PipelineSettings = {
  parseMode: 'hybrid',
  allowOcr: true,
  normalizeOutput: true,
  duplicatePolicy: 'ask',
  defaultChannel: 'upload',
  complianceAccepted: false,
  complianceAcceptedAt: null,
};

export const PARSE_MODE_LABELS: Record<ParseMode, string> = {
  ai: 'AI / LLM',
  hybrid: 'Hybrid (Rules + AI)',
  rules: 'Rule-based (Offline)',
};

export const DUPLICATE_POLICY_LABELS: Record<DuplicatePolicy, string> = {
  ask: 'Ask on each match',
  skip: 'Skip duplicates',
  update: 'Update existing profile',
  allow: 'Always save as new',
};

export const INGESTION_CHANNEL_LABELS: Record<IngestionChannel, string> = {
  upload: 'Direct upload',
  email: 'Email import',
  extension: 'Browser extension',
  api: 'API / ATS',
};

export const ATS_FORMAT_LABELS: Record<AtsExportFormat, string> = {
  docket: 'Docket Standard',
  lever: 'Lever ATS',
  greenhouse: 'Greenhouse ATS',
  jsonresume: 'JSON Resume (v1.0)',
};

export type AuditAction =
  | 'parse'
  | 'readiness_check'
  | 'duplicate_skip'
  | 'duplicate_update'
  | 'translate'
  | 'edit'
  | 'stage_change'
  | 'export'
  | 'delete'
  | 'model_train'
  | 'compliance_update';

export const AUDIT_ACTIONS: readonly AuditAction[] = [
  'parse',
  'readiness_check',
  'duplicate_skip',
  'duplicate_update',
  'translate',
  'edit',
  'stage_change',
  'export',
  'delete',
  'model_train',
  'compliance_update',
];

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  parse: 'Resume parsed',
  readiness_check: 'Readiness check',
  duplicate_skip: 'Duplicate skipped',
  duplicate_update: 'Duplicate updated',
  translate: 'CV translated',
  edit: 'Profile edited',
  stage_change: 'Stage updated',
  export: 'Data exported',
  delete: 'Resume deleted',
  model_train: 'Model trained',
  compliance_update: 'Compliance updated',
};

export interface AuditLogEntry {
  id: string;
  ownerId: string;
  actor: string;
  action: AuditAction;
  target: string;
  channel: IngestionChannel;
  detail: string;
  createdAtMs: number;
  persisted?: boolean;
}
