import { useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2 } from 'lucide-react';
import { auth, githubProvider, googleProvider } from '../lib/firebase';

interface LoginPageProps {
  onContinueAsGuest: () => void;
  hasPendingDrafts?: boolean;
}

type AuthMode = 'signin' | 'signup' | 'reset';

function mapAuthError(err: unknown): string | null {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';

  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return null;
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email address or password.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in provider.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in popup. Allow popups for this site and try again.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled in Firebase Authentication yet. Enable it in the Firebase Console or continue with Google.';
    case 'auth/network-request-failed':
      return 'Network error while connecting to authentication. Check your connection and try again.';
    default:
      return 'Unable to complete sign-in right now. Please try again.';
  }
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.1A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.29 14.29A7.2 7.2 0 0 1 4.91 12c0-.79.14-1.56.38-2.29v-3.1H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l4-3.1z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.61l4 3.1C6.23 6.87 8.88 4.76 12 4.76z"
      />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] fill-[#0B1324] shrink-0" aria-hidden="true">
      <path d="M12 0.3a12 12 0 0 0-3.79 23.38c.6.11.82-.26.82-.58v-2.03c-3.34.73-4.04-1.61-4.04-1.61-.55-1.39-1.33-1.76-1.33-1.76-1.09-.74.08-.73.08-.73 1.2.09 1.84 1.24 1.84 1.24 1.07 1.83 2.81 1.3 3.49 1 .11-.78.42-1.3.76-1.6-2.67-.3-5.47-1.33-5.47-5.93 0-1.31.47-2.38 1.24-3.22-.12-.3-.54-1.52.12-3.18 0 0 1.01-.32 3.3 1.23a11.5 11.5 0 0 1 6.01 0c2.29-1.55 3.3-1.23 3.3-1.23.66 1.66.24 2.88.12 3.18.77.84 1.24 1.91 1.24 3.22 0 4.61-2.81 5.62-5.48 5.92.43.37.81 1.1.81 2.22v3.29c0 .32.22.7.83.58A12 12 0 0 0 12 0.3z" />
    </svg>
  );
}

export function LoginPage({ onContinueAsGuest, hasPendingDrafts }: LoginPageProps) {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busyAction, setBusyAction] = useState<'form' | 'google' | 'github' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Please enter your email address.');
      return;
    }

    if (mode === 'reset') {
      setBusyAction('form');
      try {
        await sendPasswordResetEmail(auth, trimmedEmail);
        setNotice(`Password reset instructions have been sent to ${trimmedEmail}.`);
      } catch (err) {
        const msg = mapAuthError(err);
        if (msg) setError(msg);
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }

    if (mode === 'signup' && password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setBusyAction('form');
    try {
      if (mode === 'signin') {
        await signInWithEmailAndPassword(auth, trimmedEmail, password);
      } else {
        const credential = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        const trimmedName = fullName.trim().slice(0, 80);
        if (trimmedName) {
          await updateProfile(credential.user, { displayName: trimmedName }).catch(() => null);
        }
        await sendEmailVerification(credential.user).catch(() => null);
      }
    } catch (err) {
      const msg = mapAuthError(err);
      if (msg) setError(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSocialSignIn = async (providerKey: 'google' | 'github') => {
    setError(null);
    setNotice(null);
    setBusyAction(providerKey);
    try {
      const provider = providerKey === 'google' ? googleProvider : githubProvider;
      await signInWithPopup(auth, provider);
    } catch (err) {
      const msg = mapAuthError(err);
      if (msg) setError(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const isBusy = busyAction !== null;

  return (
    <div className="isolate relative min-h-screen bg-[#FAF8F5] flex flex-col">
      <div className="fixed inset-0 z-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <img
          src="/src/assets/images/corporate_office_background_1797420346658.jpg"
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover object-center"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#FAF8F5]/80 via-[#FAF8F5]/55 to-[#F3EFE8]/80 backdrop-blur-[1px]" />
      </div>

      <header className="relative z-10 w-full px-6 sm:px-10 h-16 flex items-center justify-between">
        <span className="inline-flex items-center gap-2.5 font-display text-lg font-bold italic tracking-tight text-[#0B1324] whitespace-nowrap shrink-0 pr-0.5">
          <span className="w-10 h-10 rounded-xl bg-white p-1 border border-stone-200 shadow-xs inline-flex items-center justify-center shrink-0">
            <img
              src="/src/assets/images/docket_brand_logo_1797420025791.jpg"
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </span>
          <span>Docket</span>
        </span>
      </header>

      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 pb-14 pt-2">
        <div className="w-full max-w-[460px] bg-white rounded-3xl border border-stone-200 shadow-[0_18px_50px_rgba(15,23,42,0.14)] px-7 sm:px-10 py-10">
          <div className="text-center">
            <h1 className="font-display text-[30px] leading-tight font-bold tracking-tight text-[#0B1324] text-balance">
              {mode === 'reset' ? 'Reset password' : 'Welcome'}
            </h1>
            <p className="mt-2.5 text-[15px] text-[#64748B]">
              {mode === 'signin'
                ? 'Enter your credentials to access your account'
                : mode === 'signup'
                  ? 'Create an account to save and translate resumes'
                  : 'Enter your email and we will send a reset link'}
            </p>
          </div>

          {mode !== 'reset' && (
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="mt-8 p-1.5 bg-[#F1EDE6] rounded-2xl grid grid-cols-2 gap-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signin'}
                disabled={isBusy}
                onClick={() => switchMode('signin')}
                className={`py-2.5 text-sm rounded-xl transition-all duration-150 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D4AF37] ${
                  mode === 'signin'
                    ? 'bg-white text-[#0B1324] font-semibold shadow-[0_1px_3px_rgba(15,23,42,0.08)]'
                    : 'text-[#475569] font-medium hover:text-[#0B1324]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                disabled={isBusy}
                onClick={() => switchMode('signup')}
                className={`py-2.5 text-sm rounded-xl transition-all duration-150 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D4AF37] ${
                  mode === 'signup'
                    ? 'bg-white text-[#0B1324] font-semibold shadow-[0_1px_3px_rgba(15,23,42,0.08)]'
                    : 'text-[#475569] font-medium hover:text-[#0B1324]'
                }`}
              >
                Sign Up
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2.5 px-3.5 py-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl leading-relaxed"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="mt-5 flex items-start gap-2.5 px-3.5 py-3 text-xs text-green-800 bg-green-50 border border-green-200 rounded-xl leading-relaxed"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-green-700" aria-hidden="true" />
              <span>{notice}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-5" noValidate>
            {mode === 'signup' && (
              <div>
                <label
                  htmlFor="auth-name"
                  className="block text-sm font-medium text-[#0B1324] mb-2"
                >
                  Full Name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  disabled={isBusy}
                  placeholder="Alex Morgan"
                  className="w-full h-12 px-4 text-[15px] text-[#0B1324] placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-2xl focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] focus:ring-2 focus:ring-[#D4AF37]/25 transition-colors duration-150 disabled:opacity-60"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="block text-sm font-medium text-[#0B1324] mb-2"
              >
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isBusy}
                placeholder="you@example.com"
                className="w-full h-12 px-4 text-[15px] text-[#0B1324] placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-2xl focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] focus:ring-2 focus:ring-[#D4AF37]/25 transition-colors duration-150 disabled:opacity-60"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label
                    htmlFor="auth-password"
                    className="block text-sm font-medium text-[#0B1324]"
                  >
                    Password
                  </label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => switchMode('reset')}
                      className="text-sm font-medium text-[#0F2A4A] hover:text-[#163B66] transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A] rounded-sm"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={isBusy}
                    placeholder="••••••••"
                    className="w-full h-12 pl-4 pr-11 text-[15px] text-[#0B1324] placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-2xl focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] focus:ring-2 focus:ring-[#D4AF37]/25 transition-colors duration-150 disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 p-1 text-[#B8860B] hover:text-[#966C08] transition-colors rounded-md focus-visible:outline-2 focus-visible:outline-[#D4AF37]"
                  >
                    {showPassword ? (
                      <EyeOff className="w-[18px] h-[18px]" aria-hidden="true" />
                    ) : (
                      <Eye className="w-[18px] h-[18px]" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            )}

            {mode === 'signup' && (
              <div>
                <label
                  htmlFor="auth-confirm-password"
                  className="block text-sm font-medium text-[#0B1324] mb-2"
                >
                  Confirm Password
                </label>
                <input
                  id="auth-confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={isBusy}
                  placeholder="••••••••"
                  className="w-full h-12 px-4 text-[15px] text-[#0B1324] placeholder:text-gray-500 bg-gray-200 border border-gray-300 rounded-2xl focus:outline-none focus:bg-gray-100 focus:border-[#B8860B] focus:ring-2 focus:ring-[#D4AF37]/25 transition-colors duration-150 disabled:opacity-60"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={isBusy}
              className="w-full h-12 mt-1 rounded-2xl bg-[#0F2A4A] hover:bg-[#163B66] active:bg-[#0A1D33] text-white text-[15px] font-semibold shadow-[0_6px_18px_rgba(15,42,74,0.28)] transition-colors duration-150 disabled:opacity-60 inline-flex items-center justify-center gap-2 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2A4A]"
            >
              {busyAction === 'form' && (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              )}
              <span>
                {mode === 'signin'
                  ? busyAction === 'form'
                    ? 'Signing In...'
                    : 'Sign In'
                  : mode === 'signup'
                    ? busyAction === 'form'
                      ? 'Creating Account...'
                      : 'Sign Up'
                    : busyAction === 'form'
                      ? 'Sending...'
                      : 'Send Reset Link'}
              </span>
            </button>
          </form>

          {mode === 'reset' ? (
            <div className="mt-6 text-center">
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="text-sm font-medium text-[#0F2A4A] hover:text-[#163B66] transition-colors"
              >
                Back to Sign In
              </button>
            </div>
          ) : (
            <>
              <div className="my-7 flex items-center gap-4">
                <span className="h-px flex-1 bg-[#E2E8F0]" aria-hidden="true" />
                <span className="text-xs font-medium tracking-[0.06em] text-[#94A3B8] uppercase whitespace-nowrap">
                  OR CONTINUE WITH
                </span>
                <span className="h-px flex-1 bg-[#E2E8F0]" aria-hidden="true" />
              </div>

              <div className="grid grid-cols-2 gap-3.5">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleSocialSignIn('google')}
                  className="h-12 rounded-2xl bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.04)] text-sm font-medium text-[#0B1324] inline-flex items-center justify-center gap-2.5 transition-colors duration-150 disabled:opacity-60 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400"
                >
                  {busyAction === 'google' ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#B8860B]" aria-hidden="true" />
                  ) : (
                    <GoogleIcon />
                  )}
                  <span>Google</span>
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleSocialSignIn('github')}
                  className="h-12 rounded-2xl bg-white hover:bg-[#F8FAFC] border border-[#E2E8F0] shadow-[0_1px_2px_rgba(15,23,42,0.04)] text-sm font-medium text-[#0B1324] inline-flex items-center justify-center gap-2.5 transition-colors duration-150 disabled:opacity-60 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400"
                >
                  {busyAction === 'github' ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#B8860B]" aria-hidden="true" />
                  ) : (
                    <GitHubIcon />
                  )}
                  <span>GitHub</span>
                </button>
              </div>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onContinueAsGuest}
          className="mt-6 text-xs font-semibold text-slate-900 hover:text-[#0B1324] underline underline-offset-4 transition-colors"
        >
          {hasPendingDrafts ? 'Return to session drafts' : 'Continue without an account'}
        </button>
      </main>
    </div>
  );
}
