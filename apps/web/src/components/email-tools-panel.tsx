'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Copy, MailCheck, Search, Send } from 'lucide-react';
import { limitAdvice } from '@applypilot/config';
import type {
  EmailDomainSearchResultDto,
  EmailToolsQuotaDto,
  EmailVerifyResultDto,
  EmailVerifyStatus,
} from '@applypilot/shared-types';
import { Badge, Button, Card, Input, cn } from '@/components/ui';
import { ApiError, apiFetch } from '@/lib/api';

const STATUS_TONE: Record<EmailVerifyStatus, 'green' | 'red' | 'amber' | 'neutral'> = {
  valid: 'green',
  invalid: 'red',
  risky: 'amber',
  unknown: 'neutral',
};

const STATUS_LABEL: Record<EmailVerifyStatus, string> = {
  valid: 'Valid',
  invalid: 'Invalid',
  risky: 'Risky',
  unknown: 'Unconfirmed',
};

type Tab = 'verify' | 'domain';

function CopyButton({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={`Copy ${value}`}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
    </Button>
  );
}

function CheckRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border/60 py-1.5 text-sm last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

const yn = (v: boolean | null, yes = 'Yes', no = 'No') => (v === null ? '—' : v ? yes : no);

function VerifyResult({ result }: { result: EmailVerifyResultDto }) {
  const c = result.checks;
  const isCatchAllAccepted = (c.catchAll === true && c.smtp === 'accepted' && !c.disposable) || (result.acceptsMail === true && c.catchAll === true && !c.disposable);
  const isHighConfidenceCatchAll = isCatchAllAccepted && (result.confidence ?? 0) >= 0.95;
  const banner = {
    yes: { cls: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300', title: 'Email will be delivered' },
    likely: { cls: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300', title: 'Likely delivered' },
    no: { cls: 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300', title: 'Email will NOT be delivered' },
    unsure: isHighConfidenceCatchAll
      ? {
          cls: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
          title: 'Accepts mail (Catch-All domain)',
        }
      : {
          cls: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
          title: 'Cannot be sure',
        },
  }[result.deliverable];
  return (
    <Card className="space-y-4 p-4">
      <div role="status" className={cn('rounded-xl border px-4 py-3', banner.cls)}>
        <p className="text-base font-semibold">{banner.title}</p>
        <p className="text-sm">{result.verdict}</p>
        {result.evidence?.map((e) => (
          <p key={e} className="mt-1 text-xs opacity-90">
            Evidence: {e}
          </p>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="break-all text-sm font-semibold">{result.email}</span>
          <CopyButton value={result.email} />
        </div>
        <div className="flex items-center gap-2">
          {result.verifiedBy === 'api' && <Badge tone="blue">API verified</Badge>}
          {typeof result.confidence === 'number' && result.confidence >= 0.5 && (
            <Badge tone="blue">{Math.round(result.confidence * 100)}% likely real</Badge>
          )}
          <Badge tone={STATUS_TONE[result.status]}>{STATUS_LABEL[result.status]}</Badge>
        </div>
      </div>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        {result.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      {result.suggestion && (
        <p className="text-sm">
          Did you mean <strong>{result.suggestion}</strong>?
        </p>
      )}
      <div>
        <CheckRow
          label="Accepts incoming mail"
          value={
            result.acceptsMail === true
              ? 'Yes'
              : result.acceptsMail === false
                ? 'No (will bounce)'
                : 'Inconclusive'
          }
        />
        <CheckRow label="Valid format" value={yn(c.syntax)} />
        <CheckRow label="Domain can receive mail (MX)" value={yn(c.mx)} />
        <CheckRow
          label="SPF / DMARC configured"
          value={
            c.spf === undefined && c.dmarc === undefined
              ? '—'
              : `${yn(c.spf ?? null, 'SPF ✓', 'No SPF')} · ${yn(c.dmarc ?? null, c.dmarcPolicy ? `DMARC (${c.dmarcPolicy})` : 'DMARC ✓', 'No DMARC')}`
          }
        />
        <CheckRow
          label="Mailbox check"
          value={
            c.smtp === 'accepted' && c.catchAll === true && (result.confidence ?? 0) < 0.95
              ? 'Unconfirmed (Catch-all)'
              : { accepted: 'Accepted', rejected: 'Rejected', unknown: 'Inconclusive', skipped: 'Skipped' }[c.smtp]
          }
        />
        {result.smtpDiagnostic && <CheckRow label="SMTP response" value={<span className="max-w-[260px] truncate text-right text-xs">{result.smtpDiagnostic}</span>} />}
        {result.mailboxFull && <CheckRow label="Mailbox full" value="Yes (over quota)" />}
        <CheckRow label="Catch-all domain" value={yn(c.catchAll)} />
        <CheckRow label="Disposable domain" value={yn(c.disposable)} />
        <CheckRow label="Role-based (info@, support@…)" value={yn(c.roleBased)} />
        <CheckRow label="Free provider" value={yn(c.freeProvider)} />
        <CheckRow label="Mail provider" value={result.provider ?? '—'} />
      </div>
      {(result.mxHost || result.smtpDiagnostic) && (
        <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 px-3 py-2.5 font-mono text-xs">
          <p className="font-sans text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Live SMTP Check</p>
          {result.mxHost && (
            <div className="flex flex-wrap justify-between gap-2">
              <span className="text-muted-foreground">MX Server</span>
              <span className="font-medium">{result.mxHost}</span>
            </div>
          )}
          {result.smtpDiagnostic && (
            <div className="flex flex-wrap justify-between gap-2">
              <span className="break-all text-muted-foreground">{result.email}</span>
              <span
                className={cn(
                  'font-medium',
                  c.smtp === 'accepted' && (!c.catchAll || (result.confidence ?? 0) >= 0.95)
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : c.smtp === 'rejected'
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-amber-600 dark:text-amber-400',
                )}
              >
                {c.smtp === 'accepted' && c.catchAll === true && (result.confidence ?? 0) < 0.95
                  ? `${result.smtpCode ?? 250} Catch-all accept (mailbox unconfirmed)`
                  : result.smtpDiagnostic}
              </span>
            </div>
          )}
          {isCatchAllAccepted && (
            <p className="pt-1 font-sans text-[11px] text-muted-foreground">
              This domain has Catch-All enabled, so its mail server accepts every address on the domain without bouncing.
            </p>
          )}
        </div>
      )}
      {result.blockedReason === 'ip_policy' && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-muted-foreground">
          This mail server rejected SMTP probing from this host&apos;s IP (dynamic/residential IP policy such as Spamhaus PBL). For exact mailbox checks on Zoho/Outlook from this server, set{' '}
          <code className="font-mono">REACHER_API_URL</code> (self-hosted open source) or an API key (<code className="font-mono">ZEROBOUNCE_API_KEY</code>, <code className="font-mono">HUNTER_API_KEY</code>,{' '}
          <code className="font-mono">MILLIONVERIFIER_API_KEY</code>).
        </p>
      )}
    </Card>
  );
}

function DomainResult({ result }: { result: EmailDomainSearchResultDto }) {
  return (
    <Card className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">{result.organization ? `${result.organization} · ${result.domain}` : result.domain}</p>
          <p className="text-xs text-muted-foreground">
            {result.emails.length} address{result.emails.length === 1 ? '' : 'es'} · {result.pagesScanned} public page
            {result.pagesScanned === 1 ? '' : 's'} scanned
            {result.pattern ? ` · pattern ${result.pattern}` : ''}
          </p>
        </div>
        {result.acceptAll && <Badge tone="amber">Catch-all domain</Badge>}
      </div>

      {result.emails.length > 0 && (
        <div className="divide-y divide-border/60">
          {result.emails.map((e) => (
            <div key={e.email} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p className="break-all text-sm font-medium">{e.email}</p>
                <p className="text-xs text-muted-foreground">
                  {e.name ? `${e.name} · ` : ''}
                  {e.source === 'website' ? 'Listed on website' : 'Pattern match'} · {Math.round(e.confidence * 100)}% confidence
                </p>
              </div>
              <div className="flex items-center gap-1">
                <Badge tone={STATUS_TONE[e.status]}>{STATUS_LABEL[e.status]}</Badge>
                <CopyButton value={e.email} />
                <Link href={`/outreach?to=${encodeURIComponent(e.email)}`} aria-label={`Use ${e.email} in outreach`}>
                  <Button size="sm" variant="ghost">
                    <Send className="h-3.5 w-3.5" />
                  </Button>
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      {result.notes.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          {result.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function EmailToolsPanel() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('verify');
  const [email, setEmail] = useState('');
  const [domain, setDomain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verified, setVerified] = useState<EmailVerifyResultDto | null>(null);
  const [searched, setSearched] = useState<EmailDomainSearchResultDto | null>(null);

  const quotaQuery = useQuery({
    queryKey: ['email-tools-quota'],
    queryFn: () => apiFetch<EmailToolsQuotaDto>('/email-tools/quota'),
  });
  const quota = quotaQuery.data;

  const onError = (err: unknown) => {
    setError(err instanceof ApiError || err instanceof Error ? err.message : 'Something went wrong.');
    void qc.invalidateQueries({ queryKey: ['email-tools-quota'] });
  };
  const onDone = () => {
    setError(null);
    void qc.invalidateQueries({ queryKey: ['email-tools-quota'] });
  };

  const verify = useMutation({
    mutationFn: () => apiFetch<EmailVerifyResultDto>('/email-tools/verify', { method: 'POST', body: JSON.stringify({ email }) }),
    onSuccess: (data) => {
      setVerified(data);
      onDone();
    },
    onError,
  });

  const search = useMutation({
    mutationFn: () => apiFetch<EmailDomainSearchResultDto>('/email-tools/domain-search', { method: 'POST', body: JSON.stringify({ domain }) }),
    onSuccess: (data) => {
      setSearched(data);
      onDone();
    },
    onError,
  });

  const busy = verify.isPending || search.isPending;

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <MailCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold">Email checks ({quota?.planCode ?? 'FREE'})</p>
            <p className="text-xs text-muted-foreground">
              {quota?.isUnlimited
                ? `Unlimited checks (${quota.usedToday} used today)`
                : quota?.dailyLimit === 0
                  ? 'Not included in the Free plan'
                  : `${quota?.usedToday ?? 0} / ${quota?.dailyLimit ?? 0} used today · domain search counts as 3`}
            </p>
          </div>
        </div>
        {quota && !quota.isUnlimited ? (
          <Link href="/pricing">
            <Button size="sm" variant={quota.upgradeRequired ? 'primary' : 'outline'}>
              See plans
            </Button>
          </Link>
        ) : quota ? (
          <Badge tone="green">Unlimited ✓</Badge>
        ) : null}
      </Card>

      {quota?.upgradeRequired && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              {quota.dailyLimit === 0 ? (
                <strong>Email checks are part of the paid plans.</strong>
              ) : (
                <>
                  <strong>Daily email-check limit reached.</strong> {limitAdvice(quota.planCode, quota.hasCustomKey)}
                </>
              )}
            </span>
          </div>
          <Link href="/pricing">
            <Button size="sm">See plans</Button>
          </Link>
        </div>
      )}

      <div role="tablist" className="inline-flex rounded-lg border border-border p-1">
        {(
          [
            ['verify', 'Verify an email'],
            ['domain', 'Find by company domain'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id);
              setError(null);
            }}
            className={cn(
              'rounded-md px-3 py-1.5 text-sm font-medium transition',
              tab === id ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <Card className="p-4">
        {tab === 'verify' ? (
          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (email.trim() && !busy) verify.mutate();
            }}
          >
            <Input
              type="email"
              inputMode="email"
              placeholder="name@company.com or anyone@gmail.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-label="Email address"
              maxLength={254}
            />
            <Button type="submit" disabled={busy || !email.trim() || quota?.upgradeRequired}>
              <MailCheck className="mr-1.5 h-4 w-4" />
              {verify.isPending ? 'Checking…' : 'Verify'}
            </Button>
          </form>
        ) : (
          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              if (domain.trim() && !busy) search.mutate();
            }}
          >
            <Input
              placeholder="startup.com"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              aria-label="Company domain"
              maxLength={300}
            />
            <Button type="submit" disabled={busy || !domain.trim() || quota?.upgradeRequired}>
              <Search className="mr-1.5 h-4 w-4" />
              {search.isPending ? 'Searching…' : 'Find emails'}
            </Button>
          </form>
        )}
        {search.isPending && (
          <p className="mt-2 text-xs text-muted-foreground">Scanning public pages and checking mail servers. This can take up to a minute.</p>
        )}
        {error && <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
      </Card>

      {tab === 'verify' && verified && <VerifyResult result={verified} />}
      {tab === 'domain' && searched && <DomainResult result={searched} />}

      <p className="text-xs text-muted-foreground">
        Checks use multi-MX STARTTLS SMTP verification, DNS MX/SPF/DMARC records, and public company website evidence — and never send an
        email. Gmail and Google Workspace answer mailbox checks directly when the host IP is allowed; providers such as Zoho or Outlook
        block probing from dynamic/residential IPs and show as &quot;Inconclusive&quot; unless <code className="font-mono">REACHER_API_URL</code>{' '}
        or a verification API key is configured.
      </p>
    </div>
  );
}
