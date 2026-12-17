import { reload } from 'firebase/auth';
import { auth } from './firebase';

function getErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    return String((error as { code?: unknown }).code ?? '').toLowerCase();
  }
  return '';
}

function getRawErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === 'string' ? error : '';
}

export function isPermissionDeniedError(error: unknown): boolean {
  const code = getErrorCode(error);
  if (code === 'permission-denied' || code === 'firestore/permission-denied') {
    return true;
  }
  return getRawErrorMessage(error).includes('Missing or insufficient permissions');
}

/**
 * Runs a Firestore write that requires a verified-email ID token claim.
 * If the server rejects with permission-denied due to a stale cached JWT
 * (common after verifying an email/password account in another tab), reloads
 * the current user, force-refreshes the ID token once, and retries.
 */
export async function runWithVerifiedTokenRetry<T>(op: () => Promise<T>): Promise<T> {
  try {
    return await op();
  } catch (error) {
    const currentUser = auth.currentUser;
    if (!isPermissionDeniedError(error) || !currentUser) {
      throw error;
    }

    try {
      await reload(currentUser);
      if (!currentUser.emailVerified) {
        throw error;
      }
      await currentUser.getIdToken(true);
      // Allow Firestore's auth credential listener to apply the refreshed JWT
      await new Promise((resolve) => setTimeout(resolve, 150));
    } catch {
      throw error;
    }

    return await op();
  }
}

/**
 * Converts raw Firestore or serialized handleFirestoreError JSON strings into
 * a short, readable message suitable for display in banners and forms.
 */
export function formatFirestoreError(error: unknown, fallback: string): string {
  const code = getErrorCode(error);
  const raw = getRawErrorMessage(error).trim();

  if (code === 'not-found' || raw.includes('No document to update')) {
    return 'This record no longer exists. Refresh the page and try again.';
  }

  if (isPermissionDeniedError(error)) {
    const currentUser = auth.currentUser;
    if (currentUser && !currentUser.emailVerified) {
      return 'Verify your email address using the banner above before saving changes.';
    }
    return 'Permission denied while saving changes. Refresh your session or sign in again and retry.';
  }

  if (raw.startsWith('{') && raw.includes('"operationType"')) {
    try {
      const parsed = JSON.parse(raw) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.includes('Missing or insufficient permissions')) {
        return 'Permission denied while saving changes. Refresh your session or sign in again and retry.';
      }
      if (typeof parsed.error === 'string' && parsed.error.includes('No document to update')) {
        return 'This record no longer exists. Refresh the page and try again.';
      }
    } catch {
      // Fall through to generic fallback
    }
    return fallback;
  }

  if (raw.length > 0 && raw.length <= 240 && !raw.startsWith('{')) {
    return raw;
  }

  return fallback;
}
