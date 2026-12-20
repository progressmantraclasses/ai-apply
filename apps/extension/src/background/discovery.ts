/**
 * Job discovery: opens each selected job board in the user's real (logged-in) browser, reads the listings
 * and stores them in chrome.storage.local. Nothing is sent to the server.
 *
 * NOTE: search URLs and link patterns below are best-effort per platform and the sites change their markup,
 * so each platform reports its own status. The generic JSON-LD / link scraper is the fallback.
 */

import type { JobFilter } from '@applypilot/config';
import { cleanField, filterByJobType, filterListings, levelOf, searchWords } from './discovery-filter';
import { type PageRunResult, runInPage } from './discovery-page';

export type PlatformCategory = 'startup' | 'vc-board' | 'remote' | 'custom';

export interface DiscoveryPlatform {
  id: string;
  name: string;
  category: PlatformCategory;
  /** Builds the search page URL. Returns the listing page URL when the site has no URL-based search. */
  searchUrl: (q: string, location: string) => string;
  /** Anchor hrefs that look like an individual job on this site. */
  jobLink: RegExp;
}

const enc = encodeURIComponent;
const slug = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// Getro-powered VC portfolio boards all share the same `?q=` search and /companies/<co>/jobs/<id> job URLs.
const getro = (id: string, name: string, host: string): DiscoveryPlatform => ({
  id,
  name,
  category: 'vc-board',
  searchUrl: (q, loc) => `https://${host}/jobs?q=${enc(q)}${loc ? `&locations=${enc(loc)}` : ''}`,
  jobLink: /\/companies\/[^/]+\/jobs\/[^/?#]+/i,
});

export const DISCOVERY_PLATFORMS: DiscoveryPlatform[] = [
  {
    id: 'wellfound',
    name: 'Wellfound',
    category: 'startup',
    searchUrl: (q) => (q ? `https://wellfound.com/role/${slug(q)}` : 'https://wellfound.com/jobs'),
    jobLink: /wellfound\.com\/jobs\/\d+|\/jobs\/\d+-/i,
  },
  {
    id: 'yc-waas',
    name: 'Y Combinator – Work at a Startup',
    category: 'startup',
    searchUrl: (q) => `https://www.workatastartup.com/jobs${q ? `?query=${enc(q)}` : ''}`,
    jobLink: /workatastartup\.com\/jobs\/\d+|\/jobs\/\d+/i,
  },
  {
    id: 'himalayas',
    name: 'Himalayas',
    category: 'remote',
    searchUrl: (q) => `https://himalayas.app/jobs${q ? `?q=${enc(q)}` : ''}`,
    jobLink: /himalayas\.app\/companies\/[^/]+\/jobs\/|\/companies\/[^/]+\/jobs\//i,
  },
  getro('entrepreneur-first', 'Entrepreneur First', 'jobs.joinef.com'),
  getro('sequoia', 'Sequoia Capital portfolio', 'jobs.sequoiacap.com'),
  getro('a16z', 'a16z portfolio', 'jobs.a16z.com'),
  getro('accel', 'Accel portfolio', 'jobs.accel.com'),
  getro('peakxv', 'Peak XV portfolio', 'careers.peakxv.com'),
  getro('lightspeed', 'Lightspeed portfolio', 'jobs.lsvp.com'),
  getro('techstars', 'Techstars portfolio', 'jobs.techstars.com'),
  {
    id: 'remoteok',
    name: 'RemoteOK',
    category: 'remote',
    searchUrl: (q) => (q ? `https://remoteok.com/?search=${enc(q)}` : 'https://remoteok.com/'),
    jobLink: /\/remote-jobs\/[^/?#]+/i,
  },
  {
    id: 'weworkremotely',
    name: 'We Work Remotely',
    category: 'remote',
    searchUrl: (q) => `https://weworkremotely.com/remote-jobs/search?term=${enc(q)}`,
    jobLink: /\/remote-jobs\/[^/?#]+/i,
  },
];

export interface DiscoveredJob {
  /** Stable id: normalised job URL. */
  id: string;
  title: string;
  company: string;
  location: string;
  url: string;
  platformId: string;
  platformName: string;
  query: string;
  foundAt: string;
  /** Derived from the title and card text, so the job-type filter can be applied again later. */
  jobType?: string;
  careerLevel?: string;
  minExperience?: number | null;
  maxExperience?: number | null;
  fresherFriendly?: boolean;
}

export type PlatformRunState = 'PENDING' | 'RUNNING' | 'DONE' | 'EMPTY' | 'NEEDS_LOGIN' | 'FAILED';

export interface DiscoveryStatus {
  running: boolean;
  stopRequested: boolean;
  query: string;
  location: string;
  startedAt: string | null;
  finishedAt: string | null;
  platforms: Array<{ id: string; name: string; state: PlatformRunState; found: number; message?: string }>;
}

export interface DiscoveryRequest {
  query: string;
  location?: string;
  platformIds: string[];
  customUrls?: string[];
  /** Job type / experience the candidate wants; listings that do not fit are not saved. */
  jobFilter?: JobFilter;
}

const JOBS_KEY = 'discovery:jobs';
const STATUS_KEY = 'discovery:status';
const MAX_JOBS = 3000;
const MAX_PER_PLATFORM = 60;
/** Scrape more than we keep: most of a front page is unrelated and is dropped by the relevance filter. */
const SCRAPE_POOL = 200;
/** Longest time to wait for a single-page app to render its listings (and again after using its search box). */
const PAGE_WAIT_MS = 12000;

let status: DiscoveryStatus = emptyStatus();

function emptyStatus(): DiscoveryStatus {
  return { running: false, stopRequested: false, query: '', location: '', startedAt: null, finishedAt: null, platforms: [] };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (min: number, max: number) => min + Math.random() * (max - min);

async function persistStatus() {
  await chrome.storage.local.set({ [STATUS_KEY]: status }).catch(() => undefined);
}

export async function getDiscoveryState(): Promise<{ status: DiscoveryStatus; jobs: DiscoveredJob[] }> {
  const stored = await chrome.storage.local.get([JOBS_KEY, STATUS_KEY]);
  const stale = stored[STATUS_KEY] as DiscoveryStatus | undefined;
  // After a service-worker restart the in-memory status is gone: a persisted "running" flag would be a lie.
  const current = status.startedAt ? status : stale ? { ...stale, running: false } : status;
  return { status: current, jobs: (stored[JOBS_KEY] as DiscoveredJob[] | undefined) ?? [] };
}

export async function clearDiscovery() {
  status = emptyStatus();
  await chrome.storage.local.remove([JOBS_KEY, STATUS_KEY]);
}

export async function stopDiscovery() {
  status.stopRequested = true;
  await persistStatus();
  return status;
}

async function saveJobs(found: DiscoveredJob[]) {
  const stored = await chrome.storage.local.get(JOBS_KEY);
  const existing = (stored[JOBS_KEY] as DiscoveredJob[] | undefined) ?? [];
  const byId = new Map(existing.map((j) => [j.id, j]));
  for (const j of found) if (!byId.has(j.id)) byId.set(j.id, j);
  // Newest first, bounded so we never blow the storage quota.
  const merged = [...byId.values()].sort((a, b) => b.foundAt.localeCompare(a.foundAt)).slice(0, MAX_JOBS);
  await chrome.storage.local.set({ [JOBS_KEY]: merged });
}

function normaliseUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|ref|source|gclid|fbclid)/i.test(k)) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return raw;
  }
}

async function runOne(
  platform: { id: string; name: string; url: string; jobLink: RegExp },
  query: string,
  location: string,
  jobFilter: JobFilter | undefined,
  waitForTab: (tabId: number) => Promise<void>,
): Promise<{ state: PlatformRunState; jobs: DiscoveredJob[]; message?: string }> {
  const tab = await chrome.tabs.create({ url: platform.url, active: false });
  if (!tab.id) return { state: 'FAILED', jobs: [], message: 'Could not open tab' };
  const tabId = tab.id;
  let keepOpen = false;
  try {
    await waitForTab(tabId);
    await sleep(jitter(1200, 2000)); // first paint of the single-page app

    const words = searchWords(query);
    const run = async (doSearch: boolean): Promise<PageRunResult | null> => {
      const [res] = await chrome.scripting.executeScript({
        target: { tabId },
        func: runInPage,
        args: [{ jobLinkSource: platform.jobLink.source, limit: SCRAPE_POOL, words, doSearch, waitMs: PAGE_WAIT_MS }],
      });
      return (res?.result as PageRunResult | undefined) ?? null;
    };

    // The page's own search box is used first (many boards ignore ?q= in the URL). Submitting it often reloads the
    // page, which ends the injected script; in that case wait for the new page and just read its results.
    let raw: PageRunResult | null = null;
    try {
      raw = await run(true);
    } catch {
      raw = null;
    }
    if (!raw) {
      await waitForTab(tabId);
      raw = await run(false).catch(() => null);
    }
    if (!raw) return { state: 'FAILED', jobs: [], message: 'The page could not be read (it may have blocked the extension).' };

    const now = new Date().toISOString();
    const cleaned = raw.jobs.map((j) => ({ ...j, company: cleanField(j.company, j.title), location: cleanField(j.location, j.title) }));
    // Never trust the site to have filtered: keep only listings that match what the user searched for.
    const { kept: relevant, dropped } = filterListings(cleaned, query, location);
    // Then the candidate's job type / experience filter (internship, fresher, full-time).
    const { kept, hidden } = filterByJobType(relevant, jobFilter);
    const jobs: DiscoveredJob[] = kept.slice(0, MAX_PER_PLATFORM).map((j) => {
      const lvl = levelOf(j);
      return {
        jobType: lvl.jobType,
        careerLevel: lvl.careerLevel,
        minExperience: lvl.minYears,
        maxExperience: lvl.maxYears,
        fresherFriendly: lvl.fresherFriendly,
      id: normaliseUrl(j.url),
      title: j.title,
      company: j.company,
      location: j.location,
      url: normaliseUrl(j.url),
      platformId: platform.id,
      platformName: platform.name,
      query,
      foundAt: now,
      };
    });
    const notes = [dropped > 0 ? `${dropped} unrelated ignored` : '', hidden > 0 ? `${hidden} hidden by your job type / experience filter` : ''].filter(Boolean).join(', ');
    if (jobs.length > 0) return { state: 'DONE', jobs, message: notes || undefined };
    if (relevant.length > 0 && hidden > 0) {
      return { state: 'EMPTY', jobs: [], message: `${relevant.length} matching listing(s) found, but none are ${describeFilter(jobFilter)}. Change the filter to see them.` };
    }
    if (raw.jobs.length > 0) {
      return {
        state: 'EMPTY',
        jobs: [],
        message: `Read ${raw.jobs.length} listings but none match "${query}"${location ? ` in ${location}` : ''}${raw.searched ? '' : ' (this board has no usable search box)'}. Nothing was saved.`,
      };
    }
    if (raw.blocked === 'login') {
      keepOpen = true;
      await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
      return { state: 'NEEDS_LOGIN', jobs: [], message: `${platform.name} is asking you to sign in (login page or password field shown). Sign in in the opened tab, then search again.` };
    }
    if (raw.blocked === 'bot') {
      keepOpen = true;
      await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
      return { state: 'NEEDS_LOGIN', jobs: [], message: `${platform.name} is showing a human-verification check. Complete it in the opened tab, then search again.` };
    }
    // Not a login wall, not a bot check: say what the page looked like so it can be diagnosed.
    return { state: 'EMPTY', jobs: [], message: `No job listings found. ${raw.diag}.` };
  } catch (err) {
    return { state: 'FAILED', jobs: [], message: err instanceof Error ? err.message : 'Scrape failed' };
  } finally {
    // Tabs that need the user (login/verification) stay open; everything else is cleaned up.
    if (!keepOpen) await chrome.tabs.remove(tabId).catch(() => undefined);
  }
}

function describeFilter(f?: JobFilter): string {
  if (!f) return 'in your filter';
  const names: Record<string, string> = { INTERNSHIP: 'internships', FRESHER: 'fresher / entry level', FULL_TIME: 'full-time' };
  const parts = [f.types.map((t) => names[t] ?? t).join(' or '), f.experience != null ? `within ${f.experience} yrs of experience` : ''].filter(Boolean);
  return parts.join(', ') || 'in your filter';
}

export async function runDiscovery(
  req: DiscoveryRequest,
  waitForTab: (tabId: number) => Promise<void>,
): Promise<DiscoveryStatus> {
  if (status.running) return status;

  const query = req.query.trim().slice(0, 120);
  const location = (req.location ?? '').trim().slice(0, 120);

  const targets: Array<{ id: string; name: string; url: string; jobLink: RegExp }> = [];
  for (const id of req.platformIds) {
    const p = DISCOVERY_PLATFORMS.find((x) => x.id === id);
    if (p) targets.push({ id: p.id, name: p.name, url: p.searchUrl(searchWords(query).join(' '), location), jobLink: p.jobLink });
  }
  for (const raw of (req.customUrls ?? []).slice(0, 10)) {
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' && (process.env.NODE_ENV === 'production' || u.protocol !== 'http:')) continue;
      const host = u.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        /^127\.|^10\.|^192\.168\.|^169\.254\.|^0\.|^172\.(1[6-9]|2\d|3[0-1])\.|^\[::1\]$|^\[fc|^\[fd|^\[fe80:/i.test(host)
      ) {
        continue;
      }
      // Generic board: accept any same-origin link that looks like a job/career/position URL.
      targets.push({
        id: `custom:${u.hostname}`,
        name: u.hostname,
        url: u.toString(),
        jobLink: /\/(jobs?|careers?|positions?|openings?|roles?|vacanc(?:y|ies))\/[^/?#]+/i,
      });
    } catch {
      // skip invalid URL
    }
  }
  if (targets.length === 0) throw new Error('Select at least one platform or add a custom job-board URL.');

  status = {
    running: true,
    stopRequested: false,
    query,
    location,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    platforms: targets.map((t) => ({ id: t.id, name: t.name, state: 'PENDING', found: 0 })),
  };
  await persistStatus();

  // Sequential on purpose: one tab at a time with random pauses looks like a person, not a crawler.
  for (let i = 0; i < targets.length; i++) {
    if (status.stopRequested) break;
    const t = targets[i];
    status.platforms[i].state = 'RUNNING';
    await persistStatus();

    const result = await runOne(t, query, location, req.jobFilter, waitForTab);
    if (result.jobs.length) await saveJobs(result.jobs);
    status.platforms[i] = { ...status.platforms[i], state: result.state, found: result.jobs.length, message: result.message };
    await persistStatus();
    if (i < targets.length - 1) await sleep(jitter(2000, 4000));
  }

  status.running = false;
  status.finishedAt = new Date().toISOString();
  await persistStatus();
  return status;
}
