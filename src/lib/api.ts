import type {
  DetectedLanguage,
  ParseApiResponse,
  ParseOptions,
  ResumeTranslationContent,
  SupportedLanguage,
  TranslateApiResponse,
} from '../types/resume';
import type {
  ModelPredictionResponse,
  ModelStatusResponse,
  TrainRequestPayload,
  TrainedModelReport,
  TrainingRunHistoryItem,
} from '../types/model';
import type { DocumentReadinessReport } from '../types/pipeline';

async function readJsonResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    const message =
      data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed with status ${res.status}.`;
    throw new Error(message);
  }
  return data as T;
}

const CLIENT_TIMEOUT_MS = 60000;
const TRAIN_TIMEOUT_MS = 150000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = CLIENT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('The request took too long and timed out. Please try again.');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function parseResumeFile(
  file: File,
  options?: ParseOptions
): Promise<ParseApiResponse> {
  const formData = new FormData();
  formData.append('file', file);
  if (options?.sourceLanguage && options.sourceLanguage !== 'auto') {
    formData.append('sourceLanguage', options.sourceLanguage);
  }
  if (options?.targetLanguage && options.targetLanguage !== 'original') {
    formData.append('targetLanguage', options.targetLanguage);
  }
  if (options?.parseMode) {
    formData.append('parseMode', options.parseMode);
  }
  if (options?.allowOcr !== undefined) {
    formData.append('allowOcr', String(options.allowOcr));
  }
  if (options?.normalizeOutput !== undefined) {
    formData.append('normalizeOutput', String(options.normalizeOutput));
  }
  if (options?.locationOverride) {
    formData.append('locationOverride', options.locationOverride);
  }
  const res = await fetchWithTimeout('/api/parse-resume', {
    method: 'POST',
    body: formData,
  });
  return readJsonResponse<ParseApiResponse>(res);
}

export async function parseResumeText(
  text: string,
  label?: string,
  options?: ParseOptions
): Promise<ParseApiResponse> {
  const res = await fetchWithTimeout('/api/parse-resume-text', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text,
      label,
      sourceLanguage: options?.sourceLanguage ?? 'auto',
      targetLanguage: options?.targetLanguage ?? 'original',
      parseMode: options?.parseMode ?? 'hybrid',
      normalizeOutput: options?.normalizeOutput ?? true,
      locationOverride: options?.locationOverride ?? '',
    }),
  });
  return readJsonResponse<ParseApiResponse>(res);
}

export async function checkResumeFile(
  file: File,
  allowOcr: boolean
): Promise<DocumentReadinessReport> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('allowOcr', String(allowOcr));
  const res = await fetchWithTimeout('/api/check-resume', { method: 'POST', body: formData }, 25000);
  return readJsonResponse<DocumentReadinessReport>(res);
}

export async function checkResumeText(
  text: string,
  label?: string
): Promise<DocumentReadinessReport> {
  const res = await fetchWithTimeout(
    '/api/check-resume-text',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, label }),
    },
    15000
  );
  return readJsonResponse<DocumentReadinessReport>(res);
}

export async function translateResume(
  content: ResumeTranslationContent,
  targetLanguage: SupportedLanguage,
  sourceLanguage?: DetectedLanguage
): Promise<TranslateApiResponse> {
  const res = await fetchWithTimeout('/api/translate-resume', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      resume: content,
      targetLanguage,
      sourceLanguage: sourceLanguage ?? 'other',
    }),
  });
  return readJsonResponse<TranslateApiResponse>(res);
}

export async function getModelStatus(): Promise<ModelStatusResponse> {
  const res = await fetchWithTimeout('/api/model/status', { method: 'GET' }, 15000);
  return readJsonResponse<ModelStatusResponse>(res);
}

export async function trainModel(
  payload: TrainRequestPayload
): Promise<{ report: TrainedModelReport; history: TrainingRunHistoryItem[] }> {
  const res = await fetchWithTimeout(
    '/api/model/train',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    TRAIN_TIMEOUT_MS
  );
  return readJsonResponse<{ report: TrainedModelReport; history: TrainingRunHistoryItem[] }>(res);
}

export async function predictCategory(text: string): Promise<ModelPredictionResponse> {
  const res = await fetchWithTimeout(
    '/api/model/predict',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    },
    15000
  );
  return readJsonResponse<ModelPredictionResponse>(res);
}
