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

const API_BASE = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
const CLIENT_TIMEOUT_MS = 90000;
const TRAIN_TIMEOUT_MS = 150000;

function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE}${normalized}`;
}

async function tryParseJson(res: Response): Promise<{ isJson: boolean; data: unknown }> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    return { isJson: false, data: null };
  }
  try {
    return { isJson: true, data: await res.json() };
  } catch {
    return { isJson: false, data: null };
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = CLIENT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      credentials: 'same-origin',
      redirect: 'follow',
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('The request took too long and timed out. Please try again.');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

async function requestJson<T>(
  path: string,
  buildInit: () => RequestInit,
  timeoutMs = CLIENT_TIMEOUT_MS
): Promise<T> {
  const url = apiUrl(path);
  let lastRes: Response | null = null;
  let lastParsed: { isJson: boolean; data: unknown } = { isJson: false, data: null };

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetchWithTimeout(url, buildInit(), timeoutMs);
    const parsed = await tryParseJson(res);
    lastRes = res;
    lastParsed = parsed;

    const jsonError =
      parsed.isJson &&
      parsed.data &&
      typeof parsed.data === 'object' &&
      typeof (parsed.data as { error?: unknown }).error === 'string'
        ? (parsed.data as { error: string }).error
        : null;

    if (res.ok) {
      if (!parsed.isJson || parsed.data === null) {
        throw new Error(
          'Received an unexpected response from the server. Your session may have expired — refresh the page and try again.'
        );
      }
      return parsed.data as T;
    }

    // Retry once when a proxy or restarting server returns a non-JSON 404/502/503.
    const isColdStartProxyError =
      !jsonError && (res.status === 404 || res.status === 502 || res.status === 503);
    if (isColdStartProxyError && attempt === 0) {
      await new Promise((resolve) => window.setTimeout(resolve, res.status === 404 ? 1200 : 1500));
      continue;
    }

    if (jsonError) {
      throw new Error(jsonError);
    }
    if (res.status === 404) {
      throw new Error(
        'The resume parsing service could not be reached (404). Refresh the page and try uploading again. If you are viewing a shared or published link, republish or wait for the backend server to finish starting.'
      );
    }
    if (res.status === 413) {
      throw new Error(
        'This file is too large for the server to accept. Please upload a file under 4 MB or compress it and try again.'
      );
    }
    if (res.status === 502 || res.status === 503) {
      throw new Error(
        'The server is waking up or temporarily unavailable. Please wait a moment and try again.'
      );
    }
    if (res.status === 504) {
      throw new Error('The request timed out while processing your resume. Please try again.');
    }
    throw new Error(`Request failed with status ${res.status}.`);
  }

  if (lastParsed.isJson && lastParsed.data !== null && lastRes?.ok) {
    return lastParsed.data as T;
  }
  throw new Error(`Request failed with status ${lastRes?.status ?? 'unknown'}.`);
}

export async function parseResumeFile(
  file: File,
  options?: ParseOptions
): Promise<ParseApiResponse> {
  return requestJson<ParseApiResponse>('/api/parse-resume', () => {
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
    return { method: 'POST', body: formData };
  });
}

export async function parseResumeText(
  text: string,
  label?: string,
  options?: ParseOptions
): Promise<ParseApiResponse> {
  const payload = JSON.stringify({
    text,
    label,
    sourceLanguage: options?.sourceLanguage ?? 'auto',
    targetLanguage: options?.targetLanguage ?? 'original',
    parseMode: options?.parseMode ?? 'hybrid',
    normalizeOutput: options?.normalizeOutput ?? true,
    locationOverride: options?.locationOverride ?? '',
  });
  return requestJson<ParseApiResponse>('/api/parse-resume-text', () => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
  }));
}

export async function checkResumeFile(
  file: File,
  allowOcr: boolean
): Promise<DocumentReadinessReport> {
  return requestJson<DocumentReadinessReport>(
    '/api/check-resume',
    () => {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('allowOcr', String(allowOcr));
      return { method: 'POST', body: formData };
    },
    25000
  );
}

export async function checkResumeText(
  text: string,
  label?: string
): Promise<DocumentReadinessReport> {
  const payload = JSON.stringify({ text, label });
  return requestJson<DocumentReadinessReport>(
    '/api/check-resume-text',
    () => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    }),
    15000
  );
}

export async function translateResume(
  content: ResumeTranslationContent,
  targetLanguage: SupportedLanguage,
  sourceLanguage?: DetectedLanguage
): Promise<TranslateApiResponse> {
  const payload = JSON.stringify({
    resume: content,
    targetLanguage,
    sourceLanguage: sourceLanguage ?? 'other',
  });
  return requestJson<TranslateApiResponse>('/api/translate-resume', () => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
  }));
}

export async function getModelStatus(): Promise<ModelStatusResponse> {
  return requestJson<ModelStatusResponse>('/api/model/status', () => ({ method: 'GET' }), 15000);
}

export async function trainModel(
  payload: TrainRequestPayload
): Promise<{ report: TrainedModelReport; history: TrainingRunHistoryItem[] }> {
  const body = JSON.stringify(payload);
  return requestJson<{ report: TrainedModelReport; history: TrainingRunHistoryItem[] }>(
    '/api/model/train',
    () => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    }),
    TRAIN_TIMEOUT_MS
  );
}

export async function predictCategory(text: string): Promise<ModelPredictionResponse> {
  const body = JSON.stringify({ text });
  return requestJson<ModelPredictionResponse>(
    '/api/model/predict',
    () => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    }),
    15000
  );
}
