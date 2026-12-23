'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Linkedin,
  Loader2,
  Mail,
  Paperclip,
  Send,
  Sparkles,
  Trash2,
  Unplug,
} from 'lucide-react';
import { AppGate } from '@/components/app-gate';
import { Badge, Button, Card, Input, Skeleton, Textarea, cn } from '@/components/ui';
import { ApiError, apiFetch } from '@/lib/api';
import { isTrustedGoogleOAuthUrl } from '@/lib/safe-url';

type Channel = 'EMAIL' | 'LINKEDIN';
type ContextKind = 'JD' | 'POST' | 'NONE';
type Tone = 'professional' | 'friendly' | 'concise';

interface GmailStatus {
  serverConfigured: boolean;
  connected: boolean;
  email: string | null;
}
interface Draft {
  subject: string;
  body: string;
  provider: string;
  model: string;
  usedTemplate?: boolean;
  /** True when no AI model wrote this text. */
  instant?: boolean;
  resume: { id: string; fileName: string } | null;
  mode?: 'generated' | 'template-filled' | 'template-improved';
  subjectOptions?: string[];
  changes?: Array<{ type: 'added' | 'removed'; text: string }>;
  userClaimWarnings?: string[];
  quality?: { attempts: number; score?: number; issues: string[] };
}
interface EmailTemplate {
  id: string;
  name: string;
  intent: string;
  subject: string;
  body: string;
}
const INTENTS = [
  { value: 'COLD', label: 'First message' },
  { value: 'REFERRAL', label: 'Ask for a referral' },
  { value: 'FOLLOW_UP', label: 'Follow up (no reply yet)' },
  { value: 'THANK_YOU', label: 'Thank you after interview' },
  { value: 'REPLY', label: 'Reply to their message' },
] as const;
interface HistoryItem {
  id: string;
  channel: Channel;
  status: 'DRAFT' | 'SENT' | 'FAILED' | 'COPIED' | 'TEST_SENT';
  recipientName: string | null;
  recipientEmail: string | null;
  recipientLinkedin: string | null;
  company: string | null;
  roleTitle: string | null;
  subject: string | null;
  body: string;
  error: string | null;
  createdAt: string;
}
interface History {
  items: HistoryItem[];
  sentToday: number;
  dailyLimit: number;
}

const LINKEDIN_LIMIT = 900;

/** Says plainly who wrote the text on screen. */
function draftLabel(d: Draft): string {
  if (d.mode === 'template-filled') return 'Your template, details filled in';
  if (d.instant || d.usedTemplate || d.provider === 'mock') return 'Quick draft from your profile (no AI)';
  return `AI draft · ${d.provider} · ${d.model}`;
}

export default function OutreachPage() {
  return (
    <AppGate>
      <OutreachContent />
    </AppGate>
  );
}

function OutreachContent() {
  const qc = useQueryClient();
  const [channel, setChannel] = useState<Channel>('LINKEDIN');
  const [contextKind, setContextKind] = useState<ContextKind>('POST');
  const [context, setContext] = useState('');
  const [recruiterName, setRecruiterName] = useState('');
  const [company, setCompany] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [to, setTo] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [tone, setTone] = useState<Tone>('professional');
  const [senderNote, setSenderNote] = useState('');
  const [intent, setIntent] = useState<(typeof INTENTS)[number]['value']>('COLD');
  const [templateId, setTemplateId] = useState('');
  const [templateMode, setTemplateMode] = useState<'improve' | 'asis'>('improve');
  const [tplName, setTplName] = useState('');
  const [attachResume, setAttachResume] = useState(true);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [draftMeta, setDraftMeta] = useState<Draft | null>(null);
  const [aiPending, setAiPending] = useState(false);
  /** AI version that arrived after the user had started working with the draft on screen. */
  const [aiOffer, setAiOffer] = useState<Draft | null>(null);
  /** Only the latest request may touch the screen. */
  const requestId = useRef(0);
  /** What the draft on screen was written for. */
  const shownFor = useRef('');
  /** The user edited, sent or copied the text on screen, so nothing may replace it without asking. */
  const touched = useRef(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  // Prefill the recipient when arriving from the Email Validator & Finder (?to=name@company.com).
  useEffect(() => {
    const prefill = new URLSearchParams(window.location.search).get('to');
    if (prefill && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(prefill) && prefill.length <= 254) {
      setTo(prefill);
      setChannel('EMAIL');
    }
  }, []);

  const gmail = useQuery({
    queryKey: ['gmail-status'],
    queryFn: () => apiFetch<GmailStatus>('/outreach/gmail/status'),
  });
  const history = useQuery({
    queryKey: ['outreach-history'],
    queryFn: () => apiFetch<History>('/outreach/history?limit=30'),
  });

  // Result of the Google redirect (?gmail=connected|error)
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const state = p.get('gmail');
    if (!state) return;
    setNotice(
      state === 'connected'
        ? { tone: 'ok', text: `Gmail connected${p.get('email') ? `: ${p.get('email')}` : ''}.` }
        : { tone: 'err', text: `Gmail connect failed: ${p.get('reason') || 'unknown error'}` },
    );
    void qc.invalidateQueries({ queryKey: ['gmail-status'] });
    window.history.replaceState({}, '', '/outreach');
  }, [qc]);

  const fail = (e: unknown) =>
    setNotice({ tone: 'err', text: e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong' });

  const connect = useMutation({
    mutationFn: () => apiFetch<{ url: string }>('/outreach/gmail/auth-url'),
    onSuccess: (r) => {
      if (!isTrustedGoogleOAuthUrl(r.url)) {
        setNotice({ tone: 'err', text: 'Unexpected OAuth redirect URL returned by server.' });
        return;
      }
      window.location.href = r.url;
    },
    onError: fail,
  });
  const disconnect = useMutation({
    mutationFn: () => apiFetch('/outreach/gmail', { method: 'DELETE' }),
    onSuccess: () => {
      setNotice({ tone: 'ok', text: 'Gmail disconnected.' });
      void qc.invalidateQueries({ queryKey: ['gmail-status'] });
    },
    onError: fail,
  });

  const { data: templates = [], refetch: refetchTemplates } = useQuery({
    queryKey: ['outreach-templates'],
    queryFn: () => apiFetch<EmailTemplate[]>('/outreach/templates'),
  });
  const saveTemplate = useMutation({
    mutationFn: () =>
      apiFetch<EmailTemplate>('/outreach/templates', {
        method: 'POST',
        body: JSON.stringify({ name: tplName.trim(), intent, subject, body }),
      }),
    onSuccess: (t) => {
      setTplName('');
      setTemplateId(t.id);
      setNotice({ tone: 'ok', text: `Saved template "${t.name}". Use {{recruiter_first_name}}, {{company}}, {{role}}, {{my_name}} to personalise it.` });
      void refetchTemplates();
    },
    onError: fail,
  });
  const showDraft = (d: Draft) => {
    touched.current = false;
    setDraftMeta(d);
    setSubject(d.subject);
    setBody(d.body);
    setAiOffer(null);
  };
  const editSubject = (v: string) => {
    touched.current = true;
    setSubject(v);
  };
  const editBody = (v: string) => {
    touched.current = true;
    setBody(v);
  };
  const switchChannel = (c: Channel) => {
    if (c === channel) return;
    requestId.current += 1; // a draft for the other channel must not land here
    setAiPending(false);
    setAiOffer(null);
    setChannel(c);
  };

  /** Shows a draft built from the profile at once, then swaps in the AI version, or offers it if the user has begun editing. */
  const generate = async () => {
    const id = ++requestId.current;
    const current = () => id === requestId.current;
    const request = {
      channel,
      tone,
      contextKind: context.trim() ? contextKind : 'NONE',
      context: context.trim() || undefined,
      recruiterName: recruiterName.trim() || undefined,
      company: company.trim() || undefined,
      roleTitle: roleTitle.trim() || undefined,
      senderNote: senderNote.trim() || undefined,
      intent,
      templateId: templateId || undefined,
      templateMode,
    };
    const post = (extra?: { instant: true }) => apiFetch<Draft>('/outreach/generate', { method: 'POST', body: JSON.stringify({ ...request, ...extra }) });
    const key = JSON.stringify(request);
    // Asking again for the same message keeps the better draft on screen until the new one is ready.
    const sameMessage = Boolean(draftMeta) && shownFor.current === key;
    const wantsQuick = !(templateId && templateMode === 'asis') && !sameMessage;
    let aiDone = false;
    setAiPending(true);
    setAiOffer(null);
    setNotice(null);
    if (!sameMessage) touched.current = false; // edits to this same message are kept; the AI version is offered instead

    if (wantsQuick) {
      void post({ instant: true })
        .then((d) => {
          if (!current() || aiDone || touched.current) return;
          shownFor.current = key;
          showDraft(d);
        })
        .catch(() => undefined); // the AI request below reports the problem
    }
    try {
      const d = await post();
      if (!current()) return;
      aiDone = true;
      const noAi = d.instant && d.mode !== 'template-filled';
      if (!touched.current) {
        // A local fallback says nothing new when a draft for this message is already on screen.
        if (!noAi || shownFor.current !== key) showDraft(d);
        shownFor.current = key;
      } else if (!noAi) {
        setAiOffer(d);
      }
      if (noAi) setNotice({ tone: 'err', text: 'The AI version is not available right now. The draft below uses only your profile; edit it or try again.' });
    } catch (e) {
      if (!current()) return;
      const reason = e instanceof Error ? e.message : 'Something went wrong';
      setNotice({ tone: 'err', text: shownFor.current === key ? `The AI version could not be written (${reason}). The draft on screen is still usable.` : reason });
    } finally {
      if (current()) setAiPending(false);
    }
  };

  const common = {
    recipientName: recruiterName.trim() || undefined,
    company: company.trim() || undefined,
    roleTitle: roleTitle.trim() || undefined,
    contextKind: context.trim() ? contextKind : 'NONE',
  };

  const send = useMutation({
    mutationFn: (allowDuplicate: boolean) =>
      apiFetch<{ attached: boolean; warning: string | null }>('/outreach/send', {
        method: 'POST',
        body: JSON.stringify({ ...common, to: to.trim(), subject, body, attachResume, allowDuplicate }),
      }),
    onSuccess: (r) => {
      setNotice({
        tone: 'ok',
        text: `Email sent to ${to.trim()}${r.attached ? ' with resume attached' : ''}.${r.warning ? ` ${r.warning}` : ''}`,
      });
      void qc.invalidateQueries({ queryKey: ['outreach-history'] });
    },
    onError: (e, allowDuplicate) => {
      if (e instanceof ApiError && e.status === 409 && !allowDuplicate && /already emailed/i.test(e.message)) {
        if (window.confirm(`${e.message}\n\nSend anyway?`)) send.mutate(true);
        return;
      }
      fail(e);
      void qc.invalidateQueries({ queryKey: ['outreach-history'] });
    },
  });

  const testSend = useMutation({
    mutationFn: () =>
      apiFetch<{ sentTo: string; attached: boolean; warning: string | null }>('/outreach/test-send', {
        method: 'POST',
        body: JSON.stringify({ subject, body, attachResume }),
      }),
    onSuccess: (r) =>
      setNotice({
        tone: 'ok',
        text: `Test email sent to your own inbox (${r.sentTo})${r.attached ? ' with resume' : ''}. Check it before sending to the recruiter.${r.warning ? ` ${r.warning}` : ''}`,
      }),
    onError: fail,
  });

  const logCopy = useMutation({
    mutationFn: () =>
      apiFetch('/outreach/log', {
        method: 'POST',
        body: JSON.stringify({
          channel: 'LINKEDIN',
          body,
          recipientLinkedin: linkedinUrl.trim() || undefined,
          ...common,
        }),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['outreach-history'] }),
  });

  const remove = useMutation({
    mutationFn: (id: string) => apiFetch(`/outreach/${id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['outreach-history'] }),
    onError: fail,
  });

  const copyLinkedIn = async () => {
    touched.current = true;
    try {
      await navigator.clipboard.writeText(body);
      setNotice({ tone: 'ok', text: 'Message copied. Paste it in the LinkedIn message / connection note box.' });
      logCopy.mutate();
    } catch {
      setNotice({ tone: 'err', text: 'Clipboard blocked by the browser. Select the text and copy manually.' });
    }
  };

  const linkedinOverLimit = channel === 'LINKEDIN' && body.length > LINKEDIN_LIMIT;
  const emailReady = channel === 'EMAIL' && subject.trim() && body.trim().length >= 10;
  const gmailReady = Boolean(gmail.data?.connected);
  const profileLink = useMemo(() => {
    const u = linkedinUrl.trim();
    return /^https?:\/\/([a-z]+\.)?linkedin\.com\//i.test(u) ? u : '';
  }, [linkedinUrl]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Recruiter Outreach</h1>
        <p className="text-sm text-muted-foreground">
          Generate a cold LinkedIn message or email from your real profile + resume, matched to the job description or
          the recruiter&apos;s post. Test it on yourself first, then send via your Gmail.
        </p>
      </div>

      {notice && (
        <div
          role="status"
          className={cn(
            'flex items-start gap-2 rounded-lg border p-3 text-sm',
            notice.tone === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
          )}
        >
          <span className="flex-1">{notice.text}</span>
          <button className="text-xs underline" onClick={() => setNotice(null)}>
            dismiss
          </button>
        </div>
      )}

      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-red-500/10 text-red-600">
              <Mail className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-semibold">Gmail connection</h2>
              {gmail.isLoading ? (
                <Skeleton className="mt-1 h-4 w-48" />
              ) : gmail.data?.connected ? (
                <p className="text-sm text-muted-foreground">
                  Sending as <strong>{gmail.data.email}</strong>. Only the &quot;send email&quot; permission is used.
                </p>
              ) : gmail.data && !gmail.data.serverConfigured ? (
                <p className="text-sm text-amber-600">
                  Server missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET. Add them and enable the Gmail API.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">Connect Gmail to email recruiters with your resume attached.</p>
              )}
            </div>
          </div>
          {gmail.data?.connected ? (
            <Button variant="outline" size="sm" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>
              <Unplug className="h-4 w-4" /> Disconnect
            </Button>
          ) : (
            <Button onClick={() => connect.mutate()} disabled={connect.isPending || gmail.data?.serverConfigured === false}>
              {connect.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
              Connect Gmail
            </Button>
          )}
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ['LINKEDIN', 'LinkedIn message', Linkedin],
                ['EMAIL', 'Email via Gmail', Mail],
              ] as const
            ).map(([value, label, Icon]) => (
              <button
                key={value}
                onClick={() => switchChannel(value)}
                className={cn(
                  'flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition',
                  channel === value ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted',
                )}
              >
                <Icon className="h-4 w-4" /> {label}
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium">
              Recruiter name
              <Input value={recruiterName} onChange={(e) => setRecruiterName(e.target.value)} placeholder="Rohit Sharma" />
            </label>
            <label className="space-y-1 text-xs font-medium">
              Company
              <Input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Acme Corp" />
            </label>
            <label className="space-y-1 text-xs font-medium">
              Role
              <Input value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} placeholder="Backend Engineer" />
            </label>
            {channel === 'EMAIL' ? (
              <label className="space-y-1 text-xs font-medium">
                Recruiter email
                <Input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="recruiter@company.com" />
              </label>
            ) : (
              <label className="space-y-1 text-xs font-medium">
                Recruiter LinkedIn URL
                <Input value={linkedinUrl} onChange={(e) => setLinkedinUrl(e.target.value)} placeholder="https://linkedin.com/in/..." />
              </label>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['POST', "Recruiter's post"],
                  ['JD', 'Job description'],
                  ['NONE', 'Profile only'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  onClick={() => setContextKind(value)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-medium transition',
                    contextKind === value ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-muted',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {contextKind !== 'NONE' && (
              <Textarea
                rows={7}
                value={context}
                onChange={(e) => setContext(e.target.value)}
                placeholder={
                  contextKind === 'POST'
                    ? "Paste the recruiter's LinkedIn hiring post here…"
                    : 'Paste the job description here…'
                }
              />
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium">
              Tone
              <select
                value={tone}
                onChange={(e) => setTone(e.target.value as Tone)}
                className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
              >
                <option value="professional">Professional</option>
                <option value="friendly">Friendly</option>
                <option value="concise">Short &amp; direct</option>
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium">
              Anything to emphasise (optional)
              <Input value={senderNote} onChange={(e) => setSenderNote(e.target.value)} placeholder="Available to join immediately" />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs font-medium">
              What is this message for?
              <select value={intent} onChange={(e) => setIntent(e.target.value as typeof intent)} className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
                {INTENTS.map((i) => (
                  <option key={i.value} value={i.value}>
                    {i.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs font-medium">
              My own template (optional)
              <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="">Write it for me</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {templateId && (
            <div className="rounded-lg bg-muted/40 p-3 text-xs">
              <label className="mr-4 inline-flex items-center gap-1.5">
                <input type="radio" checked={templateMode === 'improve'} onChange={() => setTemplateMode('improve')} /> Improve my template (keeps my wording and structure)
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="radio" checked={templateMode === 'asis'} onChange={() => setTemplateMode('asis')} /> Use as-is (only fill names)
              </label>
            </div>
          )}

          <Button className="w-full" onClick={() => void generate()} disabled={aiPending}>
            {aiPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {draftMeta ? 'Regenerate draft' : 'Generate draft from my profile'}
          </Button>
        </Card>

        <Card className="space-y-4 p-5">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Your message</h2>
            {draftMeta && (
              <Badge tone="blue">{draftLabel(draftMeta)}</Badge>
            )}
          </div>

          {aiPending && (
            <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {draftMeta ? 'Writing the AI version. You can already edit or use this draft; your edits will not be overwritten.' : 'Writing your draft...'}
            </p>
          )}
          {aiOffer && (
            <div role="status" className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-xs">
              <p className="font-medium">The AI version is ready. Your current text was kept because you already used or edited it.</p>
              <details>
                <summary className="cursor-pointer">Preview</summary>
                {aiOffer.subject && <p className="mt-2 font-medium">{aiOffer.subject}</p>}
                <p className="mt-1 whitespace-pre-wrap">{aiOffer.body}</p>
              </details>
              <div className="flex gap-2">
                <Button size="sm" type="button" onClick={() => showDraft(aiOffer)}>
                  Use the AI version
                </Button>
                <Button size="sm" variant="outline" type="button" onClick={() => setAiOffer(null)}>
                  Keep mine
                </Button>
              </div>
            </div>
          )}

          {!draftMeta && !body ? (
            <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              Fill the details on the left and generate. You can edit everything before sending. Facts come only from
              your saved profile and default resume.
            </p>
          ) : (
            <>
              {channel === 'EMAIL' && (
                <label className="space-y-1 text-xs font-medium">
                  Subject
                  <Input value={subject} onChange={(e) => editSubject(e.target.value)} maxLength={200} />
                  {(draftMeta?.subjectOptions?.length ?? 0) > 1 && (
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      {draftMeta!.subjectOptions!.map((o) => (
                        <button key={o} type="button" onClick={() => editSubject(o)} className={`rounded-full border px-2.5 py-0.5 text-[11px] ${o === subject ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'}`}>
                          {o}
                        </button>
                      ))}
                    </span>
                  )}
                </label>
              )}
              {draftMeta?.mode === 'template-improved' && draftMeta.changes && (
                <details className="rounded-lg border border-border p-3 text-xs" open>
                  <summary className="cursor-pointer font-medium">What changed in your template ({draftMeta.changes.length})</summary>
                  <ul className="mt-2 space-y-1">
                    {draftMeta.changes.map((c, i) => (
                      <li key={i} className={c.type === 'added' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 line-through'}>
                        {c.type === 'added' ? '+ ' : '- '}
                        {c.text}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {draftMeta?.userClaimWarnings && draftMeta.userClaimWarnings.length > 0 && (
                <p className="rounded-lg border border-amber-500/40 p-2 text-xs text-amber-700 dark:text-amber-400">
                  Your template says things that are not in your profile or resume: {draftMeta.userClaimWarnings.join('; ')}. Kept as you wrote it. Check they are true.
                </p>
              )}
              {channel === 'EMAIL' && body.trim().length >= 10 && (
                <div className="flex items-center gap-2 text-xs">
                  <Input className="h-8 max-w-[220px]" placeholder="Save this as my template: name" value={tplName} onChange={(e) => setTplName(e.target.value)} />
                  <Button size="sm" variant="outline" type="button" disabled={!tplName.trim() || saveTemplate.isPending} onClick={() => {
                      touched.current = true;
                      saveTemplate.mutate();
                    }}>
                    Save template
                  </Button>
                  <span className="text-muted-foreground">Tip: replace names with {'{{recruiter_first_name}}'}, {'{{company}}'}, {'{{role}}'}.</span>
                </div>
              )}
              <div className="space-y-1">
                <Textarea rows={channel === 'EMAIL' ? 13 : 7} value={body} onChange={(e) => editBody(e.target.value)} />
                {channel === 'LINKEDIN' && (
                  <p className={cn('text-right text-xs', linkedinOverLimit ? 'text-red-600' : 'text-muted-foreground')}>
                    {body.length}/{LINKEDIN_LIMIT} (LinkedIn DM)
                  </p>
                )}
              </div>

              {channel === 'EMAIL' ? (
                <>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={attachResume} onChange={(e) => setAttachResume(e.target.checked)} />
                    <Paperclip className="h-4 w-4" />
                    Attach my default resume{draftMeta?.resume ? ` (${draftMeta.resume.fileName})` : ''}
                    {draftMeta && !draftMeta.resume && <Badge tone="amber">no resume uploaded</Badge>}
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      onClick={() => {
                        touched.current = true;
                        testSend.mutate();
                      }}
                      disabled={!gmailReady || !emailReady || testSend.isPending}
                      title={gmailReady ? '' : 'Connect Gmail first'}
                    >
                      {testSend.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      Send test to myself
                    </Button>
                    <Button
                      onClick={() => {
                        touched.current = true;
                        send.mutate(false);
                      }}
                      disabled={!gmailReady || !emailReady || !to.trim() || send.isPending}
                      title={!gmailReady ? 'Connect Gmail first' : !to.trim() ? 'Enter recruiter email' : ''}
                    >
                      {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                      Send to recruiter
                    </Button>
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => void copyLinkedIn()} disabled={!body.trim()}>
                    <Copy className="h-4 w-4" /> Copy message
                  </Button>
                  {profileLink && (
                    <a href={profileLink} target="_blank" rel="noreferrer">
                      <Button variant="outline" type="button">
                        <ExternalLink className="h-4 w-4" /> Open recruiter profile
                      </Button>
                    </a>
                  )}
                  {linkedinOverLimit && (
                    <p className="w-full text-xs text-amber-600">
                      Over 900 characters: shorten it so it reads like a quick DM.
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </Card>
      </div>

      <Card className="p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">Outreach history</h2>
          {history.data && (
            <span className="text-xs text-muted-foreground">
              Emails sent in last 24h: {history.data.sentToday}/{history.data.dailyLimit}
            </span>
          )}
        </div>
        {history.isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : !history.data?.items.length ? (
          <p className="text-sm text-muted-foreground">Nothing yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {history.data.items.map((h) => (
              <li key={h.id} className="flex items-start gap-3 py-3">
                <span className="mt-0.5 text-muted-foreground">
                  {h.channel === 'EMAIL' ? <Mail className="h-4 w-4" /> : <Linkedin className="h-4 w-4" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium">
                      {h.recipientName || h.recipientEmail || h.recipientLinkedin || 'Recruiter'}
                    </span>
                    {h.company && <span className="text-muted-foreground">· {h.company}</span>}
                    <Badge tone={h.status === 'SENT' ? 'green' : h.status === 'FAILED' ? 'red' : h.status === 'COPIED' ? 'blue' : 'neutral'}>
                      {h.status === 'TEST_SENT' ? 'TEST' : h.status}
                    </Badge>
                    <span className="text-xs text-muted-foreground">{new Date(h.createdAt).toLocaleString()}</span>
                  </div>
                  <p className="line-clamp-2 text-xs text-muted-foreground">{h.error || h.subject || h.body}</p>
                </div>
                <button
                  className="text-muted-foreground hover:text-red-600"
                  aria-label="Delete entry"
                  onClick={() => remove.mutate(h.id)}
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
