export type RecoveryAction = 'RETRY' | 'OPEN_MANUALLY' | 'COMPLETE_PROFILE' | 'SOLVE_CAPTCHA' | 'UPLOAD_RESUME';

export interface FailureDiagnosis {
  reason: string;
  advice: string;
  action: RecoveryAction;
  retryable: boolean;
}

export function diagnoseFailure(message: string | null | undefined, missingFields?: unknown): FailureDiagnosis {
  const m = (message || '').toLowerCase();
  const missing = Array.isArray(missingFields) ? (missingFields as unknown[]).map(String) : [];
  if (/captcha|recaptcha|hcaptcha|verify you are human/.test(m)) {
    return { reason: 'The site asked for a captcha', advice: 'Open the page and solve the captcha, then press retry.', action: 'SOLVE_CAPTCHA', retryable: true };
  }
  if (/resume|cv|upload|file input|attachment/.test(m)) {
    return { reason: 'The resume upload field could not be filled', advice: 'Open the application page and attach your resume manually, or pick a different resume and retry.', action: 'UPLOAD_RESUME', retryable: true };
  }
  if (/login|sign in|log in|account required|create an account|authenticat/.test(m)) {
    return { reason: 'This site needs you to sign in first', advice: 'Sign in to the company site in your browser, then retry.', action: 'OPEN_MANUALLY', retryable: true };
  }
  if (/timeout|timed out|network|net::|navigation|load/.test(m)) {
    return { reason: 'The page did not load in time', advice: 'This is usually temporary. Retry in a minute.', action: 'RETRY', retryable: true };
  }
  if (/not found|404|closed|expired|no longer/.test(m)) {
    return { reason: 'The job page is gone or closed', advice: 'This job is no longer open. Skip it and pick another.', action: 'OPEN_MANUALLY', retryable: false };
  }
  if (missing.length || /missing|required field|profile/.test(m)) {
    return {
      reason: missing.length ? `We need more details: ${missing.slice(0, 4).join(', ')}` : 'Some required answers are missing from your profile',
      advice: 'Add these details to your profile, then retry.',
      action: 'COMPLETE_PROFILE',
      retryable: true,
    };
  }
  return { reason: message?.slice(0, 160) || 'Auto-fill could not finish', advice: 'Open the application page and finish it manually, or retry once.', action: 'OPEN_MANUALLY', retryable: true };
}
