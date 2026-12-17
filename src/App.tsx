import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, reload, sendEmailVerification, signOut, type User } from 'firebase/auth';
import { AlertCircle, ChevronRight, Download, Loader2, Menu, Upload, X } from 'lucide-react';
import { DashboardView } from './components/DashboardView';
import { DownloadsView } from './components/DownloadsView';
import { LoginPage } from './components/LoginPage';
import { ModelTrainingView } from './components/ModelTrainingView';
import { ResumeDetailView } from './components/ResumeDetailView';
import { ResumeViewerModal } from './components/ResumeViewerModal';
import { ResumesTableView } from './components/ResumesTableView';
import { Sidebar, type NavTab } from './components/Sidebar';
import { SkillsIndexView } from './components/SkillsIndexView';
import { StandardsView } from './components/StandardsView';
import { UploadView } from './components/UploadView';
import {
  checkResumeText,
  getModelStatus,
  parseResumeFile,
  parseResumeText,
  translateResume,
} from './lib/api';
import {
  appendCloudAuditLog,
  findDuplicateResume,
  loadCloudAuditLogs,
  loadLocalAuditLogs,
  loadPipelineSettings,
  mergeAuditLogs,
  saveLocalAuditLogs,
  savePipelineSettings,
} from './lib/auditLog';
import { applyTranslationToResume, downloadResumeJson, downloadResumesCsv } from './lib/export';
import { auth } from './lib/firebase';
import { formatFirestoreError } from './lib/firestoreHelpers';
import {
  clearResumeTranslations,
  createResume,
  deleteResume,
  loadResumeTranslations,
  saveResumeTranslation,
  subscribeUserResumes,
  updateResumeNotes,
  updateResumeProfile,
  updateResumeStage,
} from './lib/resumesStore';
import {
  deleteUploadedFile,
  listUploadedFileIds,
  moveUploadedFile,
  saveUploadedFile,
  type StoredUploadedFile,
} from './lib/uploadedFilesStore';
import { RESUME_LIMITS, getUnsupportedFileExtensionError } from './lib/validation';
import type {
  AuditAction,
  AuditLogEntry,
  DocumentReadinessReport,
  IngestionChannel,
  PipelineSettings,
} from './types/pipeline';
import { PARSE_MODE_LABELS } from './types/pipeline';
import type {
  DetectedLanguage,
  ParseApiResponse,
  ParseOptions,
  ParsedResumeData,
  ResumeRecord,
  ResumeSource,
  ResumeTranslation,
  ReviewStage,
  SupportedLanguage,
  UploadQueueItem,
} from './types/resume';
import { LANGUAGE_LABELS, REVIEW_STAGE_LABELS } from './types/resume';
import type {
  ModelStatusResponse,
  TrainedModelReport,
  TrainingRunHistoryItem,
} from './types/model';

function makeClientId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
  return `${prefix}_${Date.now()}_${rand}`;
}

type TranslationMap = Partial<Record<SupportedLanguage, ResumeTranslation>>;
type ViewerTarget =
  | { kind: 'resume'; id: string; initialLanguage?: DetectedLanguage }
  | { kind: 'queue'; file: StoredUploadedFile };

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [guestMode, setGuestMode] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);
  const [verifyingBusy, setVerifyingBusy] = useState(false);
  const [verificationSent, setVerificationSent] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  const [savedResumes, setSavedResumes] = useState<ResumeRecord[]>([]);
  const [localDrafts, setLocalDrafts] = useState<ResumeRecord[]>([]);
  const [loadingResumes, setLoadingResumes] = useState(false);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [selectedResumeId, setSelectedResumeId] = useState<string | null>(null);
  const [skillFilter, setSkillFilter] = useState<string | null>(null);
  const [stageFilterRequest, setStageFilterRequest] = useState<'all' | ReviewStage>('all');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);

  const [translationsByResume, setTranslationsByResume] = useState<Record<string, TranslationMap>>({});
  const [activeLanguage, setActiveLanguage] = useState<DetectedLanguage>('other');
  const [translatingTo, setTranslatingTo] = useState<SupportedLanguage | null>(null);
  const [translationError, setTranslationError] = useState<string | null>(null);

  const [modelStatus, setModelStatus] = useState<ModelStatusResponse | null>(null);
  const [modelLoading, setModelLoading] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);

  const [settings, setSettings] = useState<PipelineSettings>(() => loadPipelineSettings());
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);

  const [availableFileIds, setAvailableFileIds] = useState<Set<string>>(() => new Set());
  const [availableQueueFileIds, setAvailableQueueFileIds] = useState<Set<string>>(() => new Set());
  const [storedFileVersion, setStoredFileVersion] = useState(0);
  const [viewerTarget, setViewerTarget] = useState<ViewerTarget | null>(null);

  const userRef = useRef<User | null>(null);
  userRef.current = user;
  const settingsRef = useRef<PipelineSettings>(settings);
  settingsRef.current = settings;
  const queueRef = useRef<UploadQueueItem[]>(queue);
  queueRef.current = queue;
  const queueFilesRef = useRef<Map<string, StoredUploadedFile>>(new Map());
  const translationsByResumeRef = useRef<Record<string, TranslationMap>>(translationsByResume);
  translationsByResumeRef.current = translationsByResume;
  const resumesRef = useRef<ResumeRecord[]>([]);
  const updateProfileRef = useRef<
    ((id: string, data: ParsedResumeData, opts?: { skipAudit?: boolean }) => Promise<void>) | null
  >(null);
  const loadedTranslationsRef = useRef<Set<string>>(new Set());

  if (fatalError) {
    throw fatalError;
  }

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setEmailVerified(Boolean(nextUser?.emailVerified));
      setVerificationSent(false);
      setAuthReady(true);
      if (!nextUser) {
        setSavedResumes([]);
        setLoadingResumes(false);
        loadedTranslationsRef.current.clear();
        return;
      }
      if (nextUser.emailVerified) {
        void nextUser
          .getIdTokenResult()
          .then((result) => {
            if (result.claims.email_verified !== true) {
              return nextUser.getIdToken(true);
            }
            return undefined;
          })
          .catch(() => null);
      }
    });
    return unsubscribe;
  }, []);

  const refreshModelStatus = useCallback(async () => {
    setModelLoading(true);
    setModelError(null);
    try {
      const next = await getModelStatus();
      setModelStatus(next);
    } catch (err) {
      setModelError(err instanceof Error ? err.message : 'Unable to reach the model server.');
    } finally {
      setModelLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady || (!user && !guestMode)) return;
    void refreshModelStatus();
  }, [authReady, user, guestMode, refreshModelStatus]);

  useEffect(() => {
    let cancelled = false;
    void listUploadedFileIds().then((ids) => {
      if (!cancelled) setAvailableFileIds(ids);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const recordAudit = useCallback(
    (
      action: AuditAction,
      target: string,
      detail: string,
      channel?: IngestionChannel
    ) => {
      const currentUser = userRef.current;
      const scope = currentUser ? currentUser.uid : 'guest';
      const actor = (currentUser?.email || currentUser?.displayName || 'Guest').slice(0, 200);
      const resolvedChannel = channel ?? settingsRef.current.defaultChannel;
      const tempId = makeClientId('log');
      const entry: AuditLogEntry = {
        id: tempId,
        ownerId: currentUser?.uid ?? 'local',
        actor,
        action,
        target: target.slice(0, 200),
        channel: resolvedChannel,
        detail: detail.slice(0, 500),
        createdAtMs: Date.now(),
        persisted: false,
      };
      setAuditLogs((prev) => {
        const next = mergeAuditLogs([entry], prev);
        saveLocalAuditLogs(scope, next);
        return next;
      });
      if (currentUser && currentUser.emailVerified) {
        void appendCloudAuditLog(
          currentUser.uid,
          actor,
          action,
          entry.target,
          resolvedChannel,
          entry.detail
        )
          .then((cloudId) => {
            if (userRef.current?.uid !== currentUser.uid) return;
            setAuditLogs((prev) => {
              const updated = prev.map((item) =>
                item.id === tempId ? { ...item, id: cloudId, persisted: true } : item
              );
              saveLocalAuditLogs(scope, updated);
              return updated;
            });
          })
          .catch((err) => {
            console.error('Audit log write failed:', err);
          });
      }
    },
    []
  );

  const handleUpdateSettings = useCallback(
    (patch: Partial<PipelineSettings>) => {
      const prev = settingsRef.current;
      const next: PipelineSettings = { ...prev, ...patch };
      settingsRef.current = next;
      setSettings(next);
      savePipelineSettings(next);
      if (
        patch.complianceAccepted !== undefined &&
        patch.complianceAccepted !== prev.complianceAccepted
      ) {
        recordAudit(
          'compliance_update',
          'Data-protection terms',
          patch.complianceAccepted
            ? 'Confirmed authorization to process candidate resumes'
            : 'Withdrew processing authorization'
        );
      }
    },
    [recordAudit]
  );

  const handleModelTrained = useCallback(
    (report: TrainedModelReport, history: TrainingRunHistoryItem[]) => {
      setModelStatus((prev) => ({
        hasModel: true,
        isTraining: false,
        activeReport: report,
        history,
        datasets: prev?.datasets ?? [],
      }));
      recordAudit(
        'model_train',
        report.dataset.id,
        `${report.winningModel.label} · ${report.split.counts.train}/${report.split.counts.val}/${report.split.counts.test} · Test ${(report.testMetrics.accuracy * 100).toFixed(1)}%`
      );
    },
    [recordAudit]
  );

  const uid = user?.uid ?? null;
  const auditScope = uid ? uid : guestMode ? 'guest' : null;

  useEffect(() => {
    if (!authReady || !auditScope) {
      setAuditLogs([]);
      setAuditLoading(false);
      return;
    }
    const local = loadLocalAuditLogs(auditScope);
    setAuditLogs(local);
    if (!uid) {
      setAuditLoading(false);
      return;
    }
    let cancelled = false;
    setAuditLoading(true);
    void loadCloudAuditLogs(uid)
      .then((cloud) => {
        if (cancelled) return;
        const merged = mergeAuditLogs(cloud, local);
        saveLocalAuditLogs(uid, merged);
        setAuditLogs(merged);
      })
      .catch((err) => {
        if (!cancelled) console.error('Failed to load cloud audit logs:', err);
      })
      .finally(() => {
        if (!cancelled) setAuditLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, auditScope, uid]);

  useEffect(() => {
    if (!authReady || !uid) return;
    setLoadingResumes(true);
    const unsubscribe = subscribeUserResumes(
      uid,
      (items) => {
        setSavedResumes(items);
        setLoadingResumes(false);
      },
      (err) => {
        setLoadingResumes(false);
        setFatalError(err);
      }
    );
    return unsubscribe;
  }, [authReady, uid]);

  const allResumes = useMemo(() => {
    const merged = [...localDrafts, ...savedResumes];
    merged.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return merged;
  }, [localDrafts, savedResumes]);
  resumesRef.current = allResumes;

  const uniqueSkillCount = useMemo(() => {
    const set = new Set<string>();
    for (const r of allResumes) {
      for (const s of r.skillNames) set.add(s);
    }
    return set.size;
  }, [allResumes]);

  const selectedResume = useMemo(
    () => (selectedResumeId ? allResumes.find((r) => r.id === selectedResumeId) ?? null : null),
    [allResumes, selectedResumeId]
  );

  // Sync active language and fetch cached translations once when selecting a saved resume
  const selectedId = selectedResume?.id ?? null;
  const selectedContentLang = selectedResume?.contentLanguage ?? 'other';
  const selectedIsDraft = Boolean(selectedResume?.isLocalDraft);

  useEffect(() => {
    setActiveLanguage(selectedContentLang);
    setTranslatingTo(null);
    setTranslationError(null);
  }, [selectedId, selectedContentLang]);

  const ensureTranslationsLoaded = useCallback(async (resume: ResumeRecord): Promise<void> => {
    const currentUid = userRef.current?.uid ?? null;
    if (resume.isLocalDraft || !currentUid) return;
    const cacheKey = `${currentUid}:${resume.id}`;
    if (loadedTranslationsRef.current.has(cacheKey)) return;
    loadedTranslationsRef.current.add(cacheKey);
    try {
      const loaded = await loadResumeTranslations(resume.id, currentUid);
      setTranslationsByResume((prev) => {
        const merged = { ...loaded, ...(prev[resume.id] ?? {}) };
        const next = { ...prev, [resume.id]: merged };
        translationsByResumeRef.current = next;
        return next;
      });
    } catch (err) {
      loadedTranslationsRef.current.delete(cacheKey);
      console.error(err);
    }
  }, []);

  useEffect(() => {
    if (!selectedResume || selectedIsDraft || !uid) return;
    void ensureTranslationsLoaded(selectedResume);
  }, [selectedId, selectedIsDraft, uid, selectedResume, ensureTranslationsLoaded]);

  const displayedSelectedResume = useMemo(() => {
    if (!selectedResume) return null;
    return applyTranslationToResume(
      selectedResume,
      activeLanguage,
      translationsByResume[selectedResume.id]
    );
  }, [selectedResume, activeLanguage, translationsByResume]);

  const handleOpenLogin = useCallback(() => {
    setBannerError(null);
    setGuestMode(false);
  }, []);

  const handleSignOut = useCallback(async () => {
    setAuthBusy(true);
    setBannerError(null);
    try {
      await signOut(auth);
      setSelectedResumeId(null);
      setGuestMode(false);
    } catch {
      setBannerError('Unable to sign out right now.');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleResendVerification = useCallback(async () => {
    const current = auth.currentUser;
    if (!current || verifyingBusy) return;
    setVerifyingBusy(true);
    setBannerError(null);
    try {
      await sendEmailVerification(current);
      setVerificationSent(true);
    } catch {
      setBannerError('Unable to resend the verification email right now. Try again shortly.');
    } finally {
      setVerifyingBusy(false);
    }
  }, [verifyingBusy]);

  const handleRefreshVerification = useCallback(async () => {
    const current = auth.currentUser;
    if (!current || verifyingBusy) return;
    setVerifyingBusy(true);
    setBannerError(null);
    try {
      await reload(current);
      await current.getIdToken(true);
      setEmailVerified(Boolean(current.emailVerified));
      if (!current.emailVerified) {
        setBannerError('Email is not verified yet. Open the link we sent to your inbox and check again.');
      }
    } catch {
      setBannerError('Could not refresh verification status.');
    } finally {
      setVerifyingBusy(false);
    }
  }, [verifyingBusy]);

  const updateQueueItem = useCallback((id: string, patch: Partial<UploadQueueItem>) => {
    setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const storeParsedResult = useCallback(
    async (parsed: ParsedResumeData, source: ResumeSource): Promise<{ id: string; isLocalDraft: boolean }> => {
      const currentUser = userRef.current;
      const now = Date.now();
      if (currentUser && currentUser.emailVerified) {
        const newId = await createResume(currentUser.uid, parsed, source);
        const optimistic: ResumeRecord = {
          id: newId,
          ownerId: currentUser.uid,
          sourceFileName: source.fileName,
          sourceMimeType: source.mimeType,
          sourceFileSize: source.fileSize,
          ...parsed,
          reviewStage: 'new',
          notes: '',
          createdAtMs: now,
          updatedAtMs: now,
          isLocalDraft: false,
        };
        resumesRef.current = [optimistic, ...resumesRef.current.filter((r) => r.id !== newId)];
        setSavedResumes((prev) => [optimistic, ...prev.filter((r) => r.id !== newId)]);
        return { id: newId, isLocalDraft: false };
      }
      const draft: ResumeRecord = {
        id: makeClientId('draft'),
        ownerId: 'local',
        sourceFileName: source.fileName,
        sourceMimeType: source.mimeType,
        sourceFileSize: source.fileSize,
        ...parsed,
        reviewStage: 'new',
        notes: '',
        createdAtMs: now,
        updatedAtMs: now,
        isLocalDraft: true,
      };
      resumesRef.current = [draft, ...resumesRef.current];
      setLocalDrafts((prev) => [draft, ...prev]);
      return { id: draft.id, isLocalDraft: true };
    },
    []
  );

  const persistSourceBlobForResume = useCallback(
    async (resumeId: string, blob: Blob, meta: { fileName: string; mimeType: string }) => {
      await saveUploadedFile(resumeId, blob, meta);
      setAvailableFileIds((prev) => {
        if (prev.has(resumeId)) return prev;
        const next = new Set(prev);
        next.add(resumeId);
        return next;
      });
      setStoredFileVersion((v) => v + 1);
    },
    []
  );

  const processSingleJob = useCallback(
    async (
      queueId: string,
      options: ParseOptions,
      executor: () => Promise<ParseApiResponse>,
      sourceBlob?: Blob
    ) => {
      updateQueueItem(queueId, { status: 'parsing' });
      const channel = options.channel ?? settingsRef.current.defaultChannel;
      try {
        const { parsed, source, readiness, parseModeUsed, ocrUsed } = await executor();
        const duplicate = findDuplicateResume(parsed, source.fileName, resumesRef.current);
        const policy = settingsRef.current.duplicatePolicy;
        const modeLabel = parseModeUsed ? PARSE_MODE_LABELS[parseModeUsed] : 'Hybrid';

        if (duplicate && policy === 'ask') {
          updateQueueItem(queueId, {
            status: 'duplicate',
            candidateName: parsed.fullName,
            skillCount: parsed.skills.length,
            yearsExperience: parsed.totalYearsExperience,
            sourceLanguage: parsed.sourceLanguage,
            contentLanguage: parsed.contentLanguage,
            readiness,
            parseModeUsed,
            ocrUsed,
            channel,
            duplicateOfId: duplicate.match.id,
            duplicateOfName: duplicate.match.fullName,
            duplicateReason: duplicate.reason,
            pendingParsed: parsed,
            pendingSource: source,
          });
          return;
        }

        if (duplicate && policy === 'skip') {
          updateQueueItem(queueId, {
            status: 'done',
            resumeId: duplicate.match.id,
            candidateName: parsed.fullName,
            skillCount: parsed.skills.length,
            yearsExperience: parsed.totalYearsExperience,
            sourceLanguage: parsed.sourceLanguage,
            contentLanguage: parsed.contentLanguage,
            readiness,
            parseModeUsed,
            ocrUsed,
            channel,
            duplicateOutcome: 'skipped',
          });
          recordAudit(
            'duplicate_skip',
            parsed.fullName,
            `Skipped ${source.fileName} (${duplicate.reason})`,
            channel
          );
          return;
        }

        if (duplicate && policy === 'update') {
          const currentUser = userRef.current;
          if (!duplicate.match.isLocalDraft && currentUser && !currentUser.emailVerified) {
            updateQueueItem(queueId, {
              status: 'error',
              error: 'Verify your email before updating a saved profile.',
              readiness,
              parseModeUsed,
              ocrUsed,
            });
            return;
          }
          updateQueueItem(queueId, { status: 'saving', candidateName: parsed.fullName });
          await updateProfileRef.current?.(duplicate.match.id, parsed, { skipAudit: true });
          if (sourceBlob) {
            await persistSourceBlobForResume(duplicate.match.id, sourceBlob, {
              fileName: source.fileName,
              mimeType: source.mimeType,
            });
          }
          resumesRef.current = resumesRef.current.map((r) =>
            r.id === duplicate.match.id ? { ...r, ...parsed, updatedAtMs: Date.now() } : r
          );
          updateQueueItem(queueId, {
            status: 'done',
            resumeId: duplicate.match.id,
            candidateName: parsed.fullName,
            skillCount: parsed.skills.length,
            yearsExperience: parsed.totalYearsExperience,
            sourceLanguage: parsed.sourceLanguage,
            contentLanguage: parsed.contentLanguage,
            isLocalDraft: duplicate.match.isLocalDraft,
            readiness,
            parseModeUsed,
            ocrUsed,
            channel,
            duplicateOutcome: 'updated',
          });
          recordAudit(
            'duplicate_update',
            parsed.fullName,
            `Updated existing profile from ${source.fileName} (${duplicate.reason})`,
            channel
          );
          return;
        }

        updateQueueItem(queueId, { status: 'saving', candidateName: parsed.fullName });
        const saved = await storeParsedResult(parsed, source);
        if (sourceBlob) {
          await persistSourceBlobForResume(saved.id, sourceBlob, {
            fileName: source.fileName,
            mimeType: source.mimeType,
          });
        }
        updateQueueItem(queueId, {
          status: 'done',
          resumeId: saved.id,
          candidateName: parsed.fullName,
          skillCount: parsed.skills.length,
          yearsExperience: parsed.totalYearsExperience,
          sourceLanguage: parsed.sourceLanguage,
          contentLanguage: parsed.contentLanguage,
          isLocalDraft: saved.isLocalDraft,
          readiness,
          parseModeUsed,
          ocrUsed,
          channel,
          duplicateOutcome: duplicate ? 'saved_new' : undefined,
        });
        recordAudit(
          'parse',
          parsed.fullName,
          `${source.fileName} · ${modeLabel}${ocrUsed ? ' + OCR' : ''} · ${parsed.skills.length} skills`,
          channel
        );
      } catch (err) {
        const message = formatFirestoreError(err, 'Unable to parse resume.');
        updateQueueItem(queueId, { status: 'error', error: message });
      }
    },
    [persistSourceBlobForResume, recordAudit, storeParsedResult, updateQueueItem]
  );

  const handleResolveDuplicate = useCallback(
    async (queueId: string, resolution: 'skip' | 'update' | 'save_new') => {
      const item = queueRef.current.find((q) => q.id === queueId);
      if (!item || item.status !== 'duplicate' || !item.pendingParsed || !item.pendingSource) {
        return;
      }
      const parsed = item.pendingParsed;
      const source = item.pendingSource;
      const channel = item.channel ?? settingsRef.current.defaultChannel;

      if (resolution === 'skip') {
        updateQueueItem(queueId, {
          status: 'done',
          resumeId: item.duplicateOfId,
          duplicateOutcome: 'skipped',
          pendingParsed: undefined,
          pendingSource: undefined,
        });
        recordAudit(
          'duplicate_skip',
          parsed.fullName,
          `Skipped ${source.fileName}${item.duplicateReason ? ` (${item.duplicateReason})` : ''}`,
          channel
        );
        return;
      }

      if (resolution === 'update' && item.duplicateOfId) {
        const existing = resumesRef.current.find((r) => r.id === item.duplicateOfId);
        const currentUser = userRef.current;
        if (existing && !existing.isLocalDraft && currentUser && !currentUser.emailVerified) {
          updateQueueItem(queueId, {
            status: 'error',
            error: 'Verify your email before updating a saved profile.',
            pendingParsed: undefined,
            pendingSource: undefined,
          });
          return;
        }
        updateQueueItem(queueId, { status: 'saving' });
        try {
          await updateProfileRef.current?.(item.duplicateOfId, parsed, { skipAudit: true });
          const pendingFile = queueFilesRef.current.get(queueId);
          if (pendingFile) {
            await persistSourceBlobForResume(item.duplicateOfId, pendingFile.blob, {
              fileName: source.fileName,
              mimeType: source.mimeType,
            });
          }
          resumesRef.current = resumesRef.current.map((r) =>
            r.id === item.duplicateOfId ? { ...r, ...parsed, updatedAtMs: Date.now() } : r
          );
          updateQueueItem(queueId, {
            status: 'done',
            resumeId: item.duplicateOfId,
            isLocalDraft: existing?.isLocalDraft,
            duplicateOutcome: 'updated',
            pendingParsed: undefined,
            pendingSource: undefined,
          });
          recordAudit(
            'duplicate_update',
            parsed.fullName,
            `Updated existing profile from ${source.fileName}`,
            channel
          );
        } catch (err) {
          updateQueueItem(queueId, {
            status: 'error',
            error: formatFirestoreError(err, 'Unable to update existing profile.'),
          });
        }
        return;
      }

      // save_new
      updateQueueItem(queueId, { status: 'saving' });
      try {
        const saved = await storeParsedResult(parsed, source);
        const pendingFile = queueFilesRef.current.get(queueId);
        if (pendingFile) {
          await persistSourceBlobForResume(saved.id, pendingFile.blob, {
            fileName: source.fileName,
            mimeType: source.mimeType,
          });
        }
        updateQueueItem(queueId, {
          status: 'done',
          resumeId: saved.id,
          isLocalDraft: saved.isLocalDraft,
          duplicateOutcome: 'saved_new',
          pendingParsed: undefined,
          pendingSource: undefined,
        });
        recordAudit(
          'parse',
          parsed.fullName,
          `Saved ${source.fileName} as new profile (kept duplicate)`,
          channel
        );
      } catch (err) {
        updateQueueItem(queueId, {
          status: 'error',
          error: formatFirestoreError(err, 'Unable to save resume.'),
        });
      }
    },
    [persistSourceBlobForResume, recordAudit, storeParsedResult, updateQueueItem]
  );

  const handleCheckText = useCallback(
    async (text: string, label: string): Promise<DocumentReadinessReport> => {
      const report = await checkResumeText(text, label);
      recordAudit(
        'readiness_check',
        label,
        `${report.passCount}/${report.checks.length} passed, ${report.warnCount} warnings, ${report.failCount} failed`
      );
      return report;
    },
    [recordAudit]
  );

  const handleUploadFiles = useCallback(
    (files: File[], options: ParseOptions) => {
      setBannerError(null);
      const jobs: { id: string; file: File }[] = [];
      const newItems: UploadQueueItem[] = [];

      for (const file of files) {
        const id = makeClientId('job');
        if (file.size === 0) {
          newItems.push({
            id,
            fileName: file.name,
            fileSize: 0,
            status: 'error',
            error: 'This file is empty.',
          });
          continue;
        }
        if (file.size > RESUME_LIMITS.maxFileSize) {
          newItems.push({
            id,
            fileName: file.name,
            fileSize: file.size,
            status: 'error',
            error: 'Exceeds the 10 MB upload limit.',
          });
          continue;
        }
        const extError = getUnsupportedFileExtensionError(file.name);
        if (extError) {
          newItems.push({
            id,
            fileName: file.name,
            fileSize: file.size,
            status: 'error',
            error: extError,
          });
          continue;
        }
        newItems.push({
          id,
          fileName: file.name,
          fileSize: file.size,
          status: 'queued',
          targetLanguage: options.targetLanguage,
        });
        queueFilesRef.current.set(id, {
          id,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          fileSize: file.size,
          blob: file,
          savedAtMs: Date.now(),
        });
        jobs.push({ id, file });
      }

      if (jobs.length > 0) {
        setAvailableQueueFileIds(new Set(queueFilesRef.current.keys()));
      }
      setQueue((prev) => [...newItems, ...prev]);

      void (async () => {
        for (const job of jobs) {
          await processSingleJob(
            job.id,
            options,
            () => parseResumeFile(job.file, options),
            job.file
          );
        }
      })();
    },
    [processSingleJob]
  );

  const handleParseText = useCallback(
    (text: string, label: string, options: ParseOptions) => {
      setBannerError(null);
      const id = makeClientId('job');
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      queueFilesRef.current.set(id, {
        id,
        fileName: label,
        mimeType: 'text/plain',
        fileSize: blob.size,
        blob,
        savedAtMs: Date.now(),
      });
      setAvailableQueueFileIds(new Set(queueFilesRef.current.keys()));
      setQueue((prev) => [
        {
          id,
          fileName: label,
          fileSize: blob.size,
          status: 'queued',
          targetLanguage: options.targetLanguage,
        },
        ...prev,
      ]);
      void processSingleJob(id, options, () => parseResumeText(text, label, options), blob);
    },
    [processSingleJob]
  );

  const handleClearCompletedQueue = useCallback(() => {
    for (const item of queueRef.current) {
      if (item.status === 'done' || item.status === 'error') {
        queueFilesRef.current.delete(item.id);
      }
    }
    setAvailableQueueFileIds(new Set(queueFilesRef.current.keys()));
    setQueue((prev) => prev.filter((item) => item.status !== 'done' && item.status !== 'error'));
  }, []);

  const ensureResumeTranslation = useCallback(
    async (resume: ResumeRecord, lang: SupportedLanguage): Promise<ResumeTranslation | null> => {
      if (lang === resume.contentLanguage) return null;

      await ensureTranslationsLoaded(resume);
      const existing = translationsByResumeRef.current[resume.id]?.[lang];
      if (existing) return existing;

      const response = await translateResume(
        {
          headline: resume.headline,
          location: resume.location,
          summary: resume.summary,
          skills: resume.skills,
          skillNames: resume.skillNames,
          experience: resume.experience,
          education: resume.education,
          certifications: resume.certifications,
          spokenLanguages: resume.spokenLanguages,
        },
        lang,
        resume.contentLanguage
      );

      const currentUser = userRef.current;
      let record: ResumeTranslation = {
        language: lang,
        ownerId: currentUser?.uid ?? 'local',
        ...response.translation,
        updatedAtMs: Date.now(),
      };

      setTranslationsByResume((prev) => {
        const next = {
          ...prev,
          [resume.id]: {
            ...(prev[resume.id] ?? {}),
            [lang]: record,
          },
        };
        translationsByResumeRef.current = next;
        return next;
      });

      if (!resume.isLocalDraft && currentUser && currentUser.emailVerified) {
        try {
          const saved = await saveResumeTranslation(
            resume.id,
            currentUser.uid,
            lang,
            response.translation
          );
          record = saved;
          setTranslationsByResume((prev) => {
            const next = {
              ...prev,
              [resume.id]: {
                ...(prev[resume.id] ?? {}),
                [lang]: saved,
              },
            };
            translationsByResumeRef.current = next;
            return next;
          });
        } catch (err) {
          console.error('Failed to cache resume translation in Firestore:', err);
        }
      }
      recordAudit(
        'translate',
        resume.fullName,
        `Translated from ${LANGUAGE_LABELS[resume.contentLanguage]} to ${LANGUAGE_LABELS[lang]}`
      );
      return record;
    },
    [ensureTranslationsLoaded, recordAudit]
  );

  const handleSelectLanguage = useCallback(
    async (lang: DetectedLanguage) => {
      if (!selectedResume) return;
      setTranslationError(null);

      if (lang === selectedResume.contentLanguage || lang === 'other') {
        setActiveLanguage(lang);
        return;
      }

      const existing = translationsByResumeRef.current[selectedResume.id]?.[lang];
      if (existing) {
        setActiveLanguage(lang);
        return;
      }

      setTranslatingTo(lang);
      try {
        await ensureResumeTranslation(selectedResume, lang);
        setActiveLanguage(lang);
      } catch (err) {
        setTranslationError(
          err instanceof Error ? err.message : 'Unable to translate this CV right now.'
        );
      } finally {
        setTranslatingTo(null);
      }
    },
    [ensureResumeTranslation, selectedResume]
  );

  const handleViewResume = useCallback((id: string, initialLanguage?: DetectedLanguage) => {
    setViewerTarget({ kind: 'resume', id, initialLanguage });
  }, []);

  const handleViewQueueFile = useCallback((queueId: string) => {
    const file = queueFilesRef.current.get(queueId);
    if (!file) return;
    setViewerTarget({ kind: 'queue', file });
  }, []);

  const handleAttachOriginalFile = useCallback(
    async (resumeId: string, file: File) => {
      if (file.size === 0) {
        throw new Error('This file is empty.');
      }
      if (file.size > RESUME_LIMITS.maxFileSize) {
        throw new Error('File exceeds the 10 MB limit.');
      }
      await persistSourceBlobForResume(resumeId, file, {
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
      });
    },
    [persistSourceBlobForResume]
  );

  const handleSelectTab = useCallback((tab: NavTab) => {
    setActiveTab(tab);
    setSelectedResumeId(null);
    if (tab !== 'resumes') {
      setSkillFilter(null);
      setStageFilterRequest('all');
    }
  }, []);

  const handleOpenResumes = useCallback((stage?: ReviewStage) => {
    setSelectedResumeId(null);
    setSkillFilter(null);
    setStageFilterRequest(stage ?? 'all');
    setActiveTab('resumes');
  }, []);

  const handleOpenResume = useCallback((id: string) => {
    setSelectedResumeId(id);
    setActiveTab('resumes');
  }, []);

  const handleFilterBySkill = useCallback((skillName: string) => {
    setSkillFilter(skillName);
    setStageFilterRequest('all');
    setSelectedResumeId(null);
    setActiveTab('resumes');
  }, []);

  const handleUpdateStage = useCallback(
    async (id: string, stage: ReviewStage) => {
      setBannerError(null);
      const target = resumesRef.current.find((r) => r.id === id);
      const isDraft = localDrafts.some((d) => d.id === id) || Boolean(target?.isLocalDraft);
      if (isDraft) {
        setLocalDrafts((prev) =>
          prev.map((d) => (d.id === id ? { ...d, reviewStage: stage, updatedAtMs: Date.now() } : d))
        );
        recordAudit(
          'stage_change',
          target?.fullName || id,
          `Changed stage to ${REVIEW_STAGE_LABELS[stage]}`
        );
        return;
      }
      const currentUser = userRef.current;
      if (!currentUser) {
        setBannerError('Sign in to update saved resumes.');
        return;
      }
      if (!currentUser.emailVerified) {
        setBannerError('Verify your email address using the banner above before updating saved resumes.');
        return;
      }
      try {
        await updateResumeStage(id, stage);
        recordAudit(
          'stage_change',
          target?.fullName || id,
          `Changed stage to ${REVIEW_STAGE_LABELS[stage]}`
        );
      } catch (err) {
        setBannerError(formatFirestoreError(err, 'Could not update review stage. Please try again.'));
        console.error(err);
      }
    },
    [localDrafts, recordAudit]
  );

  const handleUpdateNotes = useCallback(
    async (id: string, notes: string) => {
      setBannerError(null);
      const target = resumesRef.current.find((r) => r.id === id);
      const isDraft = localDrafts.some((d) => d.id === id) || Boolean(target?.isLocalDraft);
      if (isDraft) {
        setLocalDrafts((prev) =>
          prev.map((d) => (d.id === id ? { ...d, notes, updatedAtMs: Date.now() } : d))
        );
        return;
      }
      const currentUser = userRef.current;
      if (!currentUser) {
        const msg = 'Sign in to save notes on this resume.';
        setBannerError(msg);
        throw new Error(msg);
      }
      if (!currentUser.emailVerified) {
        const msg = 'Verify your email address using the banner above before saving notes.';
        setBannerError(msg);
        throw new Error(msg);
      }
      try {
        await updateResumeNotes(id, notes);
      } catch (err) {
        const msg = formatFirestoreError(err, 'Could not save notes. Please try again.');
        setBannerError(msg);
        console.error(err);
        throw new Error(msg);
      }
    },
    [localDrafts]
  );

  const handleUpdateProfile = useCallback(
    async (id: string, data: ParsedResumeData, opts?: { skipAudit?: boolean }) => {
      setBannerError(null);
      const target = resumesRef.current.find((r) => r.id === id);
      const isDraft = localDrafts.some((d) => d.id === id) || Boolean(target?.isLocalDraft);
      if (isDraft) {
        setLocalDrafts((prev) =>
          prev.map((d) => (d.id === id ? { ...d, ...data, updatedAtMs: Date.now() } : d))
        );
        setTranslationsByResume((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        if (!opts?.skipAudit) {
          recordAudit('edit', data.fullName, 'Updated structured profile fields');
        }
        return;
      }
      const currentUser = userRef.current;
      if (!currentUser) {
        throw new Error('Sign in to update a saved profile.');
      }
      if (!currentUser.emailVerified) {
        throw new Error('Verify your email address using the banner above before updating a saved profile.');
      }
      try {
        await updateResumeProfile(id, data);
      } catch (err) {
        throw new Error(formatFirestoreError(err, 'Unable to save profile changes. Please try again.'));
      }
      if (uid) {
        try {
          await clearResumeTranslations(id, uid);
        } catch {
          // Best-effort cache invalidation
        }
      }
      setTranslationsByResume((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      if (!opts?.skipAudit) {
        recordAudit('edit', data.fullName, 'Updated structured profile fields');
      }
    },
    [localDrafts, recordAudit, uid]
  );
  updateProfileRef.current = handleUpdateProfile;

  const handleDeleteResume = useCallback(
    async (id: string) => {
      setBannerError(null);
      const target = resumesRef.current.find((r) => r.id === id);
      const isDraft = localDrafts.some((d) => d.id === id) || Boolean(target?.isLocalDraft);
      const cleanupLocalFile = () => {
        void deleteUploadedFile(id);
        setAvailableFileIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        setViewerTarget((curr) => (curr?.kind === 'resume' && curr.id === id ? null : curr));
      };
      if (isDraft) {
        setLocalDrafts((prev) => prev.filter((d) => d.id !== id));
        setTranslationsByResume((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        cleanupLocalFile();
        setSelectedResumeId(null);
        recordAudit('delete', target?.fullName || id, 'Deleted session draft');
        return;
      }
      const currentUser = userRef.current;
      if (!currentUser) {
        setBannerError('Sign in to delete saved resumes.');
        return;
      }
      if (!currentUser.emailVerified) {
        setBannerError('Verify your email address using the banner above before deleting saved resumes.');
        return;
      }
      try {
        await deleteResume(id, uid ?? undefined);
        setTranslationsByResume((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        cleanupLocalFile();
        setSelectedResumeId(null);
        recordAudit('delete', target?.fullName || id, 'Deleted saved resume from library');
      } catch (err) {
        setBannerError(formatFirestoreError(err, 'Could not delete resume. Please try again.'));
        console.error(err);
      }
    },
    [localDrafts, recordAudit, uid]
  );

  const handleSaveDraft = useCallback(
    async (draft: ResumeRecord) => {
      setBannerError(null);
      const activeUser = userRef.current;
      if (!activeUser) {
        setGuestMode(false);
        return;
      }
      if (!activeUser.emailVerified) {
        setBannerError('Verify your email address using the banner above before saving drafts to your library.');
        return;
      }
      try {
        const newId = await createResume(
          activeUser.uid,
          draft,
          {
            fileName: draft.sourceFileName,
            mimeType: draft.sourceMimeType,
            fileSize: draft.sourceFileSize,
          },
          { reviewStage: draft.reviewStage, notes: draft.notes }
        );
        const draftTranslations = translationsByResume[draft.id];
        if (draftTranslations) {
          const entries = Object.values(draftTranslations).filter(Boolean) as ResumeTranslation[];
          await Promise.all(
            entries.map((tr) =>
              saveResumeTranslation(newId, activeUser!.uid, tr.language, tr).catch(() => null)
            )
          );
          setTranslationsByResume((prev) => {
            const next = { ...prev };
            next[newId] = draftTranslations;
            delete next[draft.id];
            return next;
          });
          loadedTranslationsRef.current.add(`${activeUser.uid}:${newId}`);
        }
        const moved = await moveUploadedFile(draft.id, newId);
        if (moved) {
          setAvailableFileIds((prev) => {
            const next = new Set(prev);
            next.delete(draft.id);
            next.add(newId);
            return next;
          });
          setStoredFileVersion((v) => v + 1);
        }
        setLocalDrafts((prev) => prev.filter((d) => d.id !== draft.id));
        setSelectedResumeId(newId);
      } catch (err) {
        setBannerError(formatFirestoreError(err, 'Unable to save draft right now. Please try again.'));
        console.error(err);
      }
    },
    [translationsByResume]
  );

  const activeBreadcrumb = () => {
    if (selectedResume) {
      return (
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm min-w-0">
          <button
            type="button"
            onClick={() => setSelectedResumeId(null)}
            className="text-slate-500 hover:text-slate-900 whitespace-nowrap shrink-0"
          >
            Resumes
          </button>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
          <span className="font-bold italic text-slate-900 truncate pr-0.5">{selectedResume.fullName}</span>
        </nav>
      );
    }
    if (activeTab === 'resumes' && skillFilter) {
      return (
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm min-w-0">
          <button
            type="button"
            onClick={() => setSkillFilter(null)}
            className="text-slate-500 hover:text-slate-900 whitespace-nowrap shrink-0"
          >
            Resumes
          </button>
          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
          <span className="font-bold italic text-slate-900 truncate pr-0.5">{skillFilter}</span>
        </nav>
      );
    }
    const labels: Record<NavTab, string> = {
      dashboard: 'Dashboard',
      upload: 'Upload',
      resumes: 'Resumes',
      downloads: 'Downloads',
      skills: 'Skills',
      model: 'Model',
      standards: 'Standards',
    };
    return <span className="text-sm font-bold italic text-slate-900 whitespace-nowrap pr-0.5">{labels[activeTab]}</span>;
  };

  if (!authReady) {
    return (
      <div className="isolate relative min-h-screen bg-[#FAF8F5] flex items-center justify-center">
        <div className="fixed inset-0 z-0 pointer-events-none overflow-hidden" aria-hidden="true">
          <img
            src="/src/assets/images/corporate_office_background_1797420346658.jpg"
            alt=""
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-center"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#FAF8F5]/84 via-[#FAF8F5]/68 to-[#F3EFE8]/84 backdrop-blur-[1.5px]" />
        </div>
        <div className="relative z-10 flex flex-col items-center gap-3">
          <div className="w-16 h-16 rounded-2xl bg-white p-2 border border-stone-200 shadow-sm flex items-center justify-center">
            <img
              src="/src/assets/images/docket_brand_logo_1797420025791.jpg"
              alt="Docket"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
          <Loader2 className="w-5 h-5 text-[#B8860B] animate-spin" aria-label="Loading" />
        </div>
      </div>
    );
  }

  if (!user && !guestMode) {
    return (
      <LoginPage
        onContinueAsGuest={() => setGuestMode(true)}
        hasPendingDrafts={localDrafts.length > 0}
      />
    );
  }

  return (
    <div className="isolate relative min-h-screen flex bg-[#FAF8F5] text-slate-900">
      <div className="fixed inset-0 z-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <img
          src="/src/assets/images/corporate_office_background_1797420346658.jpg"
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-[#FAF8F5]/86 backdrop-blur-[2px]" />
      </div>

      <Sidebar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        resumeCount={allResumes.length}
        skillCount={uniqueSkillCount}
        user={user}
        authReady={authReady}
        authBusy={authBusy}
        onSignIn={handleOpenLogin}
        onSignOut={handleSignOut}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-14 px-4 sm:px-8 bg-[#FAF8F5]/90 backdrop-blur-md border-b border-stone-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              className="md:hidden p-1.5 -ml-1 text-slate-700 hover:text-slate-900 rounded-md"
            >
              <Menu className="w-5 h-5 text-[#966C08]" aria-hidden="true" />
            </button>
            {activeBreadcrumb()}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {displayedSelectedResume && (
              <button
                type="button"
                onClick={() => {
                  downloadResumeJson(displayedSelectedResume, activeLanguage);
                  recordAudit(
                    'export',
                    displayedSelectedResume.fullName,
                    'Downloaded Docket JSON profile'
                  );
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-stone-200 hover:bg-[#F5F2EC] rounded-md whitespace-nowrap shrink-0 transition-colors duration-150"
              >
                <Download className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                Download JSON
              </button>
            )}
            {!selectedResume && activeTab === 'resumes' && allResumes.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  downloadResumesCsv(allResumes);
                  recordAudit(
                    'export',
                    'Docket Standard (CSV)',
                    `Exported ${allResumes.length} ${allResumes.length === 1 ? 'resume' : 'resumes'}`
                  );
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-stone-200 hover:bg-[#F5F2EC] rounded-md whitespace-nowrap shrink-0 transition-colors duration-150"
              >
                <Download className="w-3.5 h-3.5 text-[#B8860B]" aria-hidden="true" />
                Export CSV
              </button>
            )}
            {(selectedResume || activeTab !== 'upload') && (
              <button
                type="button"
                onClick={() => handleSelectTab('upload')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] rounded-md whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A]"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                Upload resume
              </button>
            )}
          </div>
        </header>

        {user && !emailVerified && (
          <div className="px-6 sm:px-8 py-2.5 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
            <span>
              Verify your email{user.email ? ` (${user.email})` : ''} to save parsed resumes to your
              cloud library.
              {verificationSent ? ' Verification email sent.' : ''}
            </span>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                disabled={verifyingBusy}
                onClick={handleResendVerification}
                className="font-semibold underline underline-offset-4 hover:text-amber-950 disabled:opacity-50 whitespace-nowrap"
              >
                Resend email
              </button>
              <button
                type="button"
                disabled={verifyingBusy}
                onClick={handleRefreshVerification}
                className="px-2.5 py-1 font-semibold bg-white border border-amber-300 rounded-md hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
              >
                I&apos;ve verified
              </button>
            </div>
          </div>
        )}

        {bannerError && (
          <div
            role="alert"
            className="px-6 sm:px-8 py-2.5 bg-red-50 border-b border-red-200 flex items-center justify-between gap-4 text-xs text-red-700"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{bannerError}</span>
            </div>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              aria-label="Dismiss error"
              className="p-1 text-red-700 hover:text-red-900 shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <main className="flex-1 min-w-0">
          {selectedResume ? (
            <ResumeDetailView
              resume={selectedResume}
              translations={translationsByResume[selectedResume.id] ?? {}}
              activeLanguage={activeLanguage}
              translatingTo={translatingTo}
              translationError={translationError}
              onSelectLanguage={handleSelectLanguage}
              isSignedIn={Boolean(user)}
              onBack={() => setSelectedResumeId(null)}
              onUpdateStage={handleUpdateStage}
              onUpdateNotes={handleUpdateNotes}
              onUpdateProfile={handleUpdateProfile}
              onDelete={handleDeleteResume}
              onSaveDraft={handleSaveDraft}
              onFilterBySkill={handleFilterBySkill}
              onViewUploaded={() => handleViewResume(selectedResume.id, activeLanguage)}
              activeModelId={modelStatus?.activeReport?.modelId ?? null}
              onOpenModel={() => handleSelectTab('model')}
            />
          ) : activeTab === 'dashboard' ? (
            <DashboardView
              resumes={allResumes}
              loading={loadingResumes}
              auditLogs={auditLogs}
              modelStatus={modelStatus}
              settings={settings}
              isSignedIn={Boolean(user)}
              onOpenResume={handleOpenResume}
              onOpenResumes={handleOpenResumes}
              onFilterBySkill={handleFilterBySkill}
              onOpenSkills={() => handleSelectTab('skills')}
              onOpenUpload={() => handleSelectTab('upload')}
              onOpenModel={() => handleSelectTab('model')}
              onOpenStandards={() => handleSelectTab('standards')}
              onExportCsv={() => {
                downloadResumesCsv(allResumes);
                recordAudit(
                  'export',
                  'Docket Standard (CSV)',
                  `Exported ${allResumes.length} ${allResumes.length === 1 ? 'resume' : 'resumes'}`
                );
              }}
              onSignIn={handleOpenLogin}
            />
          ) : activeTab === 'upload' ? (
            <UploadView
              queue={queue}
              recentResumes={allResumes}
              onUploadFiles={handleUploadFiles}
              onParseText={handleParseText}
              onClearCompletedQueue={handleClearCompletedQueue}
              onOpenResume={handleOpenResume}
              onViewResume={(id) => handleViewResume(id)}
              onViewQueueFile={handleViewQueueFile}
              availableQueueFileIds={availableQueueFileIds}
              onViewAllResumes={() => handleSelectTab('resumes')}
              isSignedIn={Boolean(user)}
              onSignIn={handleOpenLogin}
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              onResolveDuplicate={(queueId, resolution) =>
                void handleResolveDuplicate(queueId, resolution)
              }
              onCheckText={handleCheckText}
              onOpenStandards={() => handleSelectTab('standards')}
            />
          ) : activeTab === 'resumes' ? (
            <ResumesTableView
              resumes={allResumes}
              loading={loadingResumes}
              skillFilter={skillFilter}
              initialStageFilter={stageFilterRequest}
              onClearSkillFilter={() => setSkillFilter(null)}
              onOpenResume={handleOpenResume}
              onViewResume={(id) => handleViewResume(id)}
              onGoToUpload={() => handleSelectTab('upload')}
              isSignedIn={Boolean(user)}
              onSignIn={handleOpenLogin}
            />
          ) : activeTab === 'downloads' ? (
            <DownloadsView
              resumes={allResumes}
              loading={loadingResumes}
              translationsByResume={translationsByResume}
              availableFileIds={availableFileIds}
              auditLogs={auditLogs}
              onViewResume={handleViewResume}
              onEnsureTranslation={ensureResumeTranslation}
              onAttachOriginalFile={handleAttachOriginalFile}
              onRecordAudit={recordAudit}
              onGoToUpload={() => handleSelectTab('upload')}
            />
          ) : activeTab === 'skills' ? (
            <SkillsIndexView
              resumes={allResumes}
              onFilterBySkill={handleFilterBySkill}
              onOpenResume={handleOpenResume}
              onGoToUpload={() => handleSelectTab('upload')}
            />
          ) : activeTab === 'standards' ? (
            <StandardsView
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              resumes={allResumes}
              auditLogs={auditLogs}
              auditLoading={auditLoading}
              user={user}
              emailVerified={emailVerified}
              onRecordAudit={recordAudit}
            />
          ) : (
            <ModelTrainingView
              status={modelStatus}
              loading={modelLoading}
              loadError={modelError}
              resumes={allResumes}
              onRetryLoad={() => void refreshModelStatus()}
              onModelTrained={handleModelTrained}
            />
          )}
        </main>
      </div>

      {viewerTarget && (() => {
        if (viewerTarget.kind === 'queue') {
          return (
            <ResumeViewerModal
              key={viewerTarget.file.id}
              resume={null}
              standaloneFile={viewerTarget.file}
              storedFileVersion={storedFileVersion}
              onClose={() => setViewerTarget(null)}
              onRecordAudit={recordAudit}
            />
          );
        }
        const targetResume =
          allResumes.find((r) => r.id === viewerTarget.id) ??
          resumesRef.current.find((r) => r.id === viewerTarget.id) ??
          null;
        if (!targetResume) return null;
        return (
          <ResumeViewerModal
            key={targetResume.id}
            resume={targetResume}
            translations={translationsByResume[targetResume.id] ?? {}}
            storedFileVersion={storedFileVersion}
            initialLanguage={viewerTarget.initialLanguage}
            onClose={() => setViewerTarget(null)}
            onEnsureTranslation={ensureResumeTranslation}
            onAttachOriginalFile={handleAttachOriginalFile}
            onLoadTranslations={ensureTranslationsLoaded}
            onRecordAudit={recordAudit}
          />
        );
      })()}
    </div>
  );
}
