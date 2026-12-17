import {
  Timestamp,
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from './firebase';
import { runWithVerifiedTokenRetry } from './firestoreHelpers';
import type {
  AuditAction,
  AuditLogEntry,
  DuplicatePolicy,
  IngestionChannel,
  ParseMode,
  PipelineSettings,
} from '../types/pipeline';
import { AUDIT_ACTIONS, DEFAULT_PIPELINE_SETTINGS } from '../types/pipeline';
import type { ParsedResumeData, ResumeRecord } from '../types/resume';

const SETTINGS_STORAGE_KEY = 'docket_pipeline_settings_v1';
const AUDIT_STORAGE_PREFIX = 'docket_audit_logs_v1_';
const AUDIT_LOGS_COLLECTION = 'auditLogs';
const MAX_LOCAL_AUDIT_LOGS = 150;

const VALID_PARSE_MODES = new Set<ParseMode>(['ai', 'hybrid', 'rules']);
const VALID_DUPLICATE_POLICIES = new Set<DuplicatePolicy>(['ask', 'skip', 'update', 'allow']);
const VALID_CHANNELS = new Set<IngestionChannel>(['upload', 'email', 'extension', 'api']);
const VALID_ACTIONS = new Set<AuditAction>(AUDIT_ACTIONS);

function clip(value: string, max: number): string {
  return value.trim().slice(0, max);
}

function timestampToMs(value: unknown): number {
  if (value instanceof Timestamp) return value.toMillis();
  if (
    value &&
    typeof value === 'object' &&
    'toMillis' in value &&
    typeof (value as { toMillis: unknown }).toMillis === 'function'
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export function loadPipelineSettings(): PipelineSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PIPELINE_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<Record<keyof PipelineSettings, unknown>>;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PIPELINE_SETTINGS };

    return {
      parseMode: VALID_PARSE_MODES.has(parsed.parseMode as ParseMode)
        ? (parsed.parseMode as ParseMode)
        : DEFAULT_PIPELINE_SETTINGS.parseMode,
      allowOcr:
        typeof parsed.allowOcr === 'boolean'
          ? parsed.allowOcr
          : DEFAULT_PIPELINE_SETTINGS.allowOcr,
      normalizeOutput:
        typeof parsed.normalizeOutput === 'boolean'
          ? parsed.normalizeOutput
          : DEFAULT_PIPELINE_SETTINGS.normalizeOutput,
      duplicatePolicy: VALID_DUPLICATE_POLICIES.has(parsed.duplicatePolicy as DuplicatePolicy)
        ? (parsed.duplicatePolicy as DuplicatePolicy)
        : DEFAULT_PIPELINE_SETTINGS.duplicatePolicy,
      defaultChannel: VALID_CHANNELS.has(parsed.defaultChannel as IngestionChannel)
        ? (parsed.defaultChannel as IngestionChannel)
        : DEFAULT_PIPELINE_SETTINGS.defaultChannel,
      complianceAccepted:
        typeof parsed.complianceAccepted === 'boolean' ? parsed.complianceAccepted : false,
      complianceAcceptedAt:
        typeof parsed.complianceAcceptedAt === 'string' && parsed.complianceAcceptedAt.length <= 40
          ? parsed.complianceAcceptedAt
          : null,
    };
  } catch {
    return { ...DEFAULT_PIPELINE_SETTINGS };
  }
}

export function savePipelineSettings(settings: PipelineSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function normalizeAuditEntry(raw: unknown): AuditLogEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const id = typeof item.id === 'string' ? clip(item.id, 128) : '';
  const action = item.action as AuditAction;
  const channel = item.channel as IngestionChannel;
  if (!id || !VALID_ACTIONS.has(action)) return null;
  return {
    id,
    ownerId: typeof item.ownerId === 'string' ? clip(item.ownerId, 128) : 'local',
    actor: typeof item.actor === 'string' && item.actor.trim() ? clip(item.actor, 200) : 'User',
    action,
    target: typeof item.target === 'string' ? clip(item.target, 200) : '',
    channel: VALID_CHANNELS.has(channel) ? channel : 'upload',
    detail: typeof item.detail === 'string' ? clip(item.detail, 500) : '',
    createdAtMs:
      typeof item.createdAtMs === 'number' && Number.isFinite(item.createdAtMs)
        ? item.createdAtMs
        : Date.now(),
    persisted: Boolean(item.persisted),
  };
}

export function loadLocalAuditLogs(scopeKey: string): AuditLogEntry[] {
  try {
    const raw = window.localStorage.getItem(`${AUDIT_STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeAuditEntry)
      .filter((entry): entry is AuditLogEntry => entry !== null)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, MAX_LOCAL_AUDIT_LOGS);
  } catch {
    return [];
  }
}

export function saveLocalAuditLogs(scopeKey: string, entries: AuditLogEntry[]): void {
  try {
    const trimmed = entries.slice(0, MAX_LOCAL_AUDIT_LOGS);
    window.localStorage.setItem(`${AUDIT_STORAGE_PREFIX}${scopeKey}`, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export async function loadCloudAuditLogs(uid: string): Promise<AuditLogEntry[]> {
  try {
    const q = query(
      collection(db, AUDIT_LOGS_COLLECTION),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    const entries: AuditLogEntry[] = [];
    for (const d of snap.docs) {
      const raw = d.data() as Record<string, unknown>;
      const normalized = normalizeAuditEntry({
        id: d.id,
        ownerId: raw.ownerId,
        actor: raw.actor,
        action: raw.action,
        target: raw.target,
        channel: raw.channel,
        detail: raw.detail,
        createdAtMs: timestampToMs(raw.createdAt),
        persisted: true,
      });
      if (normalized) entries.push(normalized);
    }
    entries.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return entries;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, AUDIT_LOGS_COLLECTION);
  }
}

export async function appendCloudAuditLog(
  uid: string,
  actor: string,
  action: AuditAction,
  target: string,
  channel: IngestionChannel,
  detail: string
): Promise<string> {
  const safeAction: AuditAction = VALID_ACTIONS.has(action) ? action : 'parse';
  const safeChannel: IngestionChannel = VALID_CHANNELS.has(channel) ? channel : 'upload';
  const ref = doc(collection(db, AUDIT_LOGS_COLLECTION));
  const path = `${AUDIT_LOGS_COLLECTION}/${ref.id}`;
  try {
    await runWithVerifiedTokenRetry(() =>
      setDoc(ref, {
        ownerId: clip(uid, 128),
        actor: clip(actor, 200) || 'User',
        action: safeAction,
        target: clip(target, 200),
        channel: safeChannel,
        detail: clip(detail, 500),
        createdAt: serverTimestamp(),
      })
    );
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export function mergeAuditLogs(
  primary: AuditLogEntry[],
  secondary: AuditLogEntry[]
): AuditLogEntry[] {
  const map = new Map<string, AuditLogEntry>();
  for (const entry of secondary) {
    map.set(entry.id, entry);
  }
  for (const entry of primary) {
    map.set(entry.id, entry);
  }
  return Array.from(map.values())
    .sort((a, b) => b.createdAtMs - a.createdAtMs)
    .slice(0, MAX_LOCAL_AUDIT_LOGS);
}

export interface DuplicateMatch {
  match: ResumeRecord;
  reason: string;
}

function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

export function findDuplicateResume(
  parsed: ParsedResumeData,
  fileName: string,
  existingResumes: ResumeRecord[]
): DuplicateMatch | null {
  const email = parsed.email.trim().toLowerCase();
  const phoneDigits = digitsOnly(parsed.phone);
  const fullName = parsed.fullName.trim().toLowerCase();
  const normalizedFile = fileName.trim().toLowerCase();

  for (const existing of existingResumes) {
    if (email && email.includes('@') && existing.email.trim().toLowerCase() === email) {
      return { match: existing, reason: `matching email (${parsed.email.trim()})` };
    }
    if (phoneDigits.length >= 8 && digitsOnly(existing.phone) === phoneDigits) {
      return { match: existing, reason: `matching phone (${parsed.phone.trim()})` };
    }
    if (
      fullName.length >= 3 &&
      fullName !== 'unnamed candidate' &&
      normalizedFile.length > 0 &&
      normalizedFile !== 'pasted-resume.txt' &&
      existing.fullName.trim().toLowerCase() === fullName &&
      existing.sourceFileName.trim().toLowerCase() === normalizedFile
    ) {
      return { match: existing, reason: 'same candidate name and source filename' };
    }
  }
  return null;
}
