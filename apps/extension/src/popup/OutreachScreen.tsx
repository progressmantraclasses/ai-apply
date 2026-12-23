import React, { useEffect, useRef, useState } from 'react';
import { extensionApi } from '../lib/api';
import type { OutreachPageContext } from '../content/outreach-extract';
import { gmailCompose, linkedInCall, linkedInTabId, readActivePage, type GmailComposeOutcome } from './linkedin-bridge';
import { createDraftStore, intentFromChat, type DraftRequest, type DraftStore } from './outreach-drafts';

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
  grounding?: { hasResumeData?: boolean; usedConversation?: boolean; usedTailoredResume?: boolean };
  /** Written from the user's own facts without an AI model. */
  instant?: boolean;
}
export interface ComposeOutcome {
  ok: boolean;
  stage: 'message' | 'connect-note' | 'none';
  typed: boolean;
  truncatedTo?: number;
  changed?: boolean;
  reason?: string;
}
export interface ChatInfo {
  source: 'chat' | 'profile' | 'none';
  recruiterName?: string;
  linkedinUrl?: string;
  messages: Array<{ from: 'me' | 'them'; text: string }>;
  compose?: { stage: 'message' | 'connect-note'; noteMax?: number };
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
const LAST_DRAFTS_KEY = 'outreachLastDrafts';
const LINKEDIN_LIMIT = 900;
/** Connection notes on free LinkedIn accounts. */
const NOTE_LIMIT = 200;
/** Right after the text changes by itself, Send ignores clicks: the user has not seen the new version yet. */
const SWAP_GUARD_MS = 800;

const TOP_TARGET_ROLES = [
  'Software Engineer',
  'Software Development Engineer (SDE)',
  'Software Developer Intern',
  'Full Stack Developer',
  'Full Stack Intern',
  'Frontend Developer',
  'Backend Developer',
  'AI / ML Engineer',
  'AI / ML Intern',
  'Data Scientist',
  'Data Analyst',
  'DevOps Engineer',
  'Cloud Engineer',
  'Mobile App Developer',
  'Android Developer',
  'iOS Developer',
  'QA / Test Engineer',
  'Cybersecurity Analyst',
  'Product Manager',
  'Product Management Intern',
  'UI / UX Designer',
  'Systems Engineer',
  'Graduate Engineer Trainee',
  'Tech Support Engineer',
];

interface SavedOutreachDraft extends Draft {
  to?: string;
  company?: string;
  roleTitle?: string;
  recruiterName?: string;
  updatedAt: string;
}

function OutreachIcon({
  name,
  size = 14,
}: {
  name:
    | 'arrow-left'
    | 'sparkles'
    | 'keyboard'
    | 'copy'
    | 'check'
    | 'send'
    | 'mail'
    | 'message'
    | 'scan'
    | 'refresh';
  size?: number;
}) {
  const paths: Record<typeof name, string> = {
    'arrow-left': 'M19 12H5M12 19l-7-7 7-7',
    sparkles:
      'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z',
    keyboard:
      'M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7zm4 3h.01M10 10h.01M13 10h.01M16 10h.01M7 14h10',
    copy: 'M9 9h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2zm-4 6H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
    check: 'M20 6L9 17l-5-5',
    send: 'M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z',
    mail: 'M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zm0 2l8 5 8-5',
    message: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
    scan: 'M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10',
    refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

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
  const [role, setRole] = useState(roles[0] ?? TOP_TARGET_ROLES[0]);
  const [customRole, setCustomRole] = useState('');
  const [roleOpen, setRoleOpen] = useState(false);
  const roleWrapRef = useRef<HTMLDivElement | null>(null);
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
  const [savedDrafts, setSavedDrafts] = useState<Partial<Record<Channel, SavedOutreachDraft>>>({});
  const [prevVersion, setPrevVersion] = useState<{ subject: string; body: string } | null>(null);
  const [showPrev, setShowPrev] = useState(false);
  const [hasOutput, setHasOutput] = useState(false);
  const [typed, setTyped] = useState(false);
  const [copied, setCopied] = useState(false);
  const [gmail, setGmail] = useState<GmailStatus | null>(null);
  const [busy, setBusy] = useState<'' | 'write' | 'type' | 'send' | 'test'>('');
  const [ok, setOk] = useState<string | null>(null);
  /** The AI draft: being written, finished but not shown because the user edited the text, or not available. */
  const [aiState, setAiState] = useState<'' | 'pending' | 'failed'>('');
  const [aiOffer, setAiOffer] = useState<Draft | null>(null);
  const [limit, setLimit] = useState(LINKEDIN_LIMIT);
  /** Who and what is on the active LinkedIn tab, read before the click so the instant draft can be prepared. */
  const [guess, setGuess] = useState<{ name?: string; compose?: ChatInfo['compose'] }>({});
  const [autoRole, setAutoRole] = useState('');
  const [roleTouched, setRoleTouched] = useState(false);

  const [drafts] = useState<DraftStore<Draft>>(() =>
    createDraftStore<Draft>((req) => extensionApi<Draft>('/outreach/generate', { method: 'POST', body: JSON.stringify(req) })),
  );
  /** Text on screen now, and the text we last put there. Different = the user edited it. */
  const current = useRef({ subject: '', body: '' });
  const placed = useRef({ subject: '', body: '' });
  /** What we last typed into the LinkedIn box. */
  const typedText = useRef<string | null>(null);
  const runId = useRef(0);
  const busyRef = useRef(false);
  const swappedAt = useRef(0);
  const auto = useRef<{ url?: string; company?: string; context?: string }>({});
  current.current = { subject, body };
  busyRef.current = busy !== '';

  const activeRole = (customRole.trim() || (roleTouched ? '' : autoRole) || role).trim();

  const allRoleOptions = Array.from(
    new Set([...roles, ...TOP_TARGET_ROLES].map((r) => r.trim()).filter(Boolean)),
  );
  const roleQuery = customRole.trim().toLowerCase();
  const filteredRoles = roleQuery
    ? allRoleOptions.filter((r) => r.toLowerCase().includes(roleQuery))
    : allRoleOptions;

  /** An AI draft that is still on its way must not touch the screen any more. */
  const forgetRun = () => {
    runId.current += 1;
    typedText.current = null;
    setAiState('');
    setAiOffer(null);
  };
  useEffect(
    () => () => {
      runId.current += 1;
    },
    [],
  );

  const persistChannelDraft = (ch: Channel, entry: SavedOutreachDraft) => {
    setSavedDrafts((prev) => {
      const next = { ...prev, [ch]: entry };
      void chrome.storage.local.set({ [LAST_DRAFTS_KEY]: next }).catch(() => undefined);
      return next;
    });
  };

  const openSavedDraft = (ch: Channel) => {
    const saved = savedDrafts[ch];
    if (!saved?.body) return;
    setDraft(saved);
    setBody(saved.body);
    setSubject(saved.subject ?? '');
    if (saved.to) setTo(saved.to);
    if (saved.company) setCompany(saved.company);
    if (saved.recruiterName) {
      setRecruiter({ name: saved.recruiterName, msgs: 0, detected: true });
    }
    setPrevVersion(null);
    setShowPrev(false);
    setTyped(false);
    setHasOutput(true);
    setOk(null);
    onError(null);
    forgetRun();
    placed.current = { subject: saved.subject ?? '', body: saved.body };
  };

  const switchChannel = (next: Channel) => {
    if (next === channel) return;
    forgetRun();
    setChannel(next);
    setHasOutput(false);
    setDraft(null);
    setBody('');
    setSubject('');
    setPrevVersion(null);
    setShowPrev(false);
    setTyped(false);
    setOk(null);
    onError(null);
  };

  useEffect(() => {
    chrome.storage.local
      .get([CONSENT_KEY, LAST_DRAFTS_KEY])
      .then((v) => {
        setConsent(v[CONSENT_KEY] === true);
        if (v[LAST_DRAFTS_KEY] && typeof v[LAST_DRAFTS_KEY] === 'object') {
          setSavedDrafts(v[LAST_DRAFTS_KEY] as Partial<Record<Channel, SavedOutreachDraft>>);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!roleOpen) return;
    const onOutside = (e: MouseEvent | TouchEvent) => {
      if (roleWrapRef.current && !roleWrapRef.current.contains(e.target as Node)) {
        setRoleOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRoleOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [roleOpen]);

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
      if (!t) throw new Error('Select the post / job text on the page first, then click Grab selected.');
      setContext(t);
    });

  /**
   * Fills company, role and job text from the page, only into fields the user left empty or that still hold the values
   * of the previous page. Returns the values to use now (state updates arrive a render later).
   */
  const applyPage = (page: OutreachPageContext | null, chat: ChatInfo | null, explicit = false) => {
    const now = { company: company.trim(), context: context.trim(), kind, role: activeRole };
    if (!page) return now;
    const permalink = page.source === 'linkedin-post' && /\/(feed\/update|posts)\//.test(page.sourceUrl);
    // Feeds and ordinary websites are only read when the user asks for it.
    if (!explicit && !permalink && page.source !== 'linkedin-job' && page.source !== 'linkedin-profile') return now;
    // A chat with one person can be open on top of another person's profile.
    const otherPerson = page.source === 'linkedin-profile' && chat?.source === 'chat' && chat.recruiterName !== page.recruiterName;
    const next = {
      company: otherPerson ? '' : (page.company ?? ''),
      context: page.kind === 'NONE' ? '' : page.text.trim(),
    };
    // Already read: anything the user cleared since then stays cleared.
    if (!explicit && auto.current.url === page.sourceUrl && (auto.current.company || auto.current.context)) return now;
    // From a job to the recruiter's profile: the message is still about that job.
    if (!explicit && page.source === 'linkedin-profile' && now.context && now.context === auto.current.context) return now;
    if (!now.company || now.company === auto.current.company || explicit) {
      now.company = next.company || (explicit ? now.company : '');
      setCompany(now.company);
    }
    if (!now.context || now.context === auto.current.context || explicit) {
      now.context = next.context || (explicit ? now.context : '');
      setContext(now.context);
      if (next.context) {
        now.kind = page.kind === 'POST' ? 'POST' : 'JD';
        setKind(now.kind);
      }
    }
    if (!customRole.trim() && !roleTouched) {
      const inPost = allRoleOptions.filter((o) => next.context.toLowerCase().includes(o.toLowerCase())).sort((a, b) => b.length - a.length)[0];
      const found = page.source === 'linkedin-job' ? (page.roleTitle ?? '').slice(0, 160) : (inPost ?? '');
      setAutoRole(found);
      now.role = found || role;
    }
    auto.current = { url: page.sourceUrl, company: next.company || undefined, context: next.context || undefined };
    return now;
  };

  const applyPageNow = useRef(applyPage);
  applyPageNow.current = applyPage;

  const usePage = () =>
    run('', async () => {
      const page = await readActivePage();
      if (!page || (!page.text && !page.company)) throw new Error('Nothing to read on this page. Select the text and use Grab selected.');
      applyPage(page, null, true);
      if (page.email && !to.trim()) setTo(page.email);
      if (channel === 'EMAIL' && page.recruiterName && !manualName.trim()) setManualName(page.recruiterName);
    });

  // Look at the tab before the click: name (never the messages), company, role. Errors just mean "no hints".
  useEffect(() => {
    if (hasOutput || !profileId) return;
    let live = true;
    const look = async () => {
      const [chat, page] = await Promise.all([channel === 'LINKEDIN' ? readChat(false).catch(() => null) : null, readActivePage().catch(() => null)]);
      if (!live) return;
      setGuess({ name: chat?.recruiterName, compose: chat?.compose });
      applyPageNow.current(page, chat);
    };
    void look();
    window.addEventListener('focus', look);
    return () => {
      live = false;
      window.removeEventListener('focus', look);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, hasOutput, profileId]);


  const draftRequest = (over: Partial<DraftRequest> & { compose?: ChatInfo['compose'] } = {}): DraftRequest => {
    const { compose, ...rest } = over;
    const text = context.trim();
    const note = channel === 'LINKEDIN' && compose?.stage === 'connect-note';
    return {
      channel,
      intent: 'COLD',
      profileId: profileId || undefined,
      roleTitle: activeRole.slice(0, 160) || undefined,
      company: company.trim() || undefined,
      contextKind: text ? kind : 'NONE',
      context: text.slice(0, 12000) || undefined,
      ...(channel === 'LINKEDIN' ? { variant: note ? ('note' as const) : ('dm' as const) } : {}),
      ...(note ? { maxChars: Math.min(compose?.noteMax ?? NOTE_LIMIT, 300) } : {}),
      ...rest,
    };
  };
  /** The instant draft does not use the chat text, so it is not sent for it. */
  const instantOf = (req: DraftRequest): DraftRequest => ({ ...req, conversation: undefined, instant: true });

  // Prepare the instant draft while the user is still looking at the form. It costs no AI call.
  const prepared = JSON.stringify(
    instantOf(draftRequest({ recruiterName: manualName.trim() || (channel === 'LINKEDIN' ? guess.name : undefined) || undefined, compose: guess.compose })),
  );
  useEffect(() => {
    if (hasOutput || !profileId) return;
    const t = setTimeout(() => void drafts.get(JSON.parse(prepared) as DraftRequest).catch(() => undefined), 200);
    return () => clearTimeout(t);
  }, [prepared, hasOutput, profileId, drafts]);

  const show = (d: Draft) => {
    placed.current = { subject: d.subject, body: d.body };
    current.current = { ...placed.current };
    setDraft(d);
    setSubject(d.subject);
    setBody(d.body);
    setShowPrev(false);
    setHasOutput(true);
  };

  const saveDraft = (d: Draft, name?: string) =>
    persistChannelDraft(channel, {
      ...d,
      recruiterName: name,
      to: channel === 'EMAIL' ? to.trim() || undefined : undefined,
      company: company.trim() || undefined,
      roleTitle: activeRole || undefined,
      updatedAt: new Date().toISOString(),
    });

  /** Puts the AI draft on screen, and into LinkedIn / Gmail when that is where the text was going. */
  const applyAi = async (d: Draft, name: string | undefined, typeIt: boolean) => {
    const before = { ...current.current };
    if (before.body.trim() && before.body.trim() !== d.body.trim()) setPrevVersion((p) => p ?? before);
    setAiOffer(null);
    show(d);
    saveDraft(d, name);
    swappedAt.current = Date.now();
    if (channel === 'EMAIL') {
      if (typeIt) await typeInGmail(d.subject, d.body);
      return;
    }
    if (typedText.current === null) {
      setTyped(false);
      return;
    }
    const r = await linkedInCall<ComposeOutcome>(await linkedInTabId(), 'compose', [d.body, typedText.current]);
    if (r.ok) {
      typedText.current = d.body;
      setTyped(true);
      setOk('AI version typed into LinkedIn. Review before sending.');
    } else {
      setTyped(false);
      setOk(r.changed ? 'AI version ready below. You changed the text on LinkedIn, so it was left alone. Press Type to replace it.' : `AI version ready below. ${r.reason || 'Could not type it.'}`);
    }
    swappedAt.current = Date.now();
  };

  /** Waits for the AI draft without blocking the screen. Swaps it in only if the text was not edited meanwhile. */
  const followAi = async (id: number, pending: Promise<Draft>, name: string | undefined) => {
    setAiState('pending');
    let d: Draft;
    try {
      d = await pending;
    } catch (e) {
      if (runId.current !== id) return;
      setAiState('failed');
      setOk(`${e instanceof Error ? e.message : 'The AI did not answer'}. The text below is ready to use.`);
      return;
    }
    if (runId.current !== id) return;
    const edited = current.current.body !== placed.current.body || current.current.subject !== placed.current.subject;
    if (d.instant && current.current.body.trim()) {
      // The server could not get a draft that passed the fact check; what is on screen is just as good.
      setAiState('failed');
      if (channel === 'EMAIL' && !edited && !busyRef.current) await run('type', () => typeInGmail(current.current.subject, current.current.body));
      return;
    }
    setAiState('');
    if (edited || busyRef.current) {
      setAiOffer(d);
      return;
    }
    await run('type', () => applyAi(d, name, true));
  };

  const useAiVersion = () => aiOffer && run('type', () => applyAi(aiOffer, recruiter?.name, false));

  const startRun = () => {
    const id = ++runId.current;
    setAiOffer(null);
    setAiState('');
    // "Regenerate" keeps the text on screen until the new one is there; edits made before the click do not count.
    placed.current = { ...current.current };
    setPrevVersion(current.current.body.trim() ? { ...current.current } : null);
    return id;
  };

  const writeLinkedIn = () =>
    run('write', async () => {
      const again = hasOutput;
      const id = startRun();
      if (!again) {
        const ready = drafts.peek(JSON.parse(prepared) as DraftRequest);
        if (ready) show(ready);
      }
      let tabProblem = '';
      const [chat, page] = await Promise.all([
        readChat(consent).catch((e): ChatInfo => {
          tabProblem = e instanceof Error ? e.message : 'Could not read the LinkedIn tab';
          return { source: 'none', messages: [] };
        }),
        again ? null : readActivePage().catch(() => null),
      ]);
      const from = applyPage(page, chat);
      const name = manualName.trim() || chat.recruiterName;
      setRecruiter({ name, url: chat.linkedinUrl, msgs: chat.messages.length, detected: Boolean(chat.recruiterName) });

      const base = {
        recruiterName: name || undefined,
        intent: intentFromChat(chat.messages),
        roleTitle: from.role.slice(0, 160) || undefined,
        company: from.company || undefined,
        context: from.context.slice(0, 12000) || undefined,
        contextKind: from.context ? from.kind : ('NONE' as const),
        conversation: chat.messages.length ? chat.messages.slice(-5) : undefined,
      };
      let req = draftRequest({ ...base, compose: chat.compose });
      let ai = drafts.get(req, { fresh: again });
      ai.catch(() => undefined);
      setLimit(req.maxChars ?? LINKEDIN_LIMIT);
      if (again) {
        void followAi(id, ai, name);
        return;
      }

      let first = await drafts.get(instantOf(req));
      // The prepared draft may already be on screen, and already edited.
      if (current.current.body === placed.current.body) show(first);
      else first = { ...first, body: current.current.body };
      saveDraft(first, name);
      if (tabProblem) {
        setOk(`Draft ready below. ${tabProblem}`);
        void followAi(id, ai, name);
        return;
      }
      try {
        let r = await composeOnTab(first.body);
        if (!r.ok && r.stage === 'connect-note' && r.truncatedTo) {
          // Only a connection note is possible here, and that was not visible before the click.
          req = draftRequest({ ...base, compose: { stage: 'connect-note', noteMax: r.truncatedTo } });
          setLimit(req.maxChars ?? NOTE_LIMIT);
          ai = drafts.get(req);
          ai.catch(() => undefined);
          first = await drafts.get(instantOf(req));
          show(first);
          saveDraft(first, name);
          r = await composeOnTab(first.body);
        }
        if (r.ok) {
          typedText.current = first.body;
          setTyped(true);
          setOk(
            (r.stage === 'connect-note' ? 'Typed into the connection note.' : 'Typed into the LinkedIn message box.') +
              (chat.recruiterName ? '' : ' Recruiter name not detected, so a generic greeting was used.') +
              ' Review before sending.',
          );
        } else {
          setOk(`Draft ready below. Could not auto-type: ${r.reason || 'unknown reason'}. Use Copy or Type.`);
        }
      } catch (e) {
        setOk(`Draft ready below. ${e instanceof Error ? e.message : 'Could not reach the LinkedIn tab.'}`);
      }
      void followAi(id, ai, name);
    });

  const typeLinkedInDraft = () =>
    run('type', async () => {
      if (!body.trim()) throw new Error('Write or type a message first.');
      setTyped(false);
      const r = await composeOnTab(body);
      if (!r.ok) throw new Error(r.reason || 'Could not find an active LinkedIn message box on this tab.');
      typedText.current = body;
      setTyped(true);
      setOk('Typed into the active LinkedIn box. Review before sending.');
    });

  const typeInGmail = async (subj: string, text: string) => {
    let r: GmailComposeOutcome;
    try {
      r = await gmailCompose({ to: to.trim() || undefined, subject: subj, body: text });
    } catch (e) {
      setOk(`Email draft ready below. ${e instanceof Error ? e.message : 'Could not reach Gmail.'}`);
      return;
    }
    if (!r.ok) {
      setOk(`Email draft ready below. ${r.reason || 'Could not auto-type into Gmail.'} Use Copy or Type.`);
      return;
    }
    if (r.reason) {
      // Typed, but something needs attention first: a warning, not a line inside the success message.
      onError(`Typed into Gmail, but check this first: ${r.reason} Then open the Gmail tab to review and send.`);
      return;
    }
    setOk(
      `Typed into a Gmail compose window${to.trim() ? '' : ' (add the recipient there)'}.` +
        (attachResume ? ' Attach your resume in Gmail, review, and click Send.' : ' Review and click Send in Gmail.'),
    );
  };

  const writeEmail = () =>
    run('write', async () => {
      const again = hasOutput;
      const id = startRun();
      const req = draftRequest({ recruiterName: manualName.trim() || undefined });
      const ai = drafts.get(req, { fresh: again });
      ai.catch(() => undefined);
      if (!again) {
        const first = drafts.peek(instantOf(req)) ?? (await drafts.get(instantOf(req)));
        show(first);
        saveDraft(first);
      }
      // Gmail comes to the front when it is typed into, so that waits for the final text.
      void followAi(id, ai, undefined);
    });

  const retypeEmail = () =>
    run('type', async () => {
      if (!body.trim()) throw new Error('Write or type an email body first.');
      const fallbackSubj = subject.trim() || (activeRole ? `Application for ${activeRole}` : '');
      await typeInGmail(fallbackSubj, body);
    });

  const copyText = () => {
    const textToCopy = channel === 'EMAIL' && subject.trim() ? `Subject: ${subject.trim()}\n\n${body}` : body;
    if (!textToCopy.trim()) return;
    void navigator.clipboard
      ?.writeText(textToCopy)
      .then(() => {
        setCopied(true);
        setOk('Copied to clipboard.');
        setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => onError('Clipboard unavailable — copy text manually.'));
  };

  const sendLinkedIn = () =>
    run('send', async () => {
      if (Date.now() - swappedAt.current < SWAP_GUARD_MS) throw new Error('The text just changed to the AI version. Check it, then press Send again.');
      forgetRun();
      const r = await sendOnTab();
      if (!r.ok) throw new Error(r.reason || 'LinkedIn did not accept the send click.');
      await extensionApi('/outreach/log', {
        method: 'POST',
        body: JSON.stringify({
          channel: 'LINKEDIN',
          body,
          recipientName: recruiter?.name || manualName.trim() || undefined,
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
    recipientName: manualName.trim() || undefined,
    company: company.trim() || undefined,
    roleTitle: activeRole || undefined,
    contextKind: context.trim() ? kind : 'NONE',
  };
  const sendEmail = (allowDuplicate = false): Promise<void> =>
    run('send', async () => {
      if (Date.now() - swappedAt.current < SWAP_GUARD_MS) throw new Error('The text just changed to the AI version. Check it, then press Send again.');
      forgetRun();
      try {
        const r = await extensionApi<{ attached: boolean }>('/outreach/send', {
          method: 'POST',
          body: JSON.stringify({ ...emailMeta, to: to.trim(), subject, body, attachResume, resumeId: draft?.resume?.id, allowDuplicate }),
        });
        setOk(`Sent to ${to.trim()}${r.attached ? ' with resume' : ''}.`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : '';
        if (!allowDuplicate && /already emailed/i.test(msg) && window.confirm(`${msg}\n\nSend anyway?`)) {
          const r = await extensionApi<{ attached: boolean }>('/outreach/send', {
            method: 'POST',
            body: JSON.stringify({ ...emailMeta, to: to.trim(), subject, body, attachResume, resumeId: draft?.resume?.id, allowDuplicate: true }),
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
        body: JSON.stringify({ subject, body, attachResume, resumeId: draft?.resume?.id }),
      });
      setOk(`Test email sent to your inbox (${r.sentTo}).`);
    });

  const connectGmail = () =>
    run('', async () => {
      const r = await extensionApi<{ url: string }>('/outreach/gmail/auth-url');
      let parsed: URL | null = null;
      try {
        parsed = new URL(r.url);
      } catch {
        parsed = null;
      }
      if (!parsed || parsed.protocol !== 'https:' || parsed.origin !== 'https://accounts.google.com') {
        throw new Error('Unexpected OAuth URL returned by server.');
      }
      await chrome.tabs.create({ url: parsed.toString() });
      setOk('Finish Google consent in the new tab, then return here.');
    });

  const over = channel === 'LINKEDIN' && body.length > limit;
  const hasBody = Boolean(body.trim());
  const emailReady = Boolean(subject.trim() && body.trim().length >= 10);

  return (
    <div className="outreach-shell">
      {/* Compact Single-Row Top Bar: Back + LinkedIn DM / Email toggle */}
      <div className="outreach-topbar">
        <div className="outreach-nav-row">
          <button
            className="outreach-mini-btn"
            type="button"
            onClick={onBack}
            title="Back to assistant"
          >
            <OutreachIcon name="arrow-left" size={13} />
            Back
          </button>

          <div className="outreach-segments" role="tablist" aria-label="Outreach channel">
            <button
              type="button"
              role="tab"
              aria-selected={channel === 'LINKEDIN'}
              className={`outreach-seg ${channel === 'LINKEDIN' ? 'active' : ''}`}
              onClick={() => switchChannel('LINKEDIN')}
            >
              <OutreachIcon name="message" size={13} />
              LinkedIn DM
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={channel === 'EMAIL'}
              className={`outreach-seg ${channel === 'EMAIL' ? 'active' : ''}`}
              onClick={() => switchChannel('EMAIL')}
            >
              <OutreachIcon name="mail" size={13} />
              Email
            </button>
          </div>
        </div>
      </div>

      {/* Natural Scrolling Workspace: Setup Inputs OR Generated Output */}
      <div className="outreach-scroll">
        {!hasOutput ? (
          <>
            <div style={{ flex: 'none', display: 'flex', flexDirection: 'column', gap: 9 }}>
              {channel === 'EMAIL' && (
                <div className="field-group">
                  <label style={{ color: 'var(--text)' }}>Recruiter email</label>
                  <input
                    className="input"
                    style={{ height: 38, padding: '7px 11px', background: 'var(--surface)' }}
                    type="email"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    placeholder="recruiter@company.com"
                  />
                </div>
              )}
              {channel === 'EMAIL' && (
                <div className="field-group">
                  <label style={{ color: 'var(--text)' }}>Recruiter name (optional)</label>
                  <input
                    className="input"
                    style={{ height: 38, padding: '7px 11px', background: 'var(--surface)' }}
                    value={manualName}
                    maxLength={120}
                    onChange={(e) => setManualName(e.target.value)}
                    placeholder="e.g. Priya Nair"
                  />
                </div>
              )}
              <div className="field-group">
                <label style={{ color: 'var(--text)' }}>Company (optional)</label>
                <input
                  className="input"
                  style={{ height: 38, padding: '7px 11px', background: 'var(--surface)' }}
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="e.g. Razorpay"
                />
              </div>
            </div>

            {/* Target Role (single active pill opposite label + searchable top 20+ role selector) */}
            <div className="outreach-section">
              <div className="outreach-label-row">
                <span className="outreach-label">Target role</span>
                <div className="row" style={{ gap: 6 }}>
                  {activeRole && (
                    <span className="outreach-active-role" title={activeRole}>
                      <span className="outreach-role-dot" aria-hidden="true" />
                      <span>{activeRole}</span>
                    </span>
                  )}
                  {customRole.trim() && (
                    <button
                      className="outreach-mini-btn"
                      type="button"
                      onClick={() => setCustomRole('')}
                      disabled={busy !== ''}
                      title="Clear custom text"
                      style={{ padding: '2px 7px', fontSize: 11 }}
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <div className="outreach-role-combo" ref={roleWrapRef}>
                <input
                  className="input"
                  style={{ height: 36, padding: '6px 10px' }}
                  value={customRole}
                  onFocus={() => setRoleOpen(true)}
                  onChange={(e) => {
                    setCustomRole(e.target.value);
                    setRoleOpen(true);
                  }}
                  placeholder="Type to search top 20+ roles or enter your own..."
                  aria-expanded={roleOpen}
                  aria-autocomplete="list"
                />
                {roleOpen && (
                  <div className="outreach-role-dropdown" role="listbox" aria-label="Target role suggestions">
                    {filteredRoles.length > 0 ? (
                      filteredRoles.map((r) => {
                        const isSel = activeRole.toLowerCase() === r.toLowerCase();
                        return (
                          <button
                            key={r}
                            type="button"
                            role="option"
                            aria-selected={isSel}
                            className={`outreach-role-option ${isSel ? 'selected' : ''}`}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setRole(r);
                              setRoleTouched(true);
                              setCustomRole('');
                              setRoleOpen(false);
                            }}
                          >
                            <span>{r}</span>
                            {isSel && <span className="outreach-role-dot" aria-hidden="true" />}
                          </button>
                        );
                      })
                    ) : (
                      <button
                        type="button"
                        className="outreach-role-option selected"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setRole(customRole.trim());
                          setRoleTouched(true);
                          setCustomRole('');
                          setRoleOpen(false);
                        }}
                      >
                        <span>Use &quot;{customRole.trim()}&quot;</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {savedDrafts[channel]?.body && (
              <div className="outreach-history-bar">
                <span>
                  Last generated{' '}
                  {savedDrafts[channel]?.roleTitle ? `· ${savedDrafts[channel]?.roleTitle}` : ''}
                </span>
                <button
                  className="outreach-mini-btn"
                  type="button"
                  onClick={() => openSavedDraft(channel)}
                  disabled={busy !== ''}
                  style={{ padding: '3px 9px', fontSize: 11 }}
                >
                  View last draft
                </button>
              </div>
            )}

            {/* 2. Optional Job Description / Post Context (expands to fill remaining space) */}
            <div className="outreach-section grow">
              <div className="outreach-label-row">
                <span className="outreach-label">Job post or description (optional)</span>
                <div className="row" style={{ gap: 6 }}>
                  {context.trim() && (
                    <button
                      className="outreach-mini-btn"
                      type="button"
                      onClick={() => setContext('')}
                      disabled={busy !== ''}
                    >
                      Clear
                    </button>
                  )}
                  <button
                    className="outreach-mini-btn"
                    type="button"
                    onClick={usePage}
                    disabled={busy !== ''}
                    title="Read the job or post on the active browser tab"
                  >
                    Use page
                  </button>
                  <button
                    className="outreach-mini-btn"
                    type="button"
                    onClick={useSelection}
                    disabled={busy !== ''}
                    title="Use text highlighted on the active browser tab"
                  >
                    <OutreachIcon name="scan" size={12} />
                    Grab selected
                  </button>
                </div>
              </div>
              <textarea
                className="textarea outreach-textarea-fill"
                rows={4}
                value={context}
                onChange={(e) => setContext(e.target.value)}
                placeholder="Paste recruiter post or JD here, or select text on the page and click Grab selected."
              />
              {context.trim() && (
                <div className="row" style={{ gap: 14, fontSize: 12.5, color: 'var(--text-2)' }}>
                  <label className="row" style={{ gap: 5, cursor: 'pointer' }}>
                    <input type="radio" checked={kind === 'JD'} onChange={() => setKind('JD')} /> Job description
                  </label>
                  <label className="row" style={{ gap: 5, cursor: 'pointer' }}>
                    <input type="radio" checked={kind === 'POST'} onChange={() => setKind('POST')} /> Recruiter post
                  </label>
                </div>
              )}
            </div>

            {/* Channel Consent (LinkedIn only) */}
            {channel === 'LINKEDIN' && (
              <div className="outreach-section">
                <label
                  className={`outreach-consent ${consent ? 'checked' : ''}`}
                  title="Allow reading the last 5 visible messages of the chat you have open when clicking Write (never stored)."
                >
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => toggleConsent(e.target.checked)}
                  />
                  <span>Read last 5 chat messages on Write (never stored)</span>
                </label>
              </div>
            )}
          </>
        ) : (
          <>
            {/* Output View Only: Hide Setup Form, Show Generated Draft + Regenerate */}
            <div className="outreach-label-row" style={{ padding: '0 2px' }}>
              <button
                className="outreach-mini-btn"
                type="button"
                disabled={busy !== ''}
                onClick={() => {
                  forgetRun();
                  setHasOutput(false);
                  setOk(null);
                  onError(null);
                }}
              >
                <OutreachIcon name="arrow-left" size={12} />
                Edit inputs
              </button>
              {activeRole && <span className="badge">{activeRole}</span>}
            </div>

            {channel === 'LINKEDIN' && recruiter && (
              <div className="outreach-meta-chip">
                <span>
                  To: <strong>{recruiter.name || 'Recruiter (name not detected)'}</strong>
                </span>
                <span>
                  {consent
                    ? `${recruiter.msgs} msg${recruiter.msgs === 1 ? '' : 's'} read`
                    : 'Chat skipped'}
                </span>
              </div>
            )}

            {channel === 'LINKEDIN' && recruiter && !recruiter.detected && (
              <input
                className="input"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder="Recruiter name (optional) — enter and click Regenerate"
              />
            )}

            {ok && (
              <div className="banner success" role="status">
                <span className="grow">{ok}</span>
              </div>
            )}

            <div className="outreach-section grow">
              <div className="outreach-label-row">
                <span className="outreach-label">
                  {channel === 'LINKEDIN' ? 'Message text' : 'Email draft'}
                </span>
                <div className="row" style={{ gap: 6 }}>
                  {prevVersion?.body && (
                    <button
                      className="outreach-mini-btn"
                      type="button"
                      onClick={() => setShowPrev((v) => !v)}
                      style={{ padding: '2px 8px', fontSize: 11 }}
                    >
                      {showPrev ? 'Hide previous' : 'Last generated'}
                    </button>
                  )}
                  {channel === 'LINKEDIN' && (
                    <span
                      style={{
                        fontSize: 11.5,
                        fontWeight: 600,
                        color: over ? 'var(--danger)' : 'var(--text-3)',
                      }}
                    >
                      {body.length}/{limit}
                    </span>
                  )}
                </div>
              </div>

              {showPrev && prevVersion?.body && (
                <div className="outreach-prev-box">
                  <div className="row between" style={{ marginBottom: 4 }}>
                    <strong style={{ fontSize: 11, color: 'var(--text-3)' }}>Previous version</strong>
                    <button
                      className="outreach-mini-btn"
                      type="button"
                      style={{ padding: '2px 7px', fontSize: 10.5 }}
                      onClick={() => {
                        setBody(prevVersion.body);
                        if (channel === 'EMAIL' && prevVersion.subject) setSubject(prevVersion.subject);
                        setShowPrev(false);
                        setTyped(false);
                      }}
                    >
                      Restore this
                    </button>
                  </div>
                  {channel === 'EMAIL' && prevVersion.subject ? `Subject: ${prevVersion.subject}\n\n` : ''}
                  {prevVersion.body}
                </div>
              )}

              {channel === 'EMAIL' && (
                <>
                  <input
                    className="input"
                    type="email"
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    aria-label="Recruiter email"
                    placeholder="To: recruiter@company.com"
                  />
                  <input
                    className="input"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    aria-label="Email subject"
                    placeholder="Subject line..."
                  />
                </>
              )}

              <textarea
                className="textarea outreach-textarea-fill"
                rows={7}
                value={body}
                onChange={(e) => {
                  setBody(e.target.value);
                  setTyped(false);
                }}
              />

              {aiOffer && (
                <div className="outreach-history-bar" role="status">
                  <span>The AI version is ready. Your edits were kept.</span>
                  <button className="outreach-mini-btn" type="button" onClick={useAiVersion} disabled={busy !== ''}>
                    <OutreachIcon name="sparkles" size={12} />
                    Use AI version
                  </button>
                </div>
              )}

              <div className="outreach-compact-bar">
                <span style={{ fontSize: 11.5, color: 'var(--text-3)' }} aria-live="polite">
                  {`${
                    !draft
                      ? 'Your text'
                      : body !== placed.current.body
                        ? 'Edited by you'
                        : draft.instant || draft.provider === 'mock'
                          ? 'Instant draft (no AI)'
                          : `AI draft · ${draft.provider}`
                  }${draft?.grounding?.usedTailoredResume ? ' · tailored resume' : draft?.grounding?.hasResumeData ? ' · from resume' : ''}`}
                  {aiState === 'pending' ? ' · AI version on its way...' : aiState === 'failed' ? ' · AI version not available' : ''}
                </span>
                <div className="outreach-compact-btns">
                  <button
                    className="outreach-mini-btn"
                    type="button"
                    onClick={channel === 'LINKEDIN' ? writeLinkedIn : writeEmail}
                    disabled={busy !== '' || aiState === 'pending'}
                    title="Regenerate message"
                  >
                    {busy === 'write' ? <span className="spinner" /> : <OutreachIcon name="refresh" size={12} />}
                    Regenerate
                  </button>
                  <button
                    className="outreach-mini-btn"
                    type="button"
                    onClick={channel === 'LINKEDIN' ? typeLinkedInDraft : retypeEmail}
                    disabled={busy !== '' || !hasBody}
                    title={channel === 'LINKEDIN' ? 'Type into LinkedIn box' : 'Type into Gmail compose'}
                  >
                    {busy === 'type' ? <span className="spinner" /> : <OutreachIcon name="keyboard" size={12} />}
                    Type
                  </button>
                  <button
                    className="outreach-mini-btn"
                    type="button"
                    onClick={copyText}
                    disabled={busy !== '' || !hasBody}
                    title="Copy message"
                  >
                    <OutreachIcon name={copied ? 'check' : 'copy'} size={12} />
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>

              {channel === 'EMAIL' && (
                <label className="row" style={{ fontSize: 12.5, color: 'var(--text-2)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={attachResume}
                    onChange={(e) => setAttachResume(e.target.checked)}
                  />
                  Attach my resume{draft?.resume ? ` (${draft.resume.fileName})` : ''}
                </label>
              )}

              {channel === 'EMAIL' &&
                hasBody &&
                (gmail?.connected ? (
                  <div className="outreach-dock-grid">
                    <button
                      className="btn secondary"
                      type="button"
                      onClick={testEmail}
                      disabled={busy !== '' || !emailReady}
                    >
                      {busy === 'test' ? <span className="spinner" /> : null}
                      Test to me
                    </button>
                    <button
                      className="btn success"
                      type="button"
                      onClick={() => void sendEmail()}
                      disabled={busy !== '' || !emailReady || !to.trim()}
                    >
                      {busy === 'send' ? <span className="spinner" /> : <OutreachIcon name="send" size={14} />}
                      Send email
                    </button>
                  </div>
                ) : (
                  <button
                    className="btn secondary block"
                    type="button"
                    onClick={connectGmail}
                    disabled={busy !== '' || gmail?.serverConfigured === false}
                  >
                    <OutreachIcon name="mail" size={14} />
                    Connect Gmail to send directly
                  </button>
                ))}
            </div>
          </>
        )}
      </div>

      {/* Slim Fixed Bottom Bar for Write / Regenerate CTA + Dashboard Link */}
      <div className="outreach-bottom-bar">
        {!profileId && (
          <p className="outreach-dock-hint">
            Create a candidate profile on web to unlock AI writing.
          </p>
        )}
        {hasOutput && channel === 'LINKEDIN' && typed && (
          <button
            className="btn success block"
            type="button"
            onClick={sendLinkedIn}
            disabled={busy !== ''}
          >
            {busy === 'send' ? <span className="spinner" /> : <OutreachIcon name="send" size={14} />}
            {aiState === 'pending' ? 'I reviewed it — Send this version' : 'I reviewed it — Send on LinkedIn'}
          </button>
        )}
        <button
          className="btn primary block"
          type="button"
          onClick={channel === 'LINKEDIN' ? writeLinkedIn : writeEmail}
          disabled={busy !== '' || aiState === 'pending' || !profileId}
        >
          {busy === 'write' || aiState === 'pending' ? (
            <span className="spinner" />
          ) : (
            <OutreachIcon name={hasOutput ? 'refresh' : 'sparkles'} size={15} />
          )}
          {channel === 'LINKEDIN'
            ? hasOutput
              ? 'Regenerate & Type in LinkedIn'
              : 'Write & Type in LinkedIn'
            : hasOutput
              ? 'Regenerate & Type in Gmail'
              : 'Write & Type in Gmail'}
        </button>
        <button
          className="outreach-dash-link"
          type="button"
          onClick={() => chrome.tabs.create({ url: `${webUrl}/outreach` })}
        >
          Open full outreach dashboard
        </button>
      </div>
    </div>
  );
}
