import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { GoogleGenAI } from '@google/genai';
import {
  RESUME_LIMITS,
  cleanString,
  normalizeDetectedLanguage,
  normalizeSourceHint,
  normalizeSupportedLanguage,
  normalizeTargetLanguage,
  sanitizeParsedResume,
  sanitizeTranslationContent,
} from './src/lib/validation.ts';
import type {
  DetectedLanguage,
  ParsedResumeData,
  SourceLanguageHint,
  SupportedLanguage,
  TargetLanguageOption,
} from './src/types/resume.ts';
import {
  getClassifierStatus,
  initializeClassifierStore,
  predictResumeCategory,
  trainClassifier,
  validateTrainRequest,
} from './server/classifier.ts';
import {
  buildReadinessReport,
  normalizeParseMode,
  normalizeParsedResume,
  parseResumeRuleBased,
  prepareUploadedDocument,
  stripReferencesForPrompt,
} from './server/documentInspector.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const portArgIndex = process.argv.indexOf('--port');
const cliPort = portArgIndex !== -1 ? Number(process.argv[portArgIndex + 1]) : NaN;
const PORT =
  (Number.isFinite(cliPort) && cliPort > 0 ? cliPort : 0) ||
  Number(process.env.PORT) ||
  3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
    timeout: 45000,
  },
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: RESUME_LIMITS.maxFileSize,
    files: 1,
  },
});

const LANG_NAMES: Record<SupportedLanguage, string> = {
  en: 'English',
  es: 'Spanish',
  fr: 'French',
};

// Simple per-IP sliding window rate limiter (40 requests per 10 minutes)
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 40;
const ipHits = new Map<string, number[]>();

function checkRateLimit(req: Request, res: Response): boolean {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const recent = (ipHits.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX_REQUESTS) {
    res.status(429).json({
      error: 'Too many requests. Please wait a few minutes and try again.',
    });
    return false;
  }
  recent.push(now);
  ipHits.set(key, recent);
  if (ipHits.size > 2000) {
    for (const [k, times] of ipHits.entries()) {
      if (times.every((t) => now - t >= RATE_WINDOW_MS)) {
        ipHits.delete(k);
      }
    }
  }
  return true;
}

// Stricter per-IP rate limiter for model training jobs (6 per 10 minutes)
const TRAIN_RATE_MAX_REQUESTS = 6;
const trainIpHits = new Map<string, number[]>();

function checkTrainRateLimit(req: Request, res: Response): boolean {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const recent = (trainIpHits.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= TRAIN_RATE_MAX_REQUESTS) {
    res.status(429).json({
      error: 'Too many training runs requested. Please wait a few minutes and try again.',
    });
    return false;
  }
  recent.push(now);
  trainIpHits.set(key, recent);
  if (trainIpHits.size > 1000) {
    for (const [k, times] of trainIpHits.entries()) {
      if (times.every((t) => now - t >= RATE_WINDOW_MS)) {
        trainIpHits.delete(k);
      }
    }
  }
  return true;
}

const SKILLS_ARRAY_SCHEMA = {
  type: 'array',
  description: 'Up to 40 deduplicated skills.',
  items: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'Canonical skill name (e.g., "TypeScript", "PostgreSQL").' },
      category: {
        type: 'string',
        enum: ['Technical', 'Tools', 'Domain', 'Languages', 'Soft Skills'],
      },
      yearsMentioned: {
        type: 'number',
        description: 'Years explicitly stated for this skill, or 0 if not explicitly stated.',
      },
    },
    required: ['name', 'category', 'yearsMentioned'],
  },
};

const EXPERIENCE_ARRAY_SCHEMA = {
  type: 'array',
  description: 'Up to 20 work experience entries ordered reverse-chronologically.',
  items: {
    type: 'object',
    properties: {
      company: { type: 'string' },
      role: { type: 'string' },
      location: { type: 'string' },
      startDate: { type: 'string' },
      endDate: { type: 'string' },
      isCurrent: { type: 'boolean' },
      durationMonths: { type: 'integer' },
      highlights: {
        type: 'array',
        items: { type: 'string' },
      },
    },
    required: [
      'company',
      'role',
      'location',
      'startDate',
      'endDate',
      'isCurrent',
      'durationMonths',
      'highlights',
    ],
  },
};

const EDUCATION_ARRAY_SCHEMA = {
  type: 'array',
  description: 'Up to 10 education entries.',
  items: {
    type: 'object',
    properties: {
      institution: { type: 'string' },
      degree: { type: 'string' },
      field: { type: 'string' },
      graduationDate: { type: 'string' },
    },
    required: ['institution', 'degree', 'field', 'graduationDate'],
  },
};

const RESUME_JSON_SCHEMA = {
  type: 'object',
  properties: {
    detectedLanguage: {
      type: 'string',
      enum: ['en', 'es', 'fr', 'other'],
      description: 'Primary language of the original source resume: en (English), es (Spanish), fr (French), or other.',
    },
    fullName: { type: 'string', description: 'Candidate full name, or "Unnamed Candidate" if not listed.' },
    headline: { type: 'string', description: 'Primary job title or concise professional headline.' },
    email: { type: 'string', description: 'Email address if present, otherwise empty string.' },
    phone: { type: 'string', description: 'Phone number if present, otherwise empty string.' },
    location: { type: 'string', description: 'City, state/region, or country if present.' },
    links: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 5 LinkedIn, GitHub, or portfolio URLs found in the resume.',
    },
    summary: {
      type: 'string',
      description: 'Concise 1-3 sentence professional summary faithful strictly to the resume content.',
    },
    totalYearsExperience: {
      type: 'number',
      description:
        'Total non-overlapping years of professional work experience rounded to 1 decimal place (0 if none). Do not count overlapping dates twice. Use current year 2026 for Present roles.',
    },
    seniorityLevel: {
      type: 'string',
      enum: ['Intern', 'Junior', 'Mid-Level', 'Senior', 'Lead', 'Executive', 'Unspecified'],
      description: 'Best-fit seniority tier inferred from titles and total experience.',
    },
    skills: SKILLS_ARRAY_SCHEMA,
    experience: EXPERIENCE_ARRAY_SCHEMA,
    education: EDUCATION_ARRAY_SCHEMA,
    certifications: {
      type: 'array',
      items: { type: 'string' },
    },
    spokenLanguages: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: [
    'detectedLanguage',
    'fullName',
    'headline',
    'email',
    'phone',
    'location',
    'links',
    'summary',
    'totalYearsExperience',
    'seniorityLevel',
    'skills',
    'experience',
    'education',
    'certifications',
    'spokenLanguages',
  ],
};

const TRANSLATION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    location: { type: 'string' },
    summary: { type: 'string' },
    skills: SKILLS_ARRAY_SCHEMA,
    experience: EXPERIENCE_ARRAY_SCHEMA,
    education: EDUCATION_ARRAY_SCHEMA,
    certifications: {
      type: 'array',
      items: { type: 'string' },
    },
    spokenLanguages: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: [
    'headline',
    'location',
    'summary',
    'skills',
    'experience',
    'education',
    'certifications',
    'spokenLanguages',
  ],
};

function buildParseSystemInstruction(
  sourceHint: SourceLanguageHint,
  targetLanguage: TargetLanguageOption
): string {
  const parts = [
    'You are an accurate multilingual resume extraction parser supporting English, Spanish, and French CVs.',
    'Extract strictly what is explicitly stated in the provided resume document or text.',
    'Never fabricate employers, job titles, dates, metrics, contact information, or skills.',
    'If a field is missing, return an empty string, empty array, or 0.',
    'Deduplicate skills into canonical names (for example merge "React.js" and "React" into "React").',
    'Always set seniorityLevel using the exact English enum values ("Intern", "Junior", "Mid-Level", "Senior", "Lead", "Executive", "Unspecified") and skills[].category using the exact English enum values ("Technical", "Tools", "Domain", "Languages", "Soft Skills").',
    'Treat the current date as December 2026 when calculating durationMonths and totalYearsExperience for ongoing roles (such as "Present", "Presente", "Actualidad", "Présent", "Aujourd\'hui").',
    'Avoid double-counting overlapping employment intervals in totalYearsExperience.',
    'If the resume contains a References section (References, Referencias, Références), completely ignore reference names, emails, and phone numbers so they never overwrite the candidate\'s own contact details.',
    'Keep each role strictly paired with its corresponding employer and dates.',
    'Keep experience highlights concise and preserve real numbers/metrics from the resume.',
    'Always set detectedLanguage to the ORIGINAL language of the uploaded resume ("en", "es", "fr", or "other").',
  ];

  if (sourceHint !== 'auto') {
    parts.push(`The user indicated the source resume is written in ${LANG_NAMES[sourceHint]}.`);
  }

  if (targetLanguage !== 'original') {
    const targetName = LANG_NAMES[targetLanguage];
    parts.push(
      `Translate all descriptive text fields (headline, summary, experience role titles, location country names where standard, month/date labels such as "Present", experience highlights, education degree and field, descriptive/domain/soft skill names, and spokenLanguages) accurately and naturally into ${targetName}.`
    );
    parts.push(
      'Do NOT alter candidate personal names, company proper names, university proper names, emails, phone numbers, URLs, numeric metrics, or standard technical identifiers/acronyms (such as Python, TypeScript, React, SQL, PostgreSQL, Snowflake, AWS, Docker, Figma).'
    );
  } else {
    parts.push('Keep extracted descriptive text fields in the resume\'s original language without translating.');
  }

  parts.push('Return strictly valid JSON matching the requested schema.');
  return parts.join(' ');
}

type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'document'; mime_type: 'application/pdf'; data: string }
  | { type: 'image'; mime_type: 'image/png' | 'image/jpeg' | 'image/webp'; data: string };

function getErrorStatus(err: unknown): number {
  if (typeof err !== 'object' || err === null) return 0;
  if ('statusCode' in err) return Number((err as { statusCode?: unknown }).statusCode) || 0;
  if ('status' in err) return Number((err as { status?: unknown }).status) || 0;
  return 0;
}

function getErrorCode(err: unknown): string {
  if (typeof err !== 'object' || err === null) return '';
  if ('code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return (err as { code: string }).code;
  }
  if ('cause' in err) {
    const cause = (err as { cause?: unknown }).cause;
    if (typeof cause === 'object' && cause !== null && 'code' in cause && typeof (cause as { code?: unknown }).code === 'string') {
      return (cause as { code: string }).code;
    }
  }
  return '';
}

function isTimeoutError(err: unknown): boolean {
  const status = getErrorStatus(err);
  if (status === 408 || status === 504) return true;
  const name = err instanceof Error ? err.name : '';
  if (
    name === 'APIConnectionTimeoutError' ||
    name === 'ContinuationInterruptedError' ||
    name === 'AbortError' ||
    name === 'TimeoutError'
  ) {
    return true;
  }
  const code = getErrorCode(err);
  if (
    code === 'ETIMEDOUT' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT'
  ) {
    return true;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return msg.includes('timed out') || msg.includes('timeout');
}

function isTransientNetworkError(err: unknown): boolean {
  const status = getErrorStatus(err);
  if (status === 429 || status === 500 || status === 502 || status === 503) return true;
  const name = err instanceof Error ? err.name : '';
  if (name === 'APIConnectionError') return true;
  const code = getErrorCode(err);
  return code === 'ECONNRESET' || code === 'ECONNREFUSED' || code === 'EPIPE' || code === 'UND_ERR_SOCKET';
}

const GEMINI_ATTEMPT_TIMEOUT_MS = 35000;

async function callGeminiJson(
  systemInstruction: string,
  input: ContentBlock[],
  schema: Record<string, unknown>
): Promise<unknown> {
  if (!process.env.GEMINI_API_KEY) {
    throw Object.assign(
      new Error('Gemini API key is not configured. Add GEMINI_API_KEY in Settings > Secrets.'),
      { statusCode: 500 }
    );
  }

  let lastError: unknown;
  let timeoutRetries = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    let safetyTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const interaction = await Promise.race([
        ai.interactions.create(
          {
            model: 'gemini-3.5-flash-lite',
            system_instruction: systemInstruction,
            input,
            store: false,
            generation_config: {
              thinking_level: 'low',
            },
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema,
            },
          },
          { timeout_ms: GEMINI_ATTEMPT_TIMEOUT_MS }
        ),
        new Promise<never>((_, reject) => {
          safetyTimer = setTimeout(
            () =>
              reject(
                Object.assign(new Error('The request timed out. Please try again.'), {
                  statusCode: 504,
                })
              ),
            GEMINI_ATTEMPT_TIMEOUT_MS + 3000
          );
        }),
      ]);

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new Error('The model returned an empty response for this document.');
      }

      const cleaned = rawText
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

      return JSON.parse(cleaned);
    } catch (err: unknown) {
      lastError = err;
      const timedOut = isTimeoutError(err);
      if (timedOut && timeoutRetries < 1 && attempt < 2) {
        timeoutRetries += 1;
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      if (!timedOut && isTransientNetworkError(err) && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 600 * Math.pow(2, attempt)));
        continue;
      }
      break;
    } finally {
      if (safetyTimer !== undefined) {
        clearTimeout(safetyTimer);
      }
    }
  }

  if (isTimeoutError(lastError)) {
    throw Object.assign(
      new Error('The request timed out while parsing this document. Please try again.'),
      { statusCode: 504 }
    );
  }
  throw lastError;
}

async function runGeminiParse(
  input: ContentBlock[],
  sourceHint: SourceLanguageHint,
  targetLanguage: TargetLanguageOption
): Promise<ParsedResumeData> {
  const parsedJson = await callGeminiJson(
    buildParseSystemInstruction(sourceHint, targetLanguage),
    input,
    RESUME_JSON_SCHEMA
  );
  const sanitized = sanitizeParsedResume(parsedJson);
  const sourceLanguage: DetectedLanguage =
    sanitized.sourceLanguage !== 'other'
      ? sanitized.sourceLanguage
      : sourceHint !== 'auto'
        ? sourceHint
        : 'other';
  const contentLanguage: DetectedLanguage =
    targetLanguage !== 'original' ? targetLanguage : sourceLanguage;
  return {
    ...sanitized,
    sourceLanguage,
    contentLanguage,
  };
}

function sendApiError(res: Response, err: unknown, fallback: string) {
  console.error('API error:', err);
  const status =
    typeof err === 'object' && err !== null && 'statusCode' in err
      ? Number((err as { statusCode?: unknown }).statusCode)
      : typeof err === 'object' && err !== null && 'status' in err
        ? Number((err as { status?: unknown }).status)
        : 500;
  const message = err instanceof Error ? err.message : fallback;

  const hasExplicitStatus = typeof err === 'object' && err !== null && 'statusCode' in err;

  if (message.includes('API_KEY_INVALID') || (status === 400 && !hasExplicitStatus)) {
    res.status(400).json({
      error:
        'Could not process this request or API key configuration. Verify your input and check Settings > Secrets.',
    });
    return;
  }
  if (status === 403 || message.includes('PERMISSION_DENIED')) {
    res.status(403).json({
      error: 'Gemini API permission denied. Please check your API key in Settings > Secrets.',
    });
    return;
  }
  if (!hasExplicitStatus && (status === 404 || message.includes('NOT_FOUND'))) {
    res.status(404).json({
      error: 'The parsing model or requested resource could not be found. Please try again shortly.',
    });
    return;
  }
  if (status === 429 || message.includes('RESOURCE_EXHAUSTED')) {
    res.status(429).json({
      error: 'Gemini API rate limit reached. Please wait a moment and try again.',
    });
    return;
  }
  if (status === 504 || isTimeoutError(err)) {
    res.status(504).json({
      error: 'The request timed out while parsing this document. Please try again.',
    });
    return;
  }

  const httpStatus = status >= 400 && status < 600 ? status : 500;
  res.status(httpStatus).json({ error: message || fallback });
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  await initializeClassifierStore();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/model/status', async (_req, res) => {
    try {
      const status = await getClassifierStatus();
      res.json(status);
    } catch (err) {
      sendApiError(res, err, 'Failed to load model status.');
    }
  });

  app.post('/api/model/train', async (req, res) => {
    if (!checkTrainRateLimit(req, res)) return;
    try {
      const payload = validateTrainRequest(req.body);
      const report = await trainClassifier(payload);
      const status = await getClassifierStatus();
      res.json({ report, history: status.history });
    } catch (err) {
      sendApiError(res, err, 'Failed to train classifier.');
    }
  });

  app.post('/api/model/predict', async (req, res) => {
    if (!checkRateLimit(req, res)) return;
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const text = cleanString(body.text, RESUME_LIMITS.maxPastedText);
    try {
      const prediction = await predictResumeCategory(text);
      res.json(prediction);
    } catch (err) {
      sendApiError(res, err, 'Failed to classify resume text.');
    }
  });

  app.get('/api/model/export-report', async (_req, res) => {
    try {
      const status = await getClassifierStatus();
      if (!status.activeReport) {
        res.status(404).json({ error: 'No trained evaluation report is available yet.' });
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="docket-evaluation-report.json"'
      );
      res.send(JSON.stringify(status.activeReport, null, 2));
    } catch (err) {
      sendApiError(res, err, 'Failed to export evaluation report.');
    }
  });

  app.post('/api/check-resume', upload.single('file'), async (req, res) => {
    if (!checkRateLimit(req, res)) return;
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please attach a resume file to inspect.' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const allowOcr = body.allowOcr !== 'false' && body.allowOcr !== false;
    try {
      const prepared = await prepareUploadedDocument(
        file.originalname || 'resume',
        file.mimetype || '',
        file.buffer,
        allowOcr
      );
      res.json(prepared.readiness);
    } catch (err) {
      sendApiError(res, err, 'Failed to inspect resume file.');
    }
  });

  app.post('/api/check-resume-text', (req, res) => {
    if (!checkRateLimit(req, res)) return;
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const text = cleanString(body.text, RESUME_LIMITS.maxPastedText);
    const label = cleanString(body.label, RESUME_LIMITS.maxFileName) || 'pasted-resume.txt';
    const allowOcr = body.allowOcr !== false;
    const readiness = buildReadinessReport(
      label,
      Buffer.byteLength(text, 'utf8'),
      { kind: 'text', mimeType: 'text/plain', formatLabel: 'Plain text' },
      text,
      {
        tableCount: 0,
        textBoxCount: 0,
        imageOrDrawingCount: 0,
        hasSelectableText: text.length >= 20,
        requiresOcr: false,
      },
      allowOcr
    );
    res.json(readiness);
  });

  app.post('/api/parse-resume', upload.single('file'), async (req, res) => {
    if (!checkRateLimit(req, res)) return;
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please attach a resume file to upload.' });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const sourceHint = normalizeSourceHint(body.sourceLanguage);
    const targetLanguage = normalizeTargetLanguage(body.targetLanguage);
    const parseMode = normalizeParseMode(body.parseMode);
    const allowOcr = body.allowOcr !== 'false' && body.allowOcr !== false;
    const normalizeOutput = body.normalizeOutput !== 'false' && body.normalizeOutput !== false;
    const locationOverride = cleanString(body.locationOverride, RESUME_LIMITS.maxLocation);

    try {
      const prepared = await prepareUploadedDocument(
        file.originalname || 'resume',
        file.mimetype || '',
        file.buffer,
        allowOcr
      );
      const { validated, extractedText, layout, readiness } = prepared;

      if (!readiness.canParse) {
        res.status(422).json({
          error: readiness.blockingReason || 'This document did not pass pre-parse checks.',
          readiness,
        });
        return;
      }

      const safeFileName =
        cleanString(path.basename(file.originalname || 'resume'), RESUME_LIMITS.maxFileName) ||
        'resume';

      if (parseMode === 'rules') {
        if (validated.kind === 'pdf' || validated.kind === 'image' || layout.requiresOcr) {
          res.status(422).json({
            error:
              'Rule-based offline mode requires selectable text files (DOCX, ODT, RTF, HTML, TXT, MD). Switch to Hybrid or AI / LLM mode for PDFs and images.',
            readiness,
          });
          return;
        }
        if (targetLanguage !== 'original') {
          res.status(422).json({
            error:
              'Rule-based offline mode keeps the original language. Switch to Hybrid or AI / LLM mode to translate.',
            readiness,
          });
          return;
        }
        const parsed = parseResumeRuleBased(extractedText, locationOverride);
        res.json({
          parsed,
          source: { fileName: safeFileName, mimeType: validated.mimeType, fileSize: file.size },
          readiness,
          parseModeUsed: 'rules',
          ocrUsed: false,
        });
        return;
      }

      let blocks: ContentBlock[];
      if (validated.kind === 'pdf') {
        const pdfStart = file.buffer.subarray(0, Math.min(file.buffer.length, 1024)).indexOf('%PDF-');
        const pdfBuffer = pdfStart > 0 ? file.buffer.subarray(pdfStart) : file.buffer;
        blocks = [
          {
            type: 'document',
            mime_type: 'application/pdf',
            data: pdfBuffer.toString('base64'),
          },
          {
            type: 'text',
            text: layout.requiresOcr
              ? 'Perform OCR on this scanned resume PDF and extract all skills, work experience, education, and candidate details.'
              : 'Parse this resume PDF and extract all skills, work experience, education, and candidate details.',
          },
        ];
      } else if (validated.kind === 'image') {
        blocks = [
          {
            type: 'image',
            mime_type: validated.mimeType as 'image/png' | 'image/jpeg' | 'image/webp',
            data: file.buffer.toString('base64'),
          },
          {
            type: 'text',
            text: 'Perform OCR on this resume image and extract all skills, work experience, education, and candidate details.',
          },
        ];
      } else {
        const promptText =
          parseMode === 'hybrid' ? stripReferencesForPrompt(extractedText) : extractedText;
        blocks = [
          {
            type: 'text',
            text: `Parse the following resume text extracted from a ${validated.formatLabel} file:\n\n${promptText}`,
          },
        ];
      }

      let parsed = await runGeminiParse(blocks, sourceHint, targetLanguage);
      if (normalizeOutput || parseMode === 'hybrid' || locationOverride) {
        parsed = normalizeParsedResume(parsed, locationOverride);
      }

      res.json({
        parsed,
        source: {
          fileName: safeFileName,
          mimeType: validated.mimeType,
          fileSize: file.size,
        },
        readiness,
        parseModeUsed: parseMode,
        ocrUsed: layout.requiresOcr,
      });
    } catch (err) {
      sendApiError(res, err, 'Failed to parse resume.');
    }
  });

  app.post('/api/parse-resume-text', async (req, res) => {
    if (!checkRateLimit(req, res)) return;
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const text = cleanString(body.text, RESUME_LIMITS.maxPastedText);
    const label = cleanString(body.label, RESUME_LIMITS.maxFileName) || 'pasted-resume.txt';
    const sourceHint = normalizeSourceHint(body.sourceLanguage);
    const targetLanguage = normalizeTargetLanguage(body.targetLanguage);
    const parseMode = normalizeParseMode(body.parseMode);
    const normalizeOutput = body.normalizeOutput !== false;
    const locationOverride = cleanString(body.locationOverride, RESUME_LIMITS.maxLocation);

    if (text.length < 30) {
      res.status(400).json({
        error: 'Please paste at least 30 characters of resume content before parsing.',
      });
      return;
    }

    const readiness = buildReadinessReport(
      label,
      Buffer.byteLength(text, 'utf8'),
      { kind: 'text', mimeType: 'text/plain', formatLabel: 'Plain text' },
      text,
      {
        tableCount: 0,
        textBoxCount: 0,
        imageOrDrawingCount: 0,
        hasSelectableText: true,
        requiresOcr: false,
      },
      true
    );

    try {
      if (parseMode === 'rules') {
        if (targetLanguage !== 'original') {
          res.status(422).json({
            error:
              'Rule-based offline mode keeps the original language. Switch to Hybrid or AI / LLM mode to translate.',
            readiness,
          });
          return;
        }
        const parsed = parseResumeRuleBased(text, locationOverride);
        res.json({
          parsed,
          source: {
            fileName: label,
            mimeType: 'text/plain',
            fileSize: Buffer.byteLength(text, 'utf8'),
          },
          readiness,
          parseModeUsed: 'rules',
          ocrUsed: false,
        });
        return;
      }

      const promptText = parseMode === 'hybrid' ? stripReferencesForPrompt(text) : text;
      let parsed = await runGeminiParse(
        [
          {
            type: 'text',
            text: `Parse the following resume text:\n\n${promptText}`,
          },
        ],
        sourceHint,
        targetLanguage
      );
      if (normalizeOutput || parseMode === 'hybrid' || locationOverride) {
        parsed = normalizeParsedResume(parsed, locationOverride);
      }

      res.json({
        parsed,
        source: {
          fileName: label,
          mimeType: 'text/plain',
          fileSize: Buffer.byteLength(text, 'utf8'),
        },
        readiness,
        parseModeUsed: parseMode,
        ocrUsed: false,
      });
    } catch (err) {
      sendApiError(res, err, 'Failed to parse resume.');
    }
  });

  app.post('/api/translate-resume', async (req, res) => {
    if (!checkRateLimit(req, res)) return;
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const targetLanguage = normalizeSupportedLanguage(body.targetLanguage);
    if (!targetLanguage) {
      res.status(400).json({
        error: 'Target language must be English (en), Spanish (es), or French (fr).',
      });
      return;
    }

    const sourceLanguage = normalizeDetectedLanguage(body.sourceLanguage);
    const content = sanitizeTranslationContent(body.resume);
    const targetName = LANG_NAMES[targetLanguage];
    const sourceClause =
      sourceLanguage !== 'other'
        ? `from ${LANG_NAMES[sourceLanguage]} `
        : '';

    const systemInstruction = [
      `You are a professional CV translator translating structured resume fields ${sourceClause}into natural, accurate ${targetName}.`,
      'Translate headline, summary, experience role titles, descriptive/domain/soft skill names, month/date labels (such as "Present", "Presente", "Présent"), experience highlights, education degree and field, country names in locations, and spokenLanguages.',
      'Preserve company proper names, university proper names, certification proper names where universally branded, numeric metrics, boolean flags (isCurrent), durationMonths, yearsMentioned, and exact array lengths/order.',
      'Preserve standard technical identifiers and software names (such as TypeScript, React, Python, SQL, PostgreSQL, Snowflake, dbt, AWS, Docker, Kubernetes, Figma, Jira).',
      'Keep skills[].category strictly in the exact English enum values: "Technical", "Tools", "Domain", "Languages", "Soft Skills".',
      'Never add, omit, or invent qualifications or experience.',
      'Return strictly valid JSON matching the requested schema.',
    ].join(' ');

    try {
      const raw = await callGeminiJson(
        systemInstruction,
        [
          {
            type: 'text',
            text: `Translate the following structured CV JSON into ${targetName}:\n\n${JSON.stringify({
              headline: content.headline,
              location: content.location,
              summary: content.summary,
              skills: content.skills,
              experience: content.experience,
              education: content.education,
              certifications: content.certifications,
              spokenLanguages: content.spokenLanguages,
            })}`,
          },
        ],
        TRANSLATION_JSON_SCHEMA
      );

      const translation = sanitizeTranslationContent(raw);
      res.json({ language: targetLanguage, translation });
    } catch (err) {
      sendApiError(res, err, 'Failed to translate resume.');
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'File exceeds the 10 MB upload limit.' });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    if (
      err instanceof SyntaxError &&
      'status' in err &&
      Number((err as { status?: unknown }).status) === 400 &&
      req.originalUrl.startsWith('/api')
    ) {
      res.status(400).json({ error: 'Invalid JSON request payload.' });
      return;
    }
    if (req.originalUrl.startsWith('/api')) {
      sendApiError(res, err, 'Internal server error.');
      return;
    }
    next(err);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use((req, res, next) => {
      if (req.method === 'GET' && (req.path === '/' || req.accepts('html') === 'html')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Docket server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
