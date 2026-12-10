import React, { useEffect, useState } from 'react';
import { extensionApi } from '../lib/api';
import { gmailCompose, type GmailComposeOutcome } from './linkedin-bridge';

type Channel = 'EMAIL' | 'LINKEDIN';
type ContextKind = 'JD' | 'POST';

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
  resume: { id: string; fileName: string } | null;
  grounding?: { hasResumeData?: boolean; usedConversation?: boolean };
}
export interface ComposeOutcome {
  ok: boolean;
  stage: 'message' | 'connect-note' | 'none';
  typed: boolean;
  truncatedTo?: number;
  reason?: string;
}
export interface ChatInfo {
  source: 'chat' | 'profile' | 'none';
  recruiterName?: string;
  linkedinUrl?: string;
  messages: Array<{ from: 'me' | 'them'; text: string }>;
}

interface Props {
  profileId: string;
  /** Roles the user saved on their profile (target roles + current designation). */
  roles: string[];
  webUrl: string;
  readChat: (readMessages: boolean) => Promise<ChatInfo>;
  getSelection: () => Promise<string>;
  composeOnTab: (text: string) => Promise<ComposeOutcome>;
  sendOnTab: () => Promise<{ ok: boolean; reason?: string }>;
  onBack: () => void;
  onError: (msg: string | null) => void;
}

const CONSENT_KEY = 'outreachReadChat';
const LINKEDIN_LIMIT = 900;

export function OutreachScreen({
  profileId,
  roles,
  webUrl,
  readChat,
  getSelection,
  composeOnTab,
  sendOnTab,
  onBack,
  onError,
}: Props) {
  const [channel, setChannel] = useState<Channel>('LINKEDIN');
  const [role, setRole] = useState(roles[0] ?? '');
  const [customRole, setCustomRole] = useState('');
  const [context, setContext] = useState('');
  const [kind, setKind] = useState<ContextKind>('JD');
  const [consent, setConsent] = useState(false);
  const [recruiter, setRecruiter] = useState<{ name?: string; url?: string; msgs: number; detected: boolean } | null>(null);
  const [company, setCompany] = useState('');
  const [manualName, setManualName] = useState('');
  const [to, setTo] = useState('');
  const [attachResume, setAttachResume] = useState(true);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [typed, setTyped] = useState(false);
  const [gmail, setGmail] = useState<GmailStatus | null>(null);
  const [busy, setBusy] = useState<'' | 'write' | 'send' | 'test'>('');
  const [ok, setOk] = useState<string | null>(null);

  const activeRole = (customRole.trim() || role).trim();

  useEffect(() => {
    chrome.storage.local.get(CONSENT_KEY).then((v) => setConsent(v[CONSENT_KEY] === true)).catch(() => undefined);
  }, []);

  const loadGmail = () =>
    extensionApi<GmailStatus>('/outreach/gmail/status')
      .then(setGmail)
      .catch(() => setGmail(null));
  useEffect(() => {
    if (channel !== 'EMAIL') return;
    void loadGmail();
    const onFocus = () => void loadGmail();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [channel]);

  const toggleConsent = (v: boolean) => {
    setConsent(v);
    void chrome.storage.local.set({ [CONSENT_KEY]: v });
  };

  const run = async (label: typeof busy, fn: () => Promise<void>) => {
    setBusy(label);
    setOk(null);
    onError(null);
    try {
      await fn();
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setBusy('');
    }
  };

  const useSelection = () =>
    run('', async () => {
      const t = await getSelection();
      if (!t) throw new Error('Select the post / job text on the page first, then press this again.');
      setContext(t);
    });

  const generate = async (opts: {
    recruiterName?: string;
    messages?: ChatInfo['messages'];
    variant?: 'dm' | 'note';
    maxChars?: number;
  }) =>
    extensionApi<Draft>('/outreach/generate', {
      method: 'POST',
      body: JSON.stringify({
        channel,
        profileId: profileId || undefined,
        roleTitle: activeRole || undefined,
        company: company.trim() || undefined,
        recruiterName: opts.recruiterName || undefined,
        contextKind: context.trim() ? kind : 'NONE',
        context: context.trim() || undefined,
        conversation: opts.messages?.length ? opts.messages : undefined,
        variant: channel === 'LINKEDIN' ? opts.variant ?? 'dm' : undefined,
        maxChars: opts.maxChars,
      }),
    });

  const writeLinkedIn = () =>
    run('write', async () => {
      // 1. who is this chat with? (name always; last 5 messages only if the user agreed)
      let chat: ChatInfo = { source: 'none', messages: [] };
      let tabProblem = '';
      try {
        chat = await readChat(consent);
      } catch (e) {
        tabProblem = e instanceof Error ? e.message : 'Could not read the LinkedIn tab';
      }
      const name = manualName.trim() || chat.recruiterName;
      setRecruiter({ name, url: chat.linkedinUrl, msgs: chat.messages.length, detected: Boolean(chat.recruiterName) });

      // 2. write from resume data + role (+ JD / chat if provided). Role and JD are both optional.
      const d = await generate({ recruiterName: name, messages: chat.messages });
      setDraft(d);
      setBody(d.body);
      setTyped(false);

      // 3. type it into the open LinkedIn box
      if (tabProblem) {
        setOk(`Message is ready below. ${tabProblem}`);
        return;
      }
      let r: ComposeOutcome;
      try {
        r = await composeOnTab(d.body);
      } catch (e) {
        setOk(`Message is ready below. ${e instanceof Error ? e.message : 'Could not reach the LinkedIn tab.'}`);
        return;
      }
      if (!r.ok) {
        setOk(`Message is ready below. Could not type into LinkedIn automatically: ${r.reason || 'unknown reason'}. Use Copy and paste it.`);
        return;
      }
      // Only a Connect-request note was available (not a real DM box): LinkedIn caps it, so rewrite it short
      // instead of cutting the full DM mid-sentence.
      if (r.stage === 'connect-note' && r.truncatedTo) {
        const short = await generate({ recruiterName: name, messages: chat.messages, variant: 'note', maxChars: r.truncatedTo });
        setDraft(short);
        setBody(short.body);
        const again = await composeOnTab(short.body);
        if (!again.ok) {
          setOk(`Short note is ready below. Could not type it automatically: ${again.reason || 'unknown reason'}. Use Copy.`);
          return;
        }
        r = again;
      }
      setTyped(true);
      setOk(
        (r.stage === 'connect-note'
          ? `Typed into the connection note${r.truncatedTo ? ` (trimmed to ${r.truncatedTo} chars)` : ''}.`
          : 'Typed into the LinkedIn message box.') +
          (chat.recruiterName ? '' : ' Could not detect the recruiter name, so it starts with a generic greeting.') +
          ' Review it, then send.',
      );
    });

  const typeInGmail = async (subj: string, text: string) => {
    let r: GmailComposeOutcome;
    try {
      r = await gmailCompose({ to: to.trim() || undefined, subject: subj, body: text });
    } catch (e) {
      setOk(`Email is ready below. ${e instanceof Error ? e.message : 'Could not reach Gmail.'}`);
      return;
    }
    if (!r.ok) {
      setOk(`Email is ready below. ${r.reason || 'Could not type into Gmail.'} Use the text below.`);
      return;
    }
    setOk(
      `Typed into a Gmail compose window${to.trim() ? '' : ' (add the recipient there)'}.` +
        (r.reason ? ` ${r.reason}` : '') +
        (attachResume ? ' Attach your resume in Gmail, review it, then press Send there.' : ' Review it, then press Send in Gmail.'),
    );
  };

  const writeEmail = () =>
    run('write', async () => {
      const d = await generate({});
      setDraft(d);
      setSubject(d.subject);
      setBody(d.body);
      await typeInGmail(d.subject, d.body);
    });

  const retypeEmail = () => run('write', () => typeInGmail(subject, body));

  const sendLinkedIn = () =>
    run('send', async () => {
      const r = await sendOnTab();
      if (!r.ok) throw new Error(r.reason || 'LinkedIn did not accept the send click.');
      await extensionApi('/outreach/log', {
        method: 'POST',
        body: JSON.stringify({
          channel: 'LINKEDIN',
          body,
          recipientName: recruiter?.name,
          recipientLinkedin: recruiter?.url,
          company: company.trim() || undefined,
          roleTitle: activeRole || undefined,
          contextKind: context.trim() ? kind : 'NONE',
        }),
      }).catch(() => undefined);
      setTyped(false);
      setOk('Sent on LinkedIn and saved to your outreach history.');
    });

  const emailMeta = {
    recipientName: undefined,
    company: company.trim() || undefined,
    roleTitle: activeRole || undefined,
    contextKind: context.trim() ? kind : 'NONE',
  };
  const sendEmail = (allowDuplicate = false): Promise<void> =>
    run('send', async () => {
      try {
        const r = await extensionApi<{ attached: boolean }>('/outreach/send', {
          method: 'POST',
          body: JSON.stringify({ ...emailMeta, to: to.trim(), subject, body, attachResume, allowDuplicate }),
        });
        setOk(`Sent to ${to.trim()}${r.attached ? ' with resume' : ''}.`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : '';
        if (!allowDuplicate && /already emailed/i.test(msg) && window.confirm(`${msg}\n\nSend anyway?`)) {
          const r = await extensionApi<{ attached: boolean }>('/outreach/send', {
            method: 'POST',
            body: JSON.stringify({ ...emailMeta, to: to.trim(), subject, body, attachResume, allowDuplicate: true }),
          });
          setOk(`Sent to ${to.trim()}${r.attached ? ' with resume' : ''}.`);
          return;
        }
        throw e;
      }
    });

  const testEmail = () =>
    run('test', async () => {
      const r = await extensionApi<{ sentTo: string }>('/outreach/test-send', {
        method: 'POST',
        body: JSON.stringify({ subject, body, attachResume }),
      });
      setOk(`Test sent to your own inbox (${r.sentTo}).`);
    });

  const connectGmail = () =>
    run('', async () => {
      const r = await extensionApi<{ url: string }>('/outreach/gmail/auth-url');
      await chrome.tabs.create({ url: r.url });
      setOk('Finish the Google consent in the new tab, then come back.');
    });

  const over = channel === 'LINKEDIN' && body.length > LINKEDIN_LIMIT;
  const emailReady = Boolean(subject.trim() && body.trim().length >= 10);

  return (
    <div className="card">
      <div className="row between">
        <h2 className="card-title">Message a recruiter</h2>
        <button className="btn ghost sm" type="button" onClick={onBack}>
          Back
        </button>
      </div>

      <div className="action-row">
        <button className={`btn ${channel === 'LINKEDIN' ? '' : 'secondary'}`} type="button" onClick={() => setChannel('LINKEDIN')}>
          LinkedIn DM
        </button>
        <button className={`btn ${channel === 'EMAIL' ? '' : 'secondary'}`} type="button" onClick={() => setChannel('EMAIL')}>
          Email
        </button>
      </div>

      {/* 1. Role */}
      <div className="field-group">
        <label>Role you want</label>
        {roles.length > 0 ? (
          <div className="badge-wrap">
            {roles.map((r) => (
              <button
                key={r}
                type="button"
                className={`badge ${!customRole.trim() && role === r ? 'green' : ''}`}
                style={{ cursor: 'pointer', border: 'none' }}
                onClick={() => {
                  setRole(r);
                  setCustomRole('');
                }}
              >
                {r}
              </button>
            ))}
          </div>
        ) : (
          <p className="muted">
            No saved roles yet. Add them on the web app (Profile → &quot;Roles I am interested in&quot;) or type one below.
          </p>
        )}
        <input
          className="input"
          value={customRole}
          onChange={(e) => setCustomRole(e.target.value)}
          placeholder="…or type a role, e.g. Software Developer Intern"
        />
      </div>

      {/* 2. Optional JD / post: only what the user provides */}
      <div className="field-group">
        <div className="row between">
          <label>Job description or recruiter post (optional)</label>
          <button className="btn ghost sm" type="button" onClick={useSelection} disabled={busy !== ''}>
            Use selected text
          </button>
        </div>
        <textarea
          className="textarea"
          rows={3}
          value={context}
          onChange={(e) => setContext(e.target.value)}
          placeholder="Paste it here. Nothing is read from the page unless you paste or select it."
        />
        {context.trim() && (
          <div className="row" style={{ gap: 12, fontSize: 12 }}>
            <label className="row" style={{ gap: 4 }}>
              <input type="radio" checked={kind === 'JD'} onChange={() => setKind('JD')} /> Job description
            </label>
            <label className="row" style={{ gap: 4 }}>
              <input type="radio" checked={kind === 'POST'} onChange={() => setKind('POST')} /> Recruiter post
            </label>
          </div>
        )}
      </div>

      {channel === 'LINKEDIN' ? (
        <>
          <label className="row" style={{ gap: 8, fontSize: 12.5, alignItems: 'flex-start' }}>
            <input type="checkbox" checked={consent} onChange={(e) => toggleConsent(e.target.checked)} style={{ marginTop: 2 }} />
            <span>
              Allow reading the <strong>last 5 messages</strong> of the chat I have open, so the reply fits the
              conversation. Read only when I click Write, used just for this draft, never stored.
            </span>
          </label>

          {/* 3. The button, directly under the inputs */}
          <button className="btn block" type="button" onClick={writeLinkedIn} disabled={busy !== '' || !profileId}>
            {busy === 'write' ? <span className="spinner" /> : null}
            Write LinkedIn DM
          </button>
          {!profileId && <p className="muted">Create a candidate profile in the web app first.</p>}

          {recruiter && (
            <p className="muted">
              To: <strong>{recruiter.name || 'recruiter (name not detected)'}</strong>
              {consent
                ? ` · read ${recruiter.msgs} recent message${recruiter.msgs === 1 ? '' : 's'}`
                : ' · chat messages not read'}
            </p>
          )}
          {recruiter && !recruiter.detected && (
            <input
              className="input"
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              placeholder="Recruiter name (optional): type it and press Write again"
            />
          )}

          {body && (
            <>
              <div className="field-group">
                <textarea className="textarea" rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
                <span className="muted" style={over ? { color: 'var(--danger)' } : undefined}>
                  {body.length}/{LINKEDIN_LIMIT}
                  {draft ? ` · ${draft.provider === 'mock' ? 'template' : draft.provider}${draft.grounding?.hasResumeData ? ' · from your resume' : ''}` : ''}
                </span>
              </div>
              <div className="action-row">
                <button className="btn secondary" type="button" onClick={() => run('', async () => { setTyped(false); const r = await composeOnTab(body); if (!r.ok) throw new Error(r.reason || 'Could not type'); setTyped(true); setOk('Typed into LinkedIn.'); })} disabled={busy !== ''}>
                  Type again
                </button>
                <button className="btn secondary" type="button" onClick={() => void navigator.clipboard.writeText(body).then(() => setOk('Copied.'))} disabled={busy !== ''}>
                  Copy
                </button>
              </div>
              {typed && (
                <button className="btn success block" type="button" onClick={sendLinkedIn} disabled={busy !== ''}>
                  {busy === 'send' ? <span className="spinner" /> : null}I reviewed it: send on LinkedIn
                </button>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <div className="field-group">
            <label>Recruiter email</label>
            <input className="input" type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder="recruiter@company.com" />
          </div>
          <div className="field-group">
            <label>Company (optional)</label>
            <input className="input" value={company} onChange={(e) => setCompany(e.target.value)} />
          </div>
          <button className="btn block" type="button" onClick={writeEmail} disabled={busy !== '' || !profileId}>
            {busy === 'write' ? <span className="spinner" /> : null}
            Write email in Gmail
          </button>

          {body && (
            <>
              <div className="field-group">
                <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Subject" />
                <textarea className="textarea" rows={8} value={body} onChange={(e) => setBody(e.target.value)} />
              </div>
              <label className="row" style={{ fontSize: 12.5 }}>
                <input type="checkbox" checked={attachResume} onChange={(e) => setAttachResume(e.target.checked)} />
                Attach my resume{draft?.resume ? ` (${draft.resume.fileName})` : ''}
              </label>
              <button className="btn block" type="button" onClick={retypeEmail} disabled={busy !== '' || !emailReady}>
                Type in Gmail again
              </button>
              {gmail?.connected ? (
                <div className="action-row">
                  <button className="btn secondary" type="button" onClick={testEmail} disabled={busy !== '' || !emailReady}>
                    Test to me
                  </button>
                  <button className="btn" type="button" onClick={() => void sendEmail()} disabled={busy !== '' || !emailReady || !to.trim()}>
                    Send
                  </button>
                </div>
              ) : (
                <button className="btn block" type="button" onClick={connectGmail} disabled={busy !== '' || gmail?.serverConfigured === false}>
                  Connect Gmail to send
                </button>
              )}
            </>
          )}
        </>
      )}

      {ok && (
        <div className="banner success" role="status">
          <span className="grow">{ok}</span>
        </div>
      )}
      <button className="btn ghost sm" type="button" onClick={() => chrome.tabs.create({ url: `${webUrl}/outreach` })}>
        Open full outreach dashboard
      </button>
    </div>
  );
}
