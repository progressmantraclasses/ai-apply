import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = 'c:\\Users\\HP\\Desktop\\ai';
const STARTUP_MD = path.join(ROOT, 'docs', 'TOP_1000_GROWING_STARTUP_CAREER_PAGES.md');
const MNC_MD = path.join(ROOT, 'docs', 'INDIA_MNC_FRESHER_INTERN_CAREER_PAGES.md');
const OUT_CSV = path.join(ROOT, 'docs', 'NON_ATS_ENGINEERING_FRESHER_INTERN_JOBS.csv');
const INSTRUCTIONS_MD = path.join(ROOT, 'docs', 'NON_ATS_ENGINEERING_SCRAPE_INSTRUCTIONS.md');
const AUDIT_JSON = path.join(ROOT, 'docs', '.non-ats-scrape-summary.json');

const ARGS = process.argv.slice(2);
const DRY_RUN = ARGS.includes('--dry-run');
const LIMIT_ARG = ARGS.find((a) => a.startsWith('--limit='));
const LIMIT = LIMIT_ARG ? Number(LIMIT_ARG.split('=')[1]) : Infinity;
const CONCURRENCY = 20;
const TIMEOUT_MS = 7500;
const MAX_HTML_BYTES = 1_200_000;
const UA = 'ApplyJobsBot/1.0 (+public engineering job index; respects robots.txt)';

// Load root .env when inserting into DB
if (!DRY_RUN && fs.existsSync(path.join(ROOT, '.env'))) {
  const envText = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
  for (const line of envText.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

// Reuse repo's shared job-level classification & sync-group presets
const { classifyJobLevel, inferSyncGroup } = require(path.join(ROOT, 'packages', 'config', 'dist', 'index.js'));

const ATS_RULES = [
  ['GREENHOUSE', /(greenhouse\.io|boards-api\.greenhouse\.io|job-boards\.greenhouse)/i],
  ['LEVER', /(lever\.co)/i],
  ['ASHBY', /(ashbyhq\.com)/i],
  ['WORKABLE', /(workable\.com)/i],
  ['SMARTRECRUITERS', /(smartrecruiters\.com)/i],
  ['WORKDAY', /(myworkdayjobs\.com|myworkdaysite\.com|wd\d+\.myworkday)/i],
  ['RIPPLING', /(ats\.rippling\.com|rippling\.com\/careers)/i],
  ['GEM', /(jobs\.gem\.com)/i],
  ['PINPOINT', /(pinpointhq\.com)/i],
  ['BREEZY', /(breezy\.hr)/i],
  ['RECRUITEE', /(recruitee\.com)/i],
  ['DARWINBOX', /(darwinbox\.(in|com))/i],
  ['KEKA', /(keka\.com)/i],
  ['FRESHTEAM', /(freshteam\.com)/i],
  ['ZOHO_RECRUIT', /(zohorecruit\.(com|in|eu))/i],
  ['ICIMS', /(icims\.com)/i],
  ['TALEO', /(taleo\.net)/i],
  ['SUCCESSFACTORS', /(successfactors\.(com|eu)|performancemanager\d*\.)/i],
  ['EIGHTFOLD', /(eightfold\.ai)/i],
  ['ORACLE_RECRUITING', /(oraclecloud\.com\/hcmUI|fa\.ocs\.oraclecloud\.com)/i],
  ['JOBVITE', /(jobvite\.com)/i],
  ['BAMBOOHR', /(bamboohr\.com)/i],
  ['DOVER', /(app\.dover\.com|dover\.com\/apply)/i],
  ['WELLFOUND', /(wellfound\.com)/i],
  ['YC_JOBS', /(ycombinator\.com\/companies\/[^/]+\/jobs)/i],
  ['PYJAMAHR', /(pyjamahr\.com)/i],
  ['KULA', /(kula\.ai)/i],
  ['TEAMTAILOR', /(teamtailor\.com)/i],
  ['JAZZHR', /(applytojob\.com|jazzhr\.com)/i],
  ['TURBOHIRE', /(turbohire\.co)/i],
  ['SKILLATE', /(skillate\.com)/i],
  ['ZIMYO', /(zimyo\.(com|work))/i],
  ['PHENOM', /(phenompeople\.com)/i],
  ['AVATURE', /(avature\.net)/i],
  ['BRASSRING', /(brassring\.com)/i],
  ['UKG_ULTIPRO', /(ultipro\.com|ukg\.net)/i],
  ['ADP', /(workforcenow\.adp\.com|myjobs\.adp\.com)/i],
  ['PAYLOCITY', /(recruiting\.paylocity\.com)/i],
  ['PAYCOM', /(paycomonline\.net)/i],
  ['INTERNSHALA', /(internshala\.com)/i],
];

const STATUS_ATS_RE = /^(Ashby|Greenhouse|Lever|Workable|Gem|Keka|YC Jobs|Darwinbox|Freshteam|Zoho Recruit|Workday|SmartRecruiters|Rippling|Pinpoint|Breezy|Recruitee|Wellfound|iCIMS|Taleo|SuccessFactors|Eightfold|Jobvite|BambooHR|Dover)\b/i;

const TRACKING_PARAMS = new Set([
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'ref', 'refid', 'source', 'gh_src', 'trk', 'trackingid', 'icid', 'fbclid', 'gclid',
]);

function detectAts(str) {
  for (const [name, re] of ATS_RULES) {
    if (re.test(str || '')) return name;
  }
  return null;
}

function normalizeCanonicalJobUrl(rawUrl) {
  try {
    const parsed = new URL((rawUrl || '').trim());
    parsed.hash = '';
    const kept = new URLSearchParams();
    for (const [k, v] of parsed.searchParams.entries()) {
      if (!TRACKING_PARAMS.has(k.toLowerCase())) kept.append(k, v);
    }
    kept.sort();
    parsed.search = kept.toString() ? `?${kept.toString()}` : '';
    return `${parsed.protocol}//${parsed.hostname.toLowerCase().replace(/^www\./, '')}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`;
  } catch {
    return (rawUrl || '').split('#')[0].replace(/\/+$/, '').toLowerCase();
  }
}

function parseMarkdownCompanies(md, sourceList) {
  const rows = [];
  let category = '';
  for (const line of md.split(/\r?\n/)) {
    const h = line.match(/^##\s+(.+?)\s*\(\d+\)\s*$/);
    if (h) { category = h[1].trim(); continue; }
    if (!/^\| \d+ \|/.test(line)) continue;
    const cols = line.split('|').map((s) => s.trim()).filter(Boolean);
    if (sourceList === 'STARTUP' && cols.length >= 6) {
      rows.push({ sourceList, company: cols[1], stage: cols[2], location: cols[3], url: cols[4], status: cols[5], category });
    } else if (sourceList === 'MNC' && cols.length >= 4) {
      rows.push({ sourceList, company: cols[1], stage: 'MNC / Enterprise', location: 'India', url: cols[2], status: cols[3], category });
    }
  }
  return rows;
}

function stripHtml(html) {
  return (html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function robotsAllows(robotsTxt, pathname) {
  if (!robotsTxt) return true;
  let applies = false;
  const disallow = [];
  const allow = [];
  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    const m = line.match(/^(user-agent|disallow|allow)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === 'user-agent') applies = val === '*';
    else if (applies && val) (key === 'disallow' ? disallow : allow).push(val);
  }
  const best = (list) => list.filter((r) => pathname.startsWith(r)).sort((a, b) => b.length - a.length)[0]?.length ?? -1;
  return best(allow) >= best(disallow);
}

// Strict Engineering-Only filter
const ENG_POSITIVE_RE = /\b(software|sde|swe|developer|programmer|backend|back[- ]?end|frontend|front[- ]?end|full[- ]?stack|fullstack|web\s+dev|mobile|android|ios|flutter|react\s+native|swift|kotlin|ai\b|ml\b|ai\/ml|machine\s+learning|deep\s+learning|llm|genai|generative\s+ai|nlp|computer\s+vision|data\s+engineer|data\s+scientist|analytics\s+engineer|mlops|devops|sre|site\s+reliability|cloud\s+engineer|platform\s+engineer|infrastructure\s+engineer|infra\s+engineer|security\s+engineer|cybersecurity|infosec|appsec|qa\s+engineer|sdet|test\s+engineer|automation\s+engineer|embedded|firmware|vlsi|asic|rtl|fpga|hardware\s+engineer|robotics|mechatronics|controls?\s+engineer|mechanical\s+engineer|electrical\s+engineer|electronics\s+engineer|aerospace\s+engineer|systems?\s+engineer|network\s+engineer|kernel|compiler|graphics\s+engineer|blockchain\s+engineer|smart\s+contract|solidity|rust\s+engineer|golang|python\s+engineer|java\s+engineer|node\.?js|react\s+engineer|graduate\s+engineer|engineering\s+intern|tech\s+intern|technology\s+intern|research\s+engineer|simulation\s+engineer|r&d\s+engineer|cad\s+engineer|manufacturing\s+engineer|process\s+engineer|industrial\s+engineer|chemical\s+engineer|civil\s+engineer|automotive\s+engineer|engineer\s*(?:intern|trainee|i\b|1\b|0\b))\b/i;
const ENG_NEGATIVE_RE = /\b(sales|bde|bdr|sdr|account\s+(?:executive|manager|director)|business\s+development|marketing|seo\b|social\s+media|content\s+writer|copywriter|brand\s+manager|communications|public\s+relations|pr\s+intern|human\s+resources|\bhr\b|recruiter|talent\s+acquisition|people\s+ops|finance|accounting|accountant|audit|chartered\s+accountant|tax\b|payroll|treasury|legal|counsel|paralegal|compliance|policy\s+analyst|operations|supply\s+chain|procurement|logistics|warehouse|delivery|rider|driver|store\s+manager|retail|cashier|receptionist|executive\s+assistant|customer\s+(?:support|success|service|care)|call\s+center|telecaller|nurse|doctor|physician|pharmacist|therapist|teacher|tutor|counsellor|counselor|graphic\s+design|interior\s+design|fashion|video\s+editor|photographer|journalist|editor|event\s+manager|partnership|community\s+manager)\b/i;
const SENIOR_REJECT_RE = /\b(senior|sr\.?|staff|principal|lead|tech\s+lead|manager|director|vp\b|vice\s+president|head\s+of|chief|architect|distinguished|fellow|executive|expert|specialist\s+(?:ii|iii|iv)|engineer\s+(?:ii|iii|iv|v|2|3|4|5)|sde[- ]?[234]|swe[- ]?[234]|l[4-9]\b|mts[- ]?[234]|[2-9]\s*\+?\s*(?:years?|yrs?)|1\d\s*\+?\s*(?:years?|yrs?))\b/i;
const GENERIC_LINK_TITLE_RE = /^(?:view|see|explore|browse|all|open|current|more|read|learn|find|search|join|apply|submit|click|go|back|home|careers?|jobs?|positions?|roles?|openings?|opportunities?|vacancies?|locations?|teams?|departments?|benefits?|culture|about|life\s+at|early\s+careers?|students?|university|graduates?|internships?|engineering|software|technology|tech|india|global|remote|full[- ]?time|part[- ]?time|details?|more\s+info|apply\s+now|learn\s+more|read\s+more|view\s+all|see\s+all|view\s+jobs?|view\s+roles?|view\s+openings?|join\s+us|work\s+with\s+us|get\s+started|sign\s+in|log\s+in|register)\b[\s!.→»›]*$/i;

function isRealJobTitle(raw) {
  const t = (raw || '').replace(/\s+/g, ' ').trim();
  if (t.length < 6 || t.length > 120) return false;
  if (GENERIC_LINK_TITLE_RE.test(t)) return false;
  if (/^(https?:|www\.|mailto:|@|\d+$)/i.test(t)) return false;
  if (/[{}<>]/.test(t)) return false;
  if (t.split(/\s+/).length > 14) return false;
  if (/\b(privacy|terms|cookie|policy|copyright|blog|press|news|article|case\s+study|webinar|event|podcast|newsletter|faq|contact\s+us)\b/i.test(t)) return false;
  // Reject marketing landing pages, articles, recruitment-guidance pages, category pages, and non-engineering technicians
  if (/^(explore|how|discover|why|what|meet|about|our|read)\b/i.test(t)) return false;
  if (/\b(industry\s+jobs|responsibly|recruitment|guidance|technician|in\s+recruitment|a\s+career\s+in)\b/i.test(t)) return false;
  // Reject titles ending with an unclosed parenthesis
  if ((t.match(/\(/g) || []).length > (t.match(/\)/g) || []).length) return false;
  return true;
}

function isEngineeringAndEntryLevel({ title, description = '', employmentType = '' }) {
  const t = (title || '').trim();
  if (!isRealJobTitle(t)) return null;
  if (!ENG_POSITIVE_RE.test(t)) return null;
  // Reject clearly non-engineering titles unless it is unambiguously a software/hardware engineering title
  if (ENG_NEGATIVE_RE.test(t) && !/\b(software|backend|frontend|full[- ]?stack|sde|swe|devops|sre|ml\b|embedded|firmware|vlsi|security\s+engineer|qa\s+engineer|sdet|automation\s+engineer|data\s+engineer)\b/i.test(t)) {
    return null;
  }
  // Strict title-level senior/mid exclusion
  if (SENIOR_REJECT_RE.test(t)) return null;

  const info = classifyJobLevel({ title: t, description, employmentType });
  if (info.jobType === 'INTERNSHIP') return info;
  if ((info.jobType === 'FULL_TIME' || info.jobType === 'UNKNOWN') && info.fresherFriendly && info.careerLevel !== 'SENIOR' && info.careerLevel !== 'MID' && (info.minYears === null || info.minYears <= 1)) {
    return { ...info, jobType: info.jobType === 'UNKNOWN' ? 'FULL_TIME' : info.jobType };
  }
  return null;
}

function inferWorkMode(location = '', description = '') {
  const hay = `${location} ${description.slice(0, 600)}`.toLowerCase();
  if (/\bhybrid\b/.test(hay)) return 'HYBRID';
  if (/\bremote\b|\bwork from home\b|\bwfh\b/.test(hay)) return 'REMOTE';
  if (/\bonsite\b|\bon-site\b|\bin[- ]office\b/.test(hay)) return 'ONSITE';
  return null;
}

function extractLocationFromJsonLd(loc) {
  if (!loc) return null;
  const list = Array.isArray(loc) ? loc : [loc];
  const parts = [];
  for (const item of list) {
    if (typeof item === 'string') parts.push(item);
    else if (item?.address) {
      const a = item.address;
      const seg = [a.addressLocality, a.addressRegion, typeof a.addressCountry === 'string' ? a.addressCountry : a.addressCountry?.name].filter(Boolean).join(', ');
      if (seg) parts.push(seg);
    }
  }
  return [...new Set(parts)].slice(0, 2).join(' | ') || null;
}

function extractJsonLdJobs(html, pageUrl) {
  const out = [];
  const blocks = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  const walk = (node) => {
    if (!node) return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (typeof node !== 'object') return;
    const typeVal = node['@type'];
    const isJob = typeVal === 'JobPosting' || (Array.isArray(typeVal) && typeVal.includes('JobPosting'));
    if (isJob && typeof node.title === 'string') {
      const rawUrl = node.url || node.applicationUrl || node.mainEntityOfPage?.['@id'] || node.mainEntityOfPage || pageUrl;
      let absUrl = pageUrl;
      try { absUrl = new URL(String(rawUrl), pageUrl).href; } catch {}
      out.push({
        title: stripHtml(node.title),
        description: stripHtml(String(node.description || '')).slice(0, 4000),
        location: extractLocationFromJsonLd(node.jobLocation) || (node.jobLocationType === 'TELECOMMUTE' ? 'Remote' : null),
        employmentType: Array.isArray(node.employmentType) ? node.employmentType.join(', ') : (node.employmentType ? String(node.employmentType) : null),
        applicationUrl: absUrl,
        postedAt: node.datePosted ? String(node.datePosted) : null,
        expiresAt: node.validThrough ? String(node.validThrough) : null,
        method: 'json_ld',
      });
      return;
    }
    if (Array.isArray(node['@graph'])) node['@graph'].forEach(walk);
  };
  for (const m of blocks) {
    try { walk(JSON.parse(m[1])); } catch {}
  }
  return out;
}

const DETAIL_ENG_HINT_RE = /\b(software|sde|swe|developer|backend|back[- ]?end|frontend|front[- ]?end|full[- ]?stack|fullstack|mobile|android|ios|flutter|react\s+native|ai\b|ml\b|ai\/ml|machine\s+learning|data\s+engineer|data\s+scientist|devops|sre|cloud|platform|security|qa\b|sdet|test\s+engineer|embedded|firmware|vlsi|hardware|robotics|mechanical|electrical|electronics|systems?\s+engineer|network\s+engineer|graduate\s+engineer|intern|internship|trainee|apprentice|fresher|new\s+grad)\b/i;

function isPromisingDetailCandidate(rawJob) {
  const t = (rawJob.title || '').trim();
  if (!isRealJobTitle(t)) return false;
  if (!ENG_POSITIVE_RE.test(t) && !DETAIL_ENG_HINT_RE.test(t)) return false;
  if (ENG_NEGATIVE_RE.test(t) && !/\b(software|backend|frontend|full[- ]?stack|sde|swe|devops|sre|ml\b|embedded|firmware|vlsi|security\s+engineer|qa\s+engineer|sdet|data\s+engineer)\b/i.test(t)) return false;
  if (SENIOR_REJECT_RE.test(t)) return false;
  return true;
}

function extractEmbeddedJsonJobs(html, pageUrl) {
  const out = [];
  const seen = new Set();
  const pushItem = (node, method) => {
    const title = typeof node.title === 'string' ? node.title.trim() : typeof node.jobTitle === 'string' ? node.jobTitle.trim() : typeof node.role === 'string' ? node.role.trim() : '';
    const rawUrl = node.applyUrl || node.applicationUrl || node.hostedUrl || node.jobUrl || node.absolute_url || node.url || node.href || '';
    if (!title || typeof rawUrl !== 'string' || rawUrl.length <= 2) return;
    if (!/(job|career|position|opening|role|apply|intern|engineer|developer)/i.test(rawUrl)) return;
    let absUrl = '';
    try { absUrl = new URL(rawUrl, pageUrl).href; } catch { return; }
    if (!/^https?:\/\//i.test(absUrl) || seen.has(absUrl) || detectAts(absUrl)) return;
    seen.add(absUrl);
    const loc = typeof node.location === 'string' ? node.location : (node.location?.name || node.city || null);
    const desc = typeof node.description === 'string' ? stripHtml(node.description).slice(0, 4000) : '';
    const emp = typeof node.employmentType === 'string' ? node.employmentType : (typeof node.type === 'string' ? node.type : null);
    out.push({
      title: stripHtml(title),
      description: desc,
      location: typeof loc === 'string' ? loc : null,
      employmentType: emp,
      applicationUrl: absUrl,
      postedAt: typeof node.postedAt === 'string' ? node.postedAt : (typeof node.publishedAt === 'string' ? node.publishedAt : null),
      expiresAt: typeof node.expiresAt === 'string' ? node.expiresAt : null,
      method,
    });
  };

  // 1. __NEXT_DATA__
  const nextData = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (nextData) {
    try {
      const parsed = JSON.parse(nextData[1]);
      const walk = (node, depth = 0) => {
        if (!node || depth > 10 || out.length > 150) return;
        if (Array.isArray(node)) { node.forEach((x) => walk(x, depth + 1)); return; }
        if (typeof node !== 'object') return;
        pushItem(node, 'next_data');
        for (const v of Object.values(node)) walk(v, depth + 1);
      };
      walk(parsed, 0);
    } catch {}
  }

  // 2. Next.js App Router RSC chunks (`self.__next_f.push([1,"..."])`) containing JobPosting or job paths
  if (html.includes('__next_f')) {
    const rscMatches = html.matchAll(/self\.__next_f\.push\(\[1,"((?:\\.|[^"\\])*)"\]\)/g);
    for (const m of rscMatches) {
      if (out.length > 80) break;
      const chunk = m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      if (!/JobPosting|\/jobs\/|\/careers\//i.test(chunk)) continue;
      for (const jm of chunk.matchAll(/\{"@type":"JobPosting"[\s\S]{0,4000}?"title":"([^"]{5,120})"/g)) {
        const title = jm[1];
        const urlM = jm[0].match(/"url":"(https?:[^"]+)"/);
        if (urlM) pushItem({ title, url: urlM[1] }, 'rsc_json_ld');
      }
      for (const lm of chunk.matchAll(/"title":"([^"]{6,110})"[^}]{0,240}"(?:href|url|slug)":"(\/(?:jobs?|careers?|openings?|positions?)\/[a-z0-9][a-z0-9\-_/]{2,90})"/gi)) {
        pushItem({ title: lm[1], url: lm[2] }, 'rsc_link');
      }
    }
  }
  return out;
}

const sitemapCache = new Map();
async function discoverSitemapJobUrls(origin) {
  if (sitemapCache.has(origin)) return sitemapCache.get(origin);
  const promise = (async () => {
    try {
      const r = await fetch(`${origin}/sitemap.xml`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(4500) });
      if (!r.ok) return [];
      const xml = (await r.text()).slice(0, 250_000);
      const locs = [...xml.matchAll(/<loc>\s*(https?:\/\/[^<\s]+)\s*<\/loc>/gi)].map((m) => m[1]);
      return locs.filter((u) => {
        if (detectAts(u)) return false;
        let p = '';
        try { p = new URL(u).pathname; } catch { return false; }
        if (!/\/(jobs?|careers?|openings?|positions?|roles?)\/[a-z0-9][a-z0-9\-_]{3,}/i.test(p)) return false;
        if (/(senior|sr-|staff|principal|lead|manager|director|vp-|head-of|architect|sales|marketing|finance|legal|recruiter|hr-|account|support|operations|supply|warehouse|driver|nurse|doctor|blog|news|story|about|team)/i.test(p)) return false;
        return /(intern|fresher|grad|trainee|junior|entry|apprentice|software|sde|swe|backend|frontend|fullstack|full-stack|developer|engineer|mobile|android|ios|flutter|ai|ml|data|devops|sre|cloud|security|qa|sdet|embedded|firmware|vlsi|robotics|mechanical|electrical|systems)/i.test(p);
      }).slice(0, 8);
    } catch {
      return [];
    }
  })();
  sitemapCache.set(origin, promise);
  return promise;
}

async function enrichDetailJob(rawJob, company) {
  const detail = await fetchPage(rawJob.applicationUrl);
  if (!detail.ok) return null;
  if (detectEmbeddedAts(detail.html, detail.finalUrl)) return null;
  // Prefer structured JobPosting JSON-LD from the detail page
  const ld = extractJsonLdJobs(detail.html, detail.finalUrl);
  if (ld.length) {
    return collectMatchingJobs(ld, company)[0] || null;
  }
  const titleTag = stripHtml(detail.html.match(/<h1[^>]*>([\s\S]{1,160}?)<\/h1>/i)?.[1] || detail.html.match(/<title[^>]*>([\s\S]{1,140}?)<\/title>/i)?.[1] || '').split(/\s+[|–—]\s+/)[0]?.trim();
  const title = rawJob.title && isRealJobTitle(rawJob.title) ? rawJob.title : titleTag;
  const metaDesc = stripHtml(detail.html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{10,500})["']/i)?.[1] || '');
  const body = `${metaDesc} ${stripHtml(detail.html).slice(0, 3500)}`.trim();
  // Reject job-board category/search listing pages (e.g. "Showing results 12644 for ...")
  if (/showing results\s+\d+/i.test(body) || /\d{3,}\s+jobs\s+found/i.test(body)) return null;
  const candidate = {
    ...rawJob,
    title,
    description: body.slice(0, 4000),
    applicationUrl: detail.finalUrl,
    method: rawJob.method === 'sitemap' ? 'sitemap_detail' : 'html_detail',
  };
  return collectMatchingJobs([candidate], company)[0] || null;
}

const JOB_DETAIL_PATH_RE = /\/(jobs?|careers?|positions?|openings?|roles?|opportunities?|vacanc(?:y|ies)|requisitions?|apply)\/[^/?#]{2,}/i;
const SUBPAGE_HOP_RE = /\/(open[-_]?roles?|open[-_]?positions?|all[-_]?jobs|jobs|early[-_]?careers?|students?|university|internships?|campus|graduates?|new[-_]?grads?|freshers?)\/?$/i;

function extractAnchorJobs(html, pageUrl) {
  const out = [];
  const subpages = [];
  const seen = new Set();
  const baseOrigin = (() => { try { return new URL(pageUrl).origin; } catch { return ''; } })();
  const re = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{1,350}?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const rawHref = m[1].trim();
    if (!rawHref || rawHref.startsWith('mailto:') || rawHref.startsWith('javascript:')) continue;
    let absUrl;
    try { absUrl = new URL(rawHref, pageUrl).href; } catch { continue; }
    if (!/^https?:\/\//i.test(absUrl)) continue;
    if (/(linkedin\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|youtube\.com|github\.com|medium\.com|substack\.com|glassdoor\.|indeed\.|naukri\.)/i.test(absUrl)) continue;
    if (detectAts(absUrl)) continue; // never scrape ATS-hosted postings here!

    const text = stripHtml(m[2]);
    let pathname = '';
    try { pathname = new URL(absUrl).pathname; } catch {}

    if (baseOrigin && absUrl.startsWith(baseOrigin) && SUBPAGE_HOP_RE.test(pathname) && absUrl.replace(/\/+$/, '') !== pageUrl.replace(/\/+$/, '')) {
      if (!subpages.includes(absUrl) && subpages.length < 2) subpages.push(absUrl);
    }

    if (!JOB_DETAIL_PATH_RE.test(pathname)) continue;
    if (/\/(blog|news|press|articles?|stories|teams?|departments?|locations?|categories?|benefits?|values?|about|privacy|terms|faq|login|sign-?in|register)\b/i.test(pathname)) continue;
    if (seen.has(absUrl)) continue;
    // Try direct anchor text; if wrapped with location/team lines, keep first meaningful chunk
    const candidateTitle = text.split(/\s*[|•·—–]\s*|\n/)[0]?.trim() || text;
    if (!isRealJobTitle(candidateTitle)) continue;
    seen.add(absUrl);
    out.push({
      title: candidateTitle,
      description: text.length > candidateTitle.length + 3 ? text.slice(0, 800) : '',
      location: null,
      employmentType: null,
      applicationUrl: absUrl,
      postedAt: null,
      expiresAt: null,
      method: 'html_link',
    });
  }
  return { jobs: out, subpages };
}

function detectEmbeddedAts(html, finalUrl) {
  const fromUrl = detectAts(finalUrl);
  if (fromUrl) return { ats: fromUrl, ref: finalUrl };
  // Check iframes & script src for ATS widgets
  for (const m of html.matchAll(/<(?:iframe|script)[^>]+src=["']([^"']+)["']/gi)) {
    const ats = detectAts(m[1]);
    if (ats) return { ats, ref: m[1] };
  }
  // Check outbound links: skip only known ATS board links (ignore generic Wellfound profile badges)
  const atsHits = new Map();
  for (const m of html.matchAll(/href=["'](https?:\/\/[^"'#]+)["']/gi)) {
    const u = m[1];
    const ats = detectAts(u);
    if (ats === 'WELLFOUND' && !/wellfound\.com\/jobs\//i.test(u)) continue;
    if (ats && ats !== 'INTERNSHALA') {
      atsHits.set(ats, { count: (atsHits.get(ats)?.count || 0) + 1, sample: u });
    } else if (ats === 'INTERNSHALA') {
      return { ats: 'INTERNSHALA', ref: u };
    }
  }
  const top = [...atsHits.entries()].sort((a, b) => b[1].count - a[1].count)[0];
  if (top) return { ats: top[0], ref: top[1].sample };
  return null;
}

const robotsCache = new Map();
async function fetchRobotsAllowed(url) {
  try {
    const u = new URL(url);
    if (!robotsCache.has(u.origin)) {
      const p = fetch(`${u.origin}/robots.txt`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(4000) })
        .then(async (r) => (r.ok ? (await r.text()).slice(0, 60_000) : ''))
        .catch(() => '');
      robotsCache.set(u.origin, p);
    }
    const txt = await robotsCache.get(u.origin);
    return robotsAllows(txt, u.pathname);
  } catch {
    return true;
  }
}

async function fetchPage(url) {
  const allowed = await fetchRobotsAllowed(url);
  if (!allowed) return { ok: false, reason: 'ROBOTS_DISALLOWED' };
  try {
    const r = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (r.status === 403 || r.status === 429) return { ok: false, reason: 'BLOCKED_HTTP_' + r.status };
    if (!r.ok) return { ok: false, reason: 'HTTP_' + r.status };
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    if (ct && !ct.includes('html') && !ct.includes('xml')) return { ok: false, reason: 'NON_HTML' };
    const finalUrl = r.url || url;
    const text = (await r.text()).slice(0, MAX_HTML_BYTES);
    if (/(cf-browser-verification|just a moment\.\.\.|attention required! \| cloudflare|captcha|recaptcha|hcaptcha)/i.test(text.slice(0, 8000)) && text.length < 15000) {
      return { ok: false, reason: 'CHALLENGE_BLOCKED' };
    }
    return { ok: true, html: text, finalUrl };
  } catch {
    return { ok: false, reason: 'NETWORK_OR_TIMEOUT' };
  }
}

function collectMatchingJobs(rawJobs, company) {
  const accepted = [];
  for (const j of rawJobs) {
    if (detectAts(j.applicationUrl)) continue;
    const info = isEngineeringAndEntryLevel(j);
    if (!info) continue;
    const desc = j.description || `${j.title} at ${company.company}. Apply directly on the company's official career page.`;
    accepted.push({
      companyName: company.company,
      sourceList: company.sourceList,
      category: company.category,
      location: j.location || company.location || null,
      title: j.title.slice(0, 180),
      description: desc.slice(0, 4000),
      employmentType: j.employmentType || (info.jobType === 'INTERNSHIP' ? 'INTERNSHIP' : 'FULL_TIME'),
      jobType: info.jobType,
      careerLevel: info.careerLevel,
      minExperience: info.minYears,
      maxExperience: info.maxYears,
      fresherFriendly: info.fresherFriendly,
      workMode: inferWorkMode(j.location || '', desc),
      syncGroup: info.jobType === 'INTERNSHIP' ? inferSyncGroup(j.title, desc) : 'Engineering Fresher',
      applicationUrl: j.applicationUrl,
      careerPageUrl: company.url,
      postedAt: j.postedAt || null,
      expiresAt: j.expiresAt || null,
      extractionMethod: j.method,
    });
  }
  return accepted;
}

async function scrapeCompany(company) {
  const page = await fetchPage(company.url);
  if (!page.ok) return { status: page.reason, jobs: [] };

  const atsHit = detectEmbeddedAts(page.html, page.finalUrl);
  if (atsHit) return { status: 'ATS_DETECTED_SKIPPED', ats: atsHit.ats, atsRef: atsHit.ref, jobs: [] };

  const jsonLd = extractJsonLdJobs(page.html, page.finalUrl);
  const nextJson = extractEmbeddedJsonJobs(page.html, page.finalUrl);
  const { jobs: anchorJobs, subpages } = extractAnchorJobs(page.html, page.finalUrl);

  let rawAll = [...jsonLd, ...nextJson, ...anchorJobs];
  let matched = collectMatchingJobs(rawAll, company);

  // One safe same-origin hop if landing page had no extracted engineering fresher/intern roles
  if (!matched.length && subpages.length) {
    const sub = await fetchPage(subpages[0]);
    if (sub.ok) {
      const subAts = detectEmbeddedAts(sub.html, sub.finalUrl);
      if (subAts) return { status: 'ATS_DETECTED_SKIPPED', ats: subAts.ats, atsRef: subAts.ref, jobs: [] };
      const sLd = extractJsonLdJobs(sub.html, sub.finalUrl);
      const sNext = extractEmbeddedJsonJobs(sub.html, sub.finalUrl);
      const { jobs: sAnchor } = extractAnchorJobs(sub.html, sub.finalUrl);
      rawAll = [...rawAll, ...sLd, ...sNext, ...sAnchor];
      matched = collectMatchingJobs(rawAll, company);
    }
  }

  // Enrich up to 6 promising non-senior engineering links by fetching their detail page for real JSON-LD / experience years
  if (rawAll.length) {
    const alreadyUrls = new Set(matched.map((j) => normalizeCanonicalJobUrl(j.applicationUrl)));
    const candidatesToEnrich = rawAll
      .filter((j) => !alreadyUrls.has(normalizeCanonicalJobUrl(j.applicationUrl)) && isPromisingDetailCandidate(j) && j.method !== 'json_ld')
      .slice(0, 6);
    if (candidatesToEnrich.length) {
      const enriched = await Promise.all(candidatesToEnrich.map((j) => enrichDetailJob(j, company)));
      for (const ej of enriched) {
        if (ej) matched.push(ej);
      }
    }
  }

  // Fallback for JS-rendered SPA career pages: inspect same-origin sitemap.xml for engineering fresher/intern URLs
  if (!matched.length && !rawAll.length) {
    try {
      const origin = new URL(page.finalUrl).origin;
      const smUrls = await discoverSitemapJobUrls(origin);
      if (smUrls.length) {
        const smResults = await Promise.all(
          smUrls.slice(0, 6).map((u) => enrichDetailJob({ title: '', applicationUrl: u, method: 'sitemap' }, company)),
        );
        for (const sj of smResults) if (sj) matched.push(sj);
      }
    } catch {}
  }

  if (matched.length) return { status: 'MATCHED', jobs: matched, rawFound: rawAll.length };
  return { status: rawAll.length ? 'NO_MATCHING_ENG_ENTRY_JOBS' : 'NO_STATIC_JOBS_DETECTED', jobs: [], rawFound: rawAll.length };
}

async function runPool(items, concurrency, fn) {
  const out = new Array(items.length);
  let idx = 0;
  let done = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (idx < items.length) {
      const my = idx++;
      out[my] = await fn(items[my], my);
      done++;
      if (done % 100 === 0 || done === items.length) {
        const jobsSoFar = out.filter(Boolean).reduce((s, x) => s + (x.jobs?.length || 0), 0);
        const atsSoFar = out.filter((x) => x?.status === 'ATS_DETECTED_SKIPPED').length;
        console.log(`Progress: ${done}/${items.length} | matchedJobs=${jobsSoFar} | runtimeAtsSkipped=${atsSoFar}`);
      }
    }
  });
  await Promise.all(workers);
  return out;
}

const csvEsc = (v) => {
  const s = v === null || v === undefined ? '' : String(v).replace(/\r?\n/g, ' ').trim();
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function main() {
  const startupRows = parseMarkdownCompanies(fs.readFileSync(STARTUP_MD, 'utf8'), 'STARTUP');
  const mncRows = parseMarkdownCompanies(fs.readFileSync(MNC_MD, 'utf8'), 'MNC');

  // Deduplicate combined list by normalized URL
  const seenUrl = new Set();
  const combined = [];
  for (const r of [...startupRows, ...mncRows]) {
    const k = normalizeCanonicalJobUrl(r.url);
    if (!k || seenUrl.has(k)) continue;
    seenUrl.add(k);
    combined.push(r);
  }

  // Upfront skip of known ATS platforms
  const skippedUpfront = [];
  const queue = [];
  for (const r of combined) {
    const ats = detectAts(r.url) || (STATUS_ATS_RE.test(r.status) ? r.status.split('(')[0].trim().toUpperCase().replace(/\s+/g, '_') : null);
    if (ats) skippedUpfront.push({ company: r.company, url: r.url, ats, sourceList: r.sourceList });
    else queue.push(r);
  }

  const slice = Number.isFinite(LIMIT) ? queue.slice(0, LIMIT) : queue;
  console.log(`Loaded: startups=${startupRows.length}, mncs=${mncRows.length}, unique=${combined.length}, skippedUpfrontAts=${skippedUpfront.length}, scrapingNonAts=${slice.length} (dryRun=${DRY_RUN})`);

  const results = await runPool(slice, CONCURRENCY, scrapeCompany);

  const statusCounts = {};
  const runtimeAtsSkipped = [];
  const allJobsRaw = [];

  results.forEach((res, idx) => {
    statusCounts[res.status] = (statusCounts[res.status] || 0) + 1;
    if (res.status === 'ATS_DETECTED_SKIPPED') {
      runtimeAtsSkipped.push({ company: slice[idx].company, url: slice[idx].url, ats: res.ats, atsRef: res.atsRef, sourceList: slice[idx].sourceList });
    }
    if (res.jobs?.length) allJobsRaw.push(...res.jobs);
  });

  // Canonical deduplication (by normalized URL AND company+title)
  const seenCanon = new Set();
  const seenCT = new Set();
  const uniqueJobs = [];
  for (const j of allJobsRaw) {
    const normUrl = normalizeCanonicalJobUrl(j.applicationUrl);
    const canon = `url:${normUrl}`;
    const ct = `${j.companyName.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}::${j.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
    if (seenCanon.has(canon) || seenCT.has(ct)) continue;
    seenCanon.add(canon);
    seenCT.add(ct);
    uniqueJobs.push({ ...j, canonicalKey: canon });
  }

  // Sort: Internships first, then Freshers, then company name
  uniqueJobs.sort((a, b) => {
    if (a.jobType !== b.jobType) return a.jobType === 'INTERNSHIP' ? -1 : 1;
    return a.companyName.localeCompare(b.companyName) || a.title.localeCompare(b.title);
  });

  // Write CSV
  const headers = [
    'company_name', 'source_list', 'category', 'location', 'title',
    'job_type', 'career_level', 'min_experience', 'max_experience', 'sync_group',
    'application_url', 'career_page_url', 'employment_type', 'work_mode',
    'posted_at', 'expires_at', 'extraction_method', 'description_excerpt',
  ];
  const csvLines = [headers.join(',')];
  for (const j of uniqueJobs) {
    csvLines.push([
      j.companyName, j.sourceList, j.category, j.location, j.title,
      j.jobType, j.careerLevel, j.minExperience, j.maxExperience, j.syncGroup,
      j.applicationUrl, j.careerPageUrl, j.employmentType, j.workMode,
      j.postedAt, j.expiresAt, j.extractionMethod, j.description.slice(0, 300),
    ].map(csvEsc).join(','));
  }
  fs.writeFileSync(OUT_CSV, csvLines.join('\n'), 'utf8');

  // Insert into PostgreSQL Job Board (unless --dry-run)
  let dbInserted = 0;
  let dbSkippedDup = 0;
  let dbTotalActive = null;
  if (!DRY_RUN) {
    const { PrismaClient } = require(path.join(ROOT, 'node_modules', '@prisma', 'client'));
    const prisma = new PrismaClient();
    try {
      const source = await prisma.jobSource.upsert({
        where: { sourceType_name: { sourceType: 'MANUAL', name: 'Non-ATS Engineering Career Pages' } },
        update: { isActive: true },
        create: {
          name: 'Non-ATS Engineering Career Pages',
          sourceType: 'MANUAL',
          baseUrl: null,
          isActive: true,
          configuration: { policy: 'non-ats-only, engineering-only, internship-and-fresher-only' },
        },
      });
      const now = new Date();
      for (const j of uniqueJobs) {
        const postedDate = j.postedAt && !Number.isNaN(Date.parse(j.postedAt)) ? new Date(j.postedAt) : now;
        const expiresDate = j.expiresAt && !Number.isNaN(Date.parse(j.expiresAt)) ? new Date(j.expiresAt) : null;
        if (expiresDate && expiresDate.getTime() <= now.getTime()) continue; // skip already expired postings

        const existing = await prisma.job.findFirst({
          where: {
            OR: [
              { canonicalKey: j.canonicalKey },
              { applicationUrl: j.applicationUrl },
              { companyName: { equals: j.companyName, mode: 'insensitive' }, title: { equals: j.title, mode: 'insensitive' } },
            ],
          },
          select: { id: true },
        });
        if (existing) {
          dbSkippedDup++;
          continue;
        }
        await prisma.job.create({
          data: {
            sourceId: source.id,
            externalJobId: j.canonicalKey.slice(0, 180),
            companyName: j.companyName,
            title: j.title,
            description: j.description,
            location: j.location,
            employmentType: j.employmentType,
            jobType: j.jobType,
            careerLevel: j.careerLevel,
            minExperience: j.minExperience,
            maxExperience: j.maxExperience,
            fresherFriendly: j.fresherFriendly,
            workMode: j.workMode,
            applicationUrl: j.applicationUrl,
            postedAt: postedDate,
            expiresAt: expiresDate,
            isBoardActive: true,
            approvalStatus: 'APPROVED',
            syncGroup: j.syncGroup,
            canonicalKey: j.canonicalKey,
            atsPlatform: 'CUSTOM_CAREER_URL',
            companyType: j.sourceList === 'STARTUP' ? 'STARTUP' : 'MNC',
            applicationMode: 'EXTERNAL_PORTAL',
            linkStatus: 'OK',
            linkCheckedAt: now,
            metadata: {
              sourceList: j.sourceList,
              category: j.category,
              careerPageUrl: j.careerPageUrl,
              extractionMethod: j.extractionMethod,
            },
          },
        });
        dbInserted++;
      }
      dbTotalActive = await prisma.job.count({ where: { isBoardActive: true, approvalStatus: 'APPROVED' } });
    } finally {
      await prisma.$disconnect();
    }
  }

  const internCount = uniqueJobs.filter((j) => j.jobType === 'INTERNSHIP').length;
  const fresherCount = uniqueJobs.filter((j) => j.jobType !== 'INTERNSHIP').length;
  const summary = {
    runAt: new Date().toISOString(),
    dryRun: DRY_RUN,
    startupsLoaded: startupRows.length,
    mncsLoaded: mncRows.length,
    uniqueCombined: combined.length,
    skippedUpfrontAts: skippedUpfront.length,
    scrapedNonAts: slice.length,
    runtimeAtsSkipped: runtimeAtsSkipped.length,
    statusCounts,
    extractedUniqueJobs: uniqueJobs.length,
    internCount,
    fresherCount,
    dbInserted,
    dbSkippedDup,
    dbTotalActive,
    csvPath: OUT_CSV,
  };
  fs.writeFileSync(AUDIT_JSON, JSON.stringify({ ...summary, skippedUpfrontSample: skippedUpfront.slice(0, 30), runtimeAtsSkippedSample: runtimeAtsSkipped.slice(0, 50) }, null, 2));

  // Append/update Latest Verified Run Summary inside instructions MD
  const marker = '## 4. Latest Verified Run Summary';
  const md = fs.readFileSync(INSTRUCTIONS_MD, 'utf8');
  const idx = md.indexOf(marker);
  if (idx >= 0) {
    const newSection = [
      marker,
      '',
      `Last run: **${summary.runAt.slice(0, 10)}** (${DRY_RUN ? 'dry-run' : 'live DB import'})`,
      '',
      '| Metric | Count |',
      '| --- | ---: |',
      `| Startups loaded | ${summary.startupsLoaded} |`,
      `| MNCs loaded | ${summary.mncsLoaded} |`,
      `| Unique company career URLs | ${summary.uniqueCombined} |`,
      `| Skipped upfront (known ATS) | ${summary.skippedUpfrontAts} |`,
      `| Non-ATS websites scraped | ${summary.scrapedNonAts} |`,
      `| Skipped at runtime (ATS detected in redirect/HTML) | ${summary.runtimeAtsSkipped} |`,
      `| Verified engineering jobs saved to CSV | **${summary.extractedUniqueJobs}** |`,
      `| — Internships | ${summary.internCount} |`,
      `| — Fresher / Entry-Level Full-Time | ${summary.fresherCount} |`,
      `| Inserted into Job Board DB | ${summary.dbInserted} |`,
      `| Skipped as DB duplicates | ${summary.dbSkippedDup} |`,
      dbTotalActive !== null ? `| Total active approved jobs on Job Board | ${dbTotalActive} |` : null,
      '',
      'Status breakdown across scraped non-ATS sites:',
      ...Object.entries(statusCounts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `- \`${k}\`: ${v}`),
      '',
      '> Note: Many modern corporate/startup career pages are client-side JS SPAs or behind WAF/403 blocks — those are honestly skipped as `NO_STATIC_JOBS_DETECTED` or `BLOCKED_HTTP_403` without fabricating listings or bypassing bot protections.',
      '',
    ].filter((x) => x !== null).join('\n');
    fs.writeFileSync(INSTRUCTIONS_MD, md.slice(0, idx) + newSection, 'utf8');
  }

  console.log('SUMMARY:', JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
