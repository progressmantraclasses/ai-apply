'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Building2, Info, KeyRound, MailCheck, UserCheck } from 'lucide-react';
import type { AuthTokensResponse } from '@applypilot/shared-types';
import { isCompanyWorkEmail } from '@applypilot/config';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from './providers';
import { BrandMark } from './brand-logo';
import { Button, Card, Input } from './ui';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
          }) => void;
          renderButton: (
            el: HTMLElement,
            opts: { theme?: string; size?: string; width?: number; text?: string },
          ) => void;
        };
      };
    };
  }
}

interface DomainCheckResult {
  validCompanyEmail: boolean;
  domain: string | null;
  reason?: string;
  existingRecruiters: Array<{
    email: string;
    displayName: string | null;
    companyName: string | null;
  }>;
  exactEmailExists: boolean;
}

interface OtpRequestResponse {
  sent: boolean;
  email: string;
  domain: string;
  purpose: 'login' | 'register';
  expiresInSeconds: number;
  delivery: 'SMTP' | 'RESEND' | 'CONSOLE_DEV';
  devOtp?: string;
  sameDomainRecruiters?: Array<{
    email: string;
    displayName: string | null;
    companyName: string | null;
  }>;
}

interface CandidateOtpRequestResponse {
  sent: boolean;
  email: string;
  purpose: 'login' | 'register' | 'auto';
  existingAccount: boolean;
  expiresInSeconds: number;
  delivery: 'SMTP' | 'RESEND' | 'CONSOLE_DEV';
  devOtp?: string;
}

export function AuthScreen({ initialMode = 'login' }: { initialMode?: 'login' | 'register' } = {}) {
  const router = useRouter();
  const { setSession } = useAuth();
  const [accountType, setAccountType] = useState<'candidate' | 'recruiter'>('candidate');
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);

  // Shared / Candidate fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [candidateMethod, setCandidateMethod] = useState<'password' | 'otp'>('password');

  // Recruiter OTP + optional password fields
  const [recruiterMethod, setRecruiterMethod] = useState<'otp' | 'password'>('otp');
  const [companyName, setCompanyName] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [domainInfo, setDomainInfo] = useState<DomainCheckResult | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleClientId, setGoogleClientId] = useState<string>(
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '',
  );
  const [googleReady, setGoogleReady] = useState(false);
  const googleBtnRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (accountType !== 'candidate') return;
    let active = true;
    (async () => {
      let cid = (process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '').trim();
      if (!cid) {
        try {
          const cfg = await apiFetch<{ enabled: boolean; clientId: string | null }>(
            '/auth/google/config',
            { skipAuth: true },
          );
          if (cfg.enabled && cfg.clientId) cid = cfg.clientId;
        } catch {
          // Ignore config fetch failure
        }
      }
      if (!active || !cid) return;
      setGoogleClientId(cid);

      const initGoogle = () => {
        if (!active || !window.google?.accounts?.id || !googleBtnRef.current) return;
        window.google.accounts.id.initialize({
          client_id: cid,
          callback: async (resp: { credential?: string }) => {
            if (!resp.credential) return;
            setError(null);
            setSubmitting(true);
            try {
              const auth = await apiFetch<AuthTokensResponse>('/auth/google', {
                method: 'POST',
                skipAuth: true,
                body: JSON.stringify({ credential: resp.credential }),
              });
              setSession(auth.accessToken, auth.refreshToken, auth.user, auth.settings);
            } catch (err) {
              setError(err instanceof ApiError ? err.message : 'Google sign-in failed');
            } finally {
              setSubmitting(false);
            }
          },
        });
        googleBtnRef.current.innerHTML = '';
        window.google.accounts.id.renderButton(googleBtnRef.current, {
          theme: 'outline',
          size: 'large',
          width: 360,
          text: 'continue_with',
        });
        setGoogleReady(true);
      };

      if (window.google?.accounts?.id) {
        initGoogle();
      } else {
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        script.onload = initGoogle;
        document.head.appendChild(script);
      }
    })();

    return () => {
      active = false;
    };
  }, [accountType, setSession]);

  const resetFormAlerts = () => {
    setError(null);
    setInfoNotice(null);
  };

  const resetOtpState = () => {
    setOtpSent(false);
    setOtpCode('');
    setDevOtpHint(null);
  };

  const checkCompanyEmailDomain = async (targetEmail: string) => {
    const clean = targetEmail.trim();
    if (!clean.includes('@')) {
      setDomainInfo(null);
      return;
    }
    try {
      const info = await apiFetch<DomainCheckResult>(
        `/auth/recruiter/check-domain?email=${encodeURIComponent(clean)}`,
        { skipAuth: true },
      );
      setDomainInfo(info);
    } catch {
      setDomainInfo(null);
    }
  };

  const handleRequestCandidateOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    resetFormAlerts();
    setSubmitting(true);
    try {
      const res = await apiFetch<CandidateOtpRequestResponse>('/auth/otp/request', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          email: email.trim(),
          purpose: mode,
        }),
      });
      setOtpSent(true);
      setDevOtpHint(res.devOtp ?? null);
      setInfoNotice(
        res.delivery === 'SMTP'
          ? `A 6-digit login code has been sent to ${res.email} via SMTP. Check your inbox or spam.`
          : res.delivery === 'RESEND'
            ? `A 6-digit login code was emailed to ${res.email}.`
            : `6-digit OTP generated for ${res.email} (dev preview — configure SMTP in .env to deliver to real inboxes).`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to send OTP');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyCandidateOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    resetFormAlerts();
    setSubmitting(true);
    try {
      const res = await apiFetch<AuthTokensResponse>('/auth/otp/verify', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          email: email.trim(),
          otp: otpCode.trim(),
          purpose: mode,
          ...(fullName.trim() ? { fullName: fullName.trim() } : {}),
        }),
      });
      setSession(res.accessToken, res.refreshToken, res.user, res.settings);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'OTP verification failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCandidateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetFormAlerts();
    setSubmitting(true);
    try {
      const endpoint = mode === 'login' ? '/auth/login' : '/auth/register';
      const body = mode === 'login' ? { email, password } : { email, password, fullName: fullName || undefined };
      const res = await apiFetch<AuthTokensResponse>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
        skipAuth: true,
      });
      setSession(res.accessToken, res.refreshToken, res.user, res.settings);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestRecruiterOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    resetFormAlerts();
    if (!isCompanyWorkEmail(email)) {
      setError(
        'Please use your official company work email (e.g. hr@yourstartup.com). Personal emails like Gmail/Yahoo/Outlook are blocked.',
      );
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<OtpRequestResponse>('/auth/recruiter/otp/request', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          email: email.trim(),
          purpose: mode,
        }),
      });
      setOtpSent(true);
      setDevOtpHint(res.devOtp ?? null);
      setInfoNotice(
        res.delivery === 'SMTP'
          ? `A 6-digit verification OTP has been sent to ${res.email} via SMTP. Check your inbox or spam folder.`
          : res.delivery === 'RESEND'
            ? `A 6-digit verification code was emailed to ${res.email}.`
            : `6-digit OTP generated for ${res.email} (dev preview — configure SMTP in .env to deliver to real inboxes).`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to send recruiter OTP');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyRecruiterOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    resetFormAlerts();
    setSubmitting(true);
    try {
      const res = await apiFetch<AuthTokensResponse>('/auth/recruiter/otp/verify', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          email: email.trim(),
          otp: otpCode.trim(),
          purpose: mode,
          ...(fullName.trim() ? { fullName: fullName.trim() } : {}),
          ...(companyName.trim() ? { companyName: companyName.trim() } : {}),
        }),
      });
      setSession(res.accessToken, res.refreshToken, res.user, res.settings);
      router.push('/recruiter');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'OTP verification failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecruiterPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetFormAlerts();
    if (!isCompanyWorkEmail(email)) {
      setError('Company work email required. Gmail/Yahoo/Outlook are not allowed.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<AuthTokensResponse>('/auth/recruiter/login', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({
          email: email.trim(),
          password,
        }),
      });
      setSession(res.accessToken, res.refreshToken, res.user, res.settings);
      router.push('/recruiter');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Recruiter sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      <div className="mb-3 flex w-full max-w-md items-center justify-between text-xs text-muted-foreground">
        <Link href="/" className="inline-flex items-center gap-1 hover:text-foreground transition">
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to home
        </Link>
        <Link href="/#waitlist" className="hover:text-foreground transition">
          Join waitlist
        </Link>
      </div>
      <Card className="w-full max-w-md p-6 space-y-5">
        <div className="space-y-1 text-center">
          <div className="flex justify-center">
            <BrandMark size={40} />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">ApplyJobs</h1>
          <p className="text-sm text-muted-foreground">
            {accountType === 'recruiter'
              ? mode === 'login'
                ? 'Recruiter Portal Sign In · Official Company Email & OTP'
                : 'Create Recruiter Profile · Official Company Email & OTP'
              : mode === 'login'
                ? 'Candidate Sign In · Job Discovery & Autofill'
                : 'Create Candidate Account'}
          </p>
        </div>

        {/* Outside Role Switch: Candidate vs Recruiter */}
        <div className="grid grid-cols-2 rounded-lg border border-border bg-muted p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              setAccountType('candidate');
              resetOtpState();
              resetFormAlerts();
            }}
            className={
              accountType === 'candidate'
                ? 'flex items-center justify-center gap-1.5 rounded-md bg-card py-2 text-foreground shadow-sm'
                : 'flex items-center justify-center gap-1.5 rounded-md py-2 text-muted-foreground hover:text-foreground'
            }
          >
            <UserCheck className="h-3.5 w-3.5" />
            Candidate
          </button>
          <button
            type="button"
            onClick={() => {
              setAccountType('recruiter');
              resetOtpState();
              resetFormAlerts();
            }}
            className={
              accountType === 'recruiter'
                ? 'flex items-center justify-center gap-1.5 rounded-md bg-card py-2 text-foreground shadow-sm'
                : 'flex items-center justify-center gap-1.5 rounded-md py-2 text-muted-foreground hover:text-foreground'
            }
          >
            <Building2 className="h-3.5 w-3.5" />
            Recruiter / Startup
          </button>
        </div>

        {accountType === 'candidate' ? (
          <>
            <div className="space-y-2">
              <div ref={googleBtnRef} className={googleReady ? 'flex justify-center min-h-[42px]' : 'hidden'} />
              {!googleReady && (
                <button
                  type="button"
                  onClick={async () => {
                    if (!googleClientId) {
                      // Config may have failed to load earlier (API restarting) - retry once before erroring.
                      try {
                        const cfg = await apiFetch<{ enabled: boolean; clientId: string | null }>(
                          '/auth/google/config',
                          { skipAuth: true },
                        );
                        if (cfg.enabled && cfg.clientId) {
                          setGoogleClientId(cfg.clientId);
                          setError('Google Sign-In loaded. Click again in a second.');
                          return;
                        }
                      } catch {
                        // fall through to the message below
                      }
                      setError(
                        'Google Sign-In is temporarily unavailable. Please sign in with email and password or OTP.',
                      );
                    } else {
                      setError('Google Sign-In script is still initializing. Please wait a second and retry.');
                    }
                  }}
                  className="flex h-10 w-full items-center justify-center gap-2.5 rounded-lg border border-border bg-background px-4 text-sm font-medium text-foreground shadow-sm transition hover:bg-muted"
                >
                  <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                    <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                    <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                    <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                  </svg>
                  <span>{googleClientId ? 'Continue with Google (Loading...)' : 'Continue with Google'}</span>
                </button>
              )}
              <div className="relative flex py-1 items-center">
                <div className="flex-grow border-t border-border" />
                <span className="mx-3 shrink text-[11px] uppercase text-muted-foreground">
                  or continue with email
                </span>
                <div className="flex-grow border-t border-border" />
              </div>

              <div className="grid grid-cols-2 rounded-lg border border-border bg-muted/60 p-1 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => {
                    setCandidateMethod('password');
                    resetOtpState();
                    resetFormAlerts();
                  }}
                  className={
                    candidateMethod === 'password'
                      ? 'flex items-center justify-center gap-1.5 rounded-md bg-card py-1.5 text-foreground shadow-sm'
                      : 'flex items-center justify-center gap-1.5 rounded-md py-1.5 text-muted-foreground hover:text-foreground'
                  }
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Password
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCandidateMethod('otp');
                    resetOtpState();
                    resetFormAlerts();
                  }}
                  className={
                    candidateMethod === 'otp'
                      ? 'flex items-center justify-center gap-1.5 rounded-md bg-card py-1.5 text-foreground shadow-sm'
                      : 'flex items-center justify-center gap-1.5 rounded-md py-1.5 text-muted-foreground hover:text-foreground'
                  }
                >
                  <MailCheck className="h-3.5 w-3.5" />
                  Email OTP
                </button>
              </div>
            </div>

            {candidateMethod === 'password' ? (
              <form onSubmit={handleCandidateSubmit} className="space-y-4">
                {mode === 'register' && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground">Full Name</label>
                    <Input
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Your full name"
                      autoComplete="name"
                    />
                  </div>
                )}
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Email</label>
                  <Input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Password</label>
                  <Input
                    type="password"
                    required
                    minLength={8}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                  />
                </div>

                {error && (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-400">
                    {error}
                  </div>
                )}

                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Sign Up'}
                </Button>
              </form>
            ) : (
              <form
                onSubmit={otpSent ? handleVerifyCandidateOtp : handleRequestCandidateOtp}
                className="space-y-4"
              >
                {mode === 'register' && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground">Full Name</label>
                    <Input
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Your full name"
                      autoComplete="name"
                    />
                  </div>
                )}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-muted-foreground">Email</label>
                    {otpSent && (
                      <button
                        type="button"
                        onClick={() => {
                          resetOtpState();
                          resetFormAlerts();
                        }}
                        className="text-[11px] font-medium text-primary hover:underline"
                      >
                        Change email
                      </button>
                    )}
                  </div>
                  <Input
                    type="email"
                    required
                    disabled={otpSent}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                  />
                </div>

                {otpSent && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground">
                      Enter 6-Digit Email OTP
                    </label>
                    <Input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      className="text-center tracking-[0.35em] font-semibold text-base"
                    />
                  </div>
                )}

                {infoNotice && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300 space-y-1">
                    <p>{infoNotice}</p>
                    {process.env.NODE_ENV !== 'production' && devOtpHint && (
                      <p className="font-mono text-xs">
                        Dev Preview OTP: <strong className="tracking-widest">{devOtpHint}</strong>
                      </p>
                    )}
                  </div>
                )}

                {error && (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-400">
                    {error}
                  </div>
                )}

                <Button
                  type="submit"
                  className="w-full"
                  disabled={submitting || (otpSent && otpCode.trim().length !== 6)}
                >
                  {submitting
                    ? otpSent
                      ? 'Verifying OTP...'
                      : 'Sending 6-Digit OTP...'
                    : otpSent
                      ? mode === 'login'
                        ? 'Verify OTP & Sign In'
                        : 'Verify OTP & Sign Up'
                      : 'Send 6-Digit OTP'}
                </Button>

                {otpSent && (
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => void handleRequestCandidateOtp()}
                  >
                    Resend OTP
                  </Button>
                )}
              </form>
            )}

            <div className="text-center text-xs text-muted-foreground space-y-2.5 pt-1">
              <p>
                {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
                <button
                  type="button"
                  onClick={() => {
                    setMode(mode === 'login' ? 'register' : 'login');
                    resetOtpState();
                    resetFormAlerts();
                  }}
                  className="inline-flex items-center rounded-md bg-primary/10 px-2 py-0.5 font-medium text-primary hover:bg-primary/15 transition"
                >
                  {mode === 'login' ? 'Sign up' : 'Sign in'}
                </button>
              </p>
            </div>
          </>
        ) : (
          <div className="space-y-4">
            <div className="rounded-lg border border-blue-500/25 bg-blue-500/10 px-3 py-2.5 text-xs text-blue-700 dark:text-blue-300 flex gap-2 items-start">
              <Info className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Verify using your <strong>official company work email & 6-digit OTP</strong>. Personal emails (Gmail/Yahoo) are blocked. Minimum stipend: <strong>₹20,000/mo</strong>.
              </span>
            </div>

            {recruiterMethod === 'otp' || mode === 'register' ? (
              <form
                onSubmit={otpSent ? handleVerifyRecruiterOtp : handleRequestRecruiterOtp}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Company Work Email *</label>
                  <Input
                    type="email"
                    required
                    disabled={otpSent}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onBlur={() => void checkCompanyEmailDomain(email)}
                    placeholder="founder@yourcompany.com"
                  />
                </div>

                {domainInfo && !domainInfo.validCompanyEmail && (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
                    {domainInfo.reason}
                  </div>
                )}

                {domainInfo?.validCompanyEmail && domainInfo.existingRecruiters.length > 0 && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                    <div className="font-medium">
                      Registered recruiter(s) on @{domainInfo.domain}:
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {domainInfo.existingRecruiters.map((rec) => (
                        <button
                          key={rec.email}
                          type="button"
                          onClick={() => {
                            setEmail(rec.email);
                            setMode('login');
                            setOtpSent(false);
                          }}
                          className="rounded bg-background/70 px-2 py-0.5 font-mono text-[11px] hover:underline"
                        >
                          {rec.email}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] opacity-90">
                      {domainInfo.exactEmailExists
                        ? 'This email already has a recruiter profile — sign in with OTP.'
                        : `Multiple accounts on @${domainInfo.domain} are allowed — create another profile with OTP or pick an email above to log in.`}
                    </p>
                  </div>
                )}

                {mode === 'register' && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-muted-foreground">Your Full Name</label>
                      <Input
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Your full name"
                        autoComplete="name"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-muted-foreground">Startup / Company Name</label>
                      <Input
                        value={companyName}
                        onChange={(e) => setCompanyName(e.target.value)}
                        placeholder="Acme AI"
                      />
                    </div>
                  </div>
                )}

                {otpSent && (
                  <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-foreground flex items-center gap-1.5">
                        <MailCheck className="h-3.5 w-3.5 text-emerald-500" />
                        Enter 6-Digit Email OTP
                      </label>
                      <button
                        type="button"
                        className="text-[11px] text-primary hover:underline"
                        onClick={() => {
                          setOtpSent(false);
                          setOtpCode('');
                          setDevOtpHint(null);
                          resetFormAlerts();
                        }}
                      >
                        Change Email
                      </button>
                    </div>
                    <Input
                      required
                      maxLength={6}
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      className="text-center font-mono text-base tracking-[0.35em]"
                    />
                    {process.env.NODE_ENV !== 'production' && devOtpHint && (
                      <div className="rounded bg-amber-500/15 border border-amber-500/30 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300 flex items-center justify-between">
                        <span>Dev Preview OTP (no SMTP): <strong className="font-mono">{devOtpHint}</strong></span>
                        <button
                          type="button"
                          onClick={() => setOtpCode(devOtpHint)}
                          className="underline font-medium"
                        >
                          Autofill
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {infoNotice && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
                    {infoNotice}
                  </div>
                )}

                {error && (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-400">
                    {error}
                  </div>
                )}

                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting
                    ? 'Please wait...'
                    : otpSent
                      ? mode === 'login'
                        ? 'Verify OTP & Sign In'
                        : 'Verify OTP & Create Profile'
                      : 'Send 6-Digit OTP to Email'}
                </Button>

                {otpSent && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={(e) => void handleRequestRecruiterOtp(e)}
                    className="w-full text-center text-xs text-primary hover:underline"
                  >
                    Resend OTP
                  </button>
                )}
              </form>
            ) : (
              <form onSubmit={handleRecruiterPasswordSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Company Work Email *</label>
                  <Input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onBlur={() => void checkCompanyEmailDomain(email)}
                    placeholder="founder@yourcompany.com"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Password</label>
                  <Input
                    type="password"
                    required
                    minLength={6}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                  />
                </div>
                {error && (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-400">
                    {error}
                  </div>
                )}
                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting ? 'Signing in...' : 'Sign In with Password'}
                </Button>
              </form>
            )}

            <div className="space-y-2.5 pt-1 text-center text-xs text-muted-foreground">
              <p>
                {mode === 'login' ? "Don't have a recruiter account? " : 'Already have a recruiter account? '}
                <button
                  type="button"
                  onClick={() => {
                    const nextMode = mode === 'login' ? 'register' : 'login';
                    setMode(nextMode);
                    if (nextMode === 'register') setRecruiterMethod('otp');
                    setOtpSent(false);
                    setOtpCode('');
                    setDevOtpHint(null);
                    resetFormAlerts();
                  }}
                  className="inline-flex items-center rounded-md bg-primary/10 px-2 py-0.5 font-medium text-primary hover:bg-primary/15 transition"
                >
                  {mode === 'login' ? 'Sign up' : 'Sign in'}
                </button>
              </p>
              {mode === 'login' && (
                <button
                  type="button"
                  className="mx-auto flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    setRecruiterMethod(recruiterMethod === 'otp' ? 'password' : 'otp');
                    resetFormAlerts();
                  }}
                >
                  <KeyRound className="h-3 w-3" />
                  {recruiterMethod === 'otp' ? 'Use password instead' : 'Use Email + OTP instead'}
                </button>
              )}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
