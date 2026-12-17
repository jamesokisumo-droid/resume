import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from './firebase';
import { runWithVerifiedTokenRetry } from './firestoreHelpers';
import {
  RESUME_LIMITS,
  clampNumber,
  cleanString,
  normalizeReviewStage,
  normalizeSupportedLanguage,
  sanitizeParsedResume,
  sanitizeTranslationContent,
} from './validation';
import type {
  ParsedResumeData,
  ResumeRecord,
  ResumeSource,
  ResumeTranslation,
  ResumeTranslationContent,
  ReviewStage,
  SupportedLanguage,
} from '../types/resume';
import { SUPPORTED_LANGUAGES } from '../types/resume';

const RESUMES_COLLECTION = 'resumes';
const TRANSLATIONS_SUBCOLLECTION = 'translations';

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

function docToResumeRecord(id: string, raw: Record<string, unknown>): ResumeRecord {
  const parsed = sanitizeParsedResume(raw);
  return {
    id,
    ownerId: cleanString(raw.ownerId, RESUME_LIMITS.maxIdLength),
    sourceFileName: cleanString(raw.sourceFileName, RESUME_LIMITS.maxFileName) || 'resume',
    sourceMimeType: cleanString(raw.sourceMimeType, RESUME_LIMITS.maxMimeType) || 'text/plain',
    sourceFileSize: clampNumber(raw.sourceFileSize, 0, RESUME_LIMITS.maxFileSize, 0),
    ...parsed,
    reviewStage: normalizeReviewStage(raw.reviewStage),
    notes: cleanString(raw.notes, RESUME_LIMITS.maxNotes),
    createdAtMs: timestampToMs(raw.createdAt),
    updatedAtMs: timestampToMs(raw.updatedAt),
    isLocalDraft: false,
  };
}

export function subscribeUserResumes(
  uid: string,
  onData: (resumes: ResumeRecord[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const q = query(
    collection(db, RESUMES_COLLECTION),
    where('ownerId', '==', uid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        docToResumeRecord(d.id, d.data() as Record<string, unknown>)
      );
      items.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, RESUMES_COLLECTION);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createResume(
  ownerId: string,
  parsed: ParsedResumeData,
  source: ResumeSource,
  options?: { reviewStage?: ReviewStage; notes?: string }
): Promise<string> {
  const clean = sanitizeParsedResume(parsed);
  const ref = doc(collection(db, RESUMES_COLLECTION));
  const path = `${RESUMES_COLLECTION}/${ref.id}`;
  const payload = {
    ownerId: cleanString(ownerId, RESUME_LIMITS.maxIdLength),
    sourceFileName: cleanString(source.fileName, RESUME_LIMITS.maxFileName) || 'resume',
    sourceMimeType: cleanString(source.mimeType, RESUME_LIMITS.maxMimeType) || 'text/plain',
    sourceFileSize: clampNumber(source.fileSize, 0, RESUME_LIMITS.maxFileSize, 0),
    fullName: clean.fullName,
    headline: clean.headline,
    email: clean.email,
    phone: clean.phone,
    location: clean.location,
    links: clean.links,
    summary: clean.summary,
    totalYearsExperience: clean.totalYearsExperience,
    seniorityLevel: clean.seniorityLevel,
    skills: clean.skills,
    skillNames: clean.skillNames,
    experience: clean.experience,
    education: clean.education,
    certifications: clean.certifications,
    spokenLanguages: clean.spokenLanguages,
    sourceLanguage: clean.sourceLanguage,
    contentLanguage: clean.contentLanguage,
    reviewStage: normalizeReviewStage(options?.reviewStage ?? 'new'),
    notes: cleanString(options?.notes ?? '', RESUME_LIMITS.maxNotes),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await runWithVerifiedTokenRetry(() => setDoc(ref, payload));
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateResumeStage(id: string, reviewStage: ReviewStage): Promise<void> {
  const path = `${RESUMES_COLLECTION}/${id}`;
  try {
    await runWithVerifiedTokenRetry(() =>
      updateDoc(doc(db, RESUMES_COLLECTION, id), {
        reviewStage: normalizeReviewStage(reviewStage),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateResumeNotes(id: string, notes: string): Promise<void> {
  const path = `${RESUMES_COLLECTION}/${id}`;
  try {
    await runWithVerifiedTokenRetry(() =>
      updateDoc(doc(db, RESUMES_COLLECTION, id), {
        notes: cleanString(notes, RESUME_LIMITS.maxNotes),
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateResumeProfile(id: string, parsed: ParsedResumeData): Promise<void> {
  const clean = sanitizeParsedResume(parsed);
  const path = `${RESUMES_COLLECTION}/${id}`;
  try {
    await runWithVerifiedTokenRetry(() =>
      updateDoc(doc(db, RESUMES_COLLECTION, id), {
        fullName: clean.fullName,
        headline: clean.headline,
        email: clean.email,
        phone: clean.phone,
        location: clean.location,
        links: clean.links,
        summary: clean.summary,
        totalYearsExperience: clean.totalYearsExperience,
        seniorityLevel: clean.seniorityLevel,
        skills: clean.skills,
        skillNames: clean.skillNames,
        experience: clean.experience,
        education: clean.education,
        certifications: clean.certifications,
        spokenLanguages: clean.spokenLanguages,
        sourceLanguage: clean.sourceLanguage,
        contentLanguage: clean.contentLanguage,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadResumeTranslations(
  resumeId: string,
  ownerId: string
): Promise<Partial<Record<SupportedLanguage, ResumeTranslation>>> {
  const path = `${RESUMES_COLLECTION}/${resumeId}/${TRANSLATIONS_SUBCOLLECTION}`;
  try {
    const q = query(
      collection(db, RESUMES_COLLECTION, resumeId, TRANSLATIONS_SUBCOLLECTION),
      where('ownerId', '==', ownerId),
      limit(SUPPORTED_LANGUAGES.length)
    );
    const snap = await getDocs(q);
    const result: Partial<Record<SupportedLanguage, ResumeTranslation>> = {};
    for (const d of snap.docs) {
      const lang = normalizeSupportedLanguage(d.id);
      if (!lang) continue;
      const raw = d.data() as Record<string, unknown>;
      result[lang] = {
        language: lang,
        ownerId: cleanString(raw.ownerId, RESUME_LIMITS.maxIdLength),
        ...sanitizeTranslationContent(raw),
        updatedAtMs: timestampToMs(raw.updatedAt),
      };
    }
    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveResumeTranslation(
  resumeId: string,
  ownerId: string,
  language: SupportedLanguage,
  content: ResumeTranslationContent
): Promise<ResumeTranslation> {
  const clean = sanitizeTranslationContent(content);
  const path = `${RESUMES_COLLECTION}/${resumeId}/${TRANSLATIONS_SUBCOLLECTION}/${language}`;
  const safeOwnerId = cleanString(ownerId, RESUME_LIMITS.maxIdLength);
  const payload = {
    language,
    ownerId: safeOwnerId,
    headline: clean.headline,
    location: clean.location,
    summary: clean.summary,
    skills: clean.skills,
    skillNames: clean.skillNames,
    experience: clean.experience,
    education: clean.education,
    certifications: clean.certifications,
    spokenLanguages: clean.spokenLanguages,
    updatedAt: serverTimestamp(),
  };

  try {
    await runWithVerifiedTokenRetry(() =>
      setDoc(
        doc(db, RESUMES_COLLECTION, resumeId, TRANSLATIONS_SUBCOLLECTION, language),
        payload
      )
    );
    return {
      language,
      ownerId: safeOwnerId,
      ...clean,
      updatedAtMs: Date.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function clearResumeTranslations(resumeId: string, ownerId: string): Promise<void> {
  const existing = await loadResumeTranslations(resumeId, ownerId);
  const langs = Object.keys(existing) as SupportedLanguage[];
  await Promise.all(
    langs.map(async (lang) => {
      const path = `${RESUMES_COLLECTION}/${resumeId}/${TRANSLATIONS_SUBCOLLECTION}/${lang}`;
      try {
        await runWithVerifiedTokenRetry(() =>
          deleteDoc(doc(db, RESUMES_COLLECTION, resumeId, TRANSLATIONS_SUBCOLLECTION, lang))
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    })
  );
}

export async function deleteResume(id: string, ownerId?: string): Promise<void> {
  if (ownerId) {
    try {
      await clearResumeTranslations(id, ownerId);
    } catch {
      // Proceed with parent deletion even if subcollection had no docs
    }
  }
  const path = `${RESUMES_COLLECTION}/${id}`;
  try {
    await runWithVerifiedTokenRetry(() => deleteDoc(doc(db, RESUMES_COLLECTION, id)));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
