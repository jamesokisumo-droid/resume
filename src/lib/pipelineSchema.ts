import type { AtsExportFormat, ParseMode } from '../types/pipeline';

export interface SchemaFieldSpec {
  field: string;
  type: string;
  required: boolean;
  granularity: 'Document' | 'Entry' | 'Item';
  limit: string;
  description: string;
  normalization: string;
}

export const RESUME_SCHEMA_SPECS: readonly SchemaFieldSpec[] = [
  {
    field: 'fullName',
    type: 'string',
    required: true,
    granularity: 'Document',
    limit: '1–120 chars',
    description: 'Candidate full name (defaults to "Unnamed Candidate" when absent).',
    normalization: 'Trimmed; ignores reference-section names.',
  },
  {
    field: 'headline',
    type: 'string',
    required: true,
    granularity: 'Document',
    limit: '0–200 chars',
    description: 'Primary job title or concise professional headline.',
    normalization: 'Trimmed; preserves standard acronyms.',
  },
  {
    field: 'email',
    type: 'string (email)',
    required: true,
    granularity: 'Document',
    limit: '0–200 chars',
    description: 'Primary candidate email address.',
    normalization: 'Lowercased; excludes emails found under References.',
  },
  {
    field: 'phone',
    type: 'string',
    required: true,
    granularity: 'Document',
    limit: '0–60 chars',
    description: 'Primary candidate phone number.',
    normalization: 'Trimmed; excludes phone numbers under References.',
  },
  {
    field: 'location',
    type: 'string',
    required: true,
    granularity: 'Document',
    limit: '0–160 chars',
    description: 'City, state/region, or country.',
    normalization: 'Supports optional intake form override.',
  },
  {
    field: 'links',
    type: 'string[]',
    required: true,
    granularity: 'Item',
    limit: 'Up to 5 × 300 chars',
    description: 'LinkedIn, GitHub, or portfolio URLs.',
    normalization: 'Validated http/https scheme only; deduplicated.',
  },
  {
    field: 'summary',
    type: 'string',
    required: true,
    granularity: 'Document',
    limit: '0–2,000 chars',
    description: 'Concise 1–3 sentence overview grounded strictly in the CV.',
    normalization: 'Whitespace normalized.',
  },
  {
    field: 'totalYearsExperience',
    type: 'number',
    required: true,
    granularity: 'Document',
    limit: '0–70 (1 decimal)',
    description: 'Total non-overlapping professional work experience in years.',
    normalization: 'Clamped; backfilled from merged date intervals when available.',
  },
  {
    field: 'seniorityLevel',
    type: 'enum string',
    required: true,
    granularity: 'Document',
    limit: '7 allowed values',
    description: 'Intern, Junior, Mid-Level, Senior, Lead, Executive, or Unspecified.',
    normalization: 'Normalized to exact English enum.',
  },
  {
    field: 'skills',
    type: 'object[]',
    required: true,
    granularity: 'Item',
    limit: 'Up to 40 items',
    description: 'Objects with name (1–80), category (5 enums), and yearsMentioned (0–50).',
    normalization: 'Canonical alias map (e.g. React.js → React, K8s → Kubernetes); deduplicated.',
  },
  {
    field: 'skillNames',
    type: 'string[]',
    required: true,
    granularity: 'Item',
    limit: 'Up to 40 × 80 chars',
    description: 'Lowercase skill index derived automatically from skills[].',
    normalization: 'Lowercased & deduplicated on server and client.',
  },
  {
    field: 'experience',
    type: 'object[]',
    required: true,
    granularity: 'Entry',
    limit: 'Up to 20 entries',
    description: 'company, role, location, startDate, endDate, isCurrent, durationMonths, highlights (≤8 × 400).',
    normalization: 'Dates standardized to Month YYYY (e.g. 03/2021 → Mar 2021); role-employer paired.',
  },
  {
    field: 'education',
    type: 'object[]',
    required: true,
    granularity: 'Entry',
    limit: 'Up to 10 entries',
    description: 'institution, degree, field, graduationDate.',
    normalization: 'Common degree abbreviations standardized (e.g. B.Sc. → B.S., M.Sc. → M.S.).',
  },
  {
    field: 'certifications',
    type: 'string[]',
    required: true,
    granularity: 'Item',
    limit: 'Up to 15 × 160 chars',
    description: 'Professional licenses and certifications.',
    normalization: 'Deduplicated case-insensitively.',
  },
  {
    field: 'spokenLanguages',
    type: 'string[]',
    required: true,
    granularity: 'Item',
    limit: 'Up to 10 × 60 chars',
    description: 'Languages listed on the resume.',
    normalization: 'Deduplicated case-insensitively.',
  },
  {
    field: 'sourceLanguage / contentLanguage',
    type: 'enum string',
    required: false,
    granularity: 'Document',
    limit: 'en | es | fr | other',
    description: 'Original detected language and displayed/translated content language.',
    normalization: 'Normalized to ISO-2 subset (en, es, fr, other).',
  },
  {
    field: 'reviewStage / notes',
    type: 'enum / string',
    required: true,
    granularity: 'Document',
    limit: '4 enums / 4,000 chars',
    description: 'Private reviewer stage (new, reviewed, shortlisted, archived) and notes.',
    normalization: 'Updated via action-specific Firestore rules.',
  },
];

export interface ParseModeSpec {
  id: ParseMode;
  name: string;
  engine: string;
  layoutTolerance: string;
  ocrSupport: string;
  translationSupport: string;
  bestFor: string;
}

export const PARSE_MODE_SPECS: readonly ParseModeSpec[] = [
  {
    id: 'hybrid',
    name: 'Hybrid (Rules + AI)',
    engine: 'Pre-processing + LLM + Canonical normalizer',
    layoutTolerance: 'High',
    ocrSupport: 'Yes (when enabled)',
    translationSupport: 'EN / ES / FR',
    bestFor: 'Recommended default — combines flexible extraction with deterministic normalization.',
  },
  {
    id: 'ai',
    name: 'AI / LLM',
    engine: 'Schema-constrained LLM only',
    layoutTolerance: 'High',
    ocrSupport: 'Yes (when enabled)',
    translationSupport: 'EN / ES / FR',
    bestFor: 'Creative layouts, unusual phrasing, scanned PDFs, and raw image uploads.',
  },
  {
    id: 'rules',
    name: 'Rule-based (Offline)',
    engine: 'Deterministic section headers, regex & lexicon',
    layoutTolerance: 'Low (requires clean text & headers)',
    ocrSupport: 'No (text-based files only)',
    translationSupport: 'Original language only',
    bestFor: 'Zero external LLM calls, strict predictability, and well-formatted plain CVs.',
  },
];

export interface ApiLimitSpec {
  name: string;
  value: string;
  scope: string;
  notes: string;
}

export const API_LIMIT_SPECS: readonly ApiLimitSpec[] = [
  {
    name: 'Max file size',
    value: '10 MB',
    scope: 'POST /api/parse-resume, /api/check-resume',
    notes: 'Single file per request; validated by file signature bytes.',
  },
  {
    name: 'Max pasted / extracted text',
    value: '150,000 chars',
    scope: 'POST /api/parse-resume-text, DOCX/ODT/RTF/HTML',
    notes: 'Truncated cleanly to stay within schema and request bounds.',
  },
  {
    name: 'ZIP decompression cap',
    value: '10 MB / 200 entries',
    scope: 'DOCX & ODT XML inspection',
    notes: 'Guards against oversized compressed XML archives.',
  },
  {
    name: 'Parse / translate / predict rate',
    value: '40 req / 10 min',
    scope: 'Per client IP (sliding window)',
    notes: 'Returns HTTP 429 when exceeded.',
  },
  {
    name: 'Model training rate',
    value: '6 runs / 10 min',
    scope: 'POST /api/model/train (1 concurrent)',
    notes: 'Returns HTTP 409 while another run is in progress.',
  },
  {
    name: 'Supported formats',
    value: '10 extensions',
    scope: 'PDF, DOCX, ODT, RTF, HTML, TXT, MD, PNG, JPG, WEBP',
    notes: 'Images and scanned PDFs require OCR enabled + AI/Hybrid mode.',
  },
  {
    name: 'Supported languages',
    value: 'EN, ES, FR',
    scope: 'Detection, intake translation, on-demand cache',
    notes: 'Trained category classifier is English-only.',
  },
  {
    name: 'Cloud library query limit',
    value: '100 records',
    scope: 'Per authenticated owner (Firestore)',
    notes: 'Owner-only isolation; verified email required for writes.',
  },
];

export interface AtsFieldMappingRow {
  docketField: string;
  targetField: string;
  targetType: string;
  transform: string;
}

export const ATS_FIELD_MAPPINGS: Record<AtsExportFormat, readonly AtsFieldMappingRow[]> = {
  docket: [
    { docketField: 'fullName', targetField: 'fullName / Full Name', targetType: 'string', transform: 'Direct' },
    { docketField: 'headline', targetField: 'headline / Headline', targetType: 'string', transform: 'Direct' },
    { docketField: 'email', targetField: 'email / Email', targetType: 'string', transform: 'Direct' },
    { docketField: 'phone', targetField: 'phone / Phone', targetType: 'string', transform: 'Direct' },
    { docketField: 'location', targetField: 'location / Location', targetType: 'string', transform: 'Direct' },
    { docketField: 'skills[].name', targetField: 'skills / Skills', targetType: 'object[] / string', transform: 'Semicolon-joined in CSV' },
    { docketField: 'experience[]', targetField: 'experience / Latest Company & Role', targetType: 'object[] / string', transform: 'Full array in JSON' },
    { docketField: 'education[]', targetField: 'education / Education', targetType: 'object[] / string', transform: 'Primary degree in CSV' },
    { docketField: 'reviewStage', targetField: 'reviewStage / Stage', targetType: 'enum string', transform: 'Human-readable in CSV' },
  ],
  lever: [
    { docketField: 'fullName', targetField: 'name', targetType: 'string', transform: 'Direct' },
    { docketField: 'headline', targetField: 'headline', targetType: 'string', transform: 'Direct' },
    { docketField: 'email', targetField: 'emails[]', targetType: 'string[]', transform: 'Wrapped in array if non-empty' },
    { docketField: 'phone', targetField: 'phones[].value', targetType: 'object[]', transform: 'Typed as "other" in JSON' },
    { docketField: 'location', targetField: 'location', targetType: 'string', transform: 'Direct' },
    { docketField: 'links', targetField: 'links', targetType: 'string[]', transform: 'Validated URLs' },
    { docketField: 'skills[].name', targetField: 'tags', targetType: 'string[]', transform: 'Top skills mapped to Lever tags' },
    { docketField: 'experience[0].company', targetField: 'origin_company', targetType: 'string', transform: 'Latest employer' },
    { docketField: 'reviewStage', targetField: 'stage', targetType: 'string', transform: 'new → New Applicant, reviewed → Reached Out, shortlisted → On-site, archived → Archived' },
    { docketField: 'notes', targetField: 'notes', targetType: 'string', transform: 'Direct private note' },
  ],
  greenhouse: [
    { docketField: 'fullName', targetField: 'first_name, last_name', targetType: 'string, string', transform: 'Split on first whitespace' },
    { docketField: 'headline', targetField: 'title', targetType: 'string', transform: 'Direct' },
    { docketField: 'experience[0].company', targetField: 'company', targetType: 'string', transform: 'Latest employer' },
    { docketField: 'email', targetField: 'email_addresses[]', targetType: 'object[]', transform: '{ value, type: "personal" }' },
    { docketField: 'phone', targetField: 'phone_numbers[]', targetType: 'object[]', transform: '{ value, type: "mobile" }' },
    { docketField: 'location', targetField: 'addresses[]', targetType: 'object[]', transform: '{ value, type: "home" }' },
    { docketField: 'links', targetField: 'website_addresses[]', targetType: 'object[]', transform: 'Detects linkedin/github/portfolio type' },
    { docketField: 'skills[].name', targetField: 'tags', targetType: 'string[]', transform: 'Mapped directly to candidate tags' },
    { docketField: 'reviewStage', targetField: 'status', targetType: 'string', transform: 'archived → rejected, others → active' },
    { docketField: 'education[]', targetField: 'educations[]', targetType: 'object[]', transform: 'school_name, degree, discipline, end_date' },
  ],
  jsonresume: [
    { docketField: 'fullName', targetField: 'basics.name', targetType: 'string', transform: 'Direct' },
    { docketField: 'headline', targetField: 'basics.label', targetType: 'string', transform: 'Direct' },
    { docketField: 'email', targetField: 'basics.email', targetType: 'string', transform: 'Direct' },
    { docketField: 'phone', targetField: 'basics.phone', targetType: 'string', transform: 'Direct' },
    { docketField: 'summary', targetField: 'basics.summary', targetType: 'string', transform: 'Direct' },
    { docketField: 'location', targetField: 'basics.location.address', targetType: 'string', transform: 'Direct' },
    { docketField: 'links', targetField: 'basics.profiles[]', targetType: 'object[]', transform: 'Infers network name from host' },
    { docketField: 'experience[]', targetField: 'work[]', targetType: 'object[]', transform: 'name, position, startDate, endDate, highlights' },
    { docketField: 'education[]', targetField: 'education[]', targetType: 'object[]', transform: 'institution, area, studyType, endDate' },
    { docketField: 'skills[]', targetField: 'skills[]', targetType: 'object[]', transform: 'Grouped by skill category → keywords[]' },
  ],
};
