/**
 * Runs INSIDE a job-board page (chrome.scripting.executeScript). It must be fully self-contained: no imports and no
 * references to anything outside the function body.
 *
 * What it does, in order:
 *  1. waits for the single-page app to render its listings,
 *  2. uses the page's own search box (many boards ignore ?q= in the URL),
 *  3. finds the job links by shape: the biggest group of repeated, similar links (e.g. /jobs/:x x30) is the listing,
 *     so no per-site selector list is needed,
 *  4. reads title / company / location / card text for each listing,
 *  5. when nothing is found, decides whether it is a real login wall, a bot check, or just an empty result.
 */

export interface PageRunOptions {
  /** Registry pattern for this board (used only if it matches at least 3 links). */
  jobLinkSource: string;
  limit: number;
  /** Role words from the query without level words: ["react", "native"]. */
  words: string[];
  /** Whether to type the query into the page's search box. */
  doSearch: boolean;
  /** Longest wait (ms) for results to appear. */
  waitMs: number;
}

export interface PageRunResult {
  jobs: Array<{ title: string; company: string; location: string; url: string; snippet: string }>;
  blocked: 'login' | 'bot' | null;
  searched: boolean;
  /** Short human-readable description of what the page looked like, shown when nothing was found. */
  diag: string;
}

export async function runInPage(o: PageRunOptions): Promise<PageRunResult> {
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const clean = (s?: string | null) => (s || '').replace(/\s+/g, ' ').trim();
  const isVisible = (el: Element) => {
    const h = el as HTMLElement;
    const r = h.getBoundingClientRect();
    const st = getComputedStyle(h);
    return r.width > 4 && r.height > 4 && st.visibility !== 'hidden' && st.display !== 'none';
  };

  // ---------- link shape ---------------------------------------------------------------------------------------------
  const STRUCT = new Set(['jobs', 'job', 'companies', 'company', 'remote-jobs', 'remote', 'position', 'positions', 'careers', 'career', 'roles', 'role', 'openings', 'opening', 'postings', 'posting', 'view', 'apply', 'l', 'r', 'listing', 'listings', 'vacancies', 'vacancy', 'startup', 'startups', 'works']);
  const JOBWORD = /(job|position|role|opening|career|posting|vacanc|listing|apply)/i;
  const shapeOf = (href: string): string => {
    try {
      const u = new URL(href, location.href);
      const segs = u.pathname.split('/').filter(Boolean).map((s) => (STRUCT.has(s.toLowerCase()) ? s.toLowerCase() : ':x'));
      return u.host + '/' + segs.join('/');
    } catch {
      return href;
    }
  };
  const inChrome = (el: Element) => !!el.closest('nav, header, footer, [role="navigation"], [role="banner"], [role="contentinfo"], aside');

  const anchors = () => Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]')).filter((a) => !a.href.startsWith('javascript') && !/^(mailto|tel):/.test(a.href));

  interface Group {
    shape: string;
    list: HTMLAnchorElement[];
    score: number;
  }
  const findGroups = (): Group[] => {
    const map = new Map<string, HTMLAnchorElement[]>();
    for (const a of anchors()) {
      if (inChrome(a) || !isVisible(a)) continue;
      const shape = shapeOf(a.href);
      // same-page anchors and the current page itself are never listings
      if (a.href.split('#')[0] === location.href.split('#')[0]) continue;
      if (!map.has(shape)) map.set(shape, []);
      map.get(shape)!.push(a);
    }
    const groups: Group[] = [];
    for (const [shape, list] of map) {
      const uniqueUrls = new Set(list.map((a) => a.href.split('#')[0]));
      if (uniqueUrls.size < 3) continue;
      const texts = list.map((a) => clean(a.textContent)).filter(Boolean);
      if (texts.length < 3) continue;
      const uniq = new Set(texts).size / texts.length;
      const avg = texts.reduce((s, t) => s + t.length, 0) / texts.length;
      let score = uniqueUrls.size * (JOBWORD.test(shape) ? 2 : 1) * Math.max(0.2, uniq);
      if (avg < 6 || avg > 400) score *= 0.3;
      if (!/:x/.test(shape)) score *= 0.2; // a fixed path (/jobs, /about) is a menu link, not a listing
      // A bare /:x (one slug at the root: /health-insurance, /canada) is a tag or category page, not a job.
      if (/^[^/]+\/:x$/.test(shape)) score *= 0.2;
      groups.push({ shape, list, score });
    }
    return groups.sort((a, b) => b.score - a.score);
  };
  const bestGroup = (): Group | null => {
    const gs = findGroups();
    // A registry pattern wins when it finds more links than the generic detector.
    try {
      const re = new RegExp(o.jobLinkSource, 'i');
      const reList = anchors().filter((a) => re.test(a.href) && isVisible(a) && !inChrome(a));
      // The board's own pattern is trusted as soon as it finds a few links; the generic detector is the fallback.
      if (reList.length >= 3) return { shape: 'registry', list: reList, score: reList.length };
    } catch {
      // invalid pattern: ignore
    }
    return gs.length && gs[0].score >= 3 ? gs[0] : null;
  };
  const signature = () => {
    const g = bestGroup();
    return g ? `${g.list.length}|${g.list.slice(0, 4).map((a) => a.href).join(',')}` : `0|${anchors().length}`;
  };

  // ---------- wait for results ---------------------------------------------------------------------------------------
  const waitForResults = async (maxMs: number, needChange?: string) => {
    const start = Date.now();
    let last = '';
    let stableSince = Date.now();
    while (Date.now() - start < maxMs) {
      const sig = signature();
      if (sig !== last) {
        last = sig;
        stableSince = Date.now();
      }
      const hasResults = !sig.startsWith('0|');
      const changed = needChange === undefined || sig !== needChange;
      if (hasResults && changed && Date.now() - stableSince > 1200) return;
      await sleep(400);
    }
  };

  // ---------- use the page's own search box ---------------------------------------------------------------------------
  let searched = false;
  const trySearch = async (): Promise<boolean> => {
    const query = o.words.join(' ').trim();
    if (!query) return false;
    const cands = Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type]), input[type="text"], input[type="search"], textarea, [role="searchbox"], [role="combobox"]')).filter(isVisible);
    let best: { el: HTMLInputElement | HTMLTextAreaElement; score: number } | null = null;
    for (const el of cands) {
      const text = [el.getAttribute('placeholder'), el.getAttribute('aria-label'), el.getAttribute('name'), el.id, el.getAttribute('type'), el.getAttribute('title'), el.getAttribute('data-testid')].join(' ').toLowerCase();
      if (/email|password|phone|city|location|where|zip|postal|company name|salary|first name|last name/.test(text)) continue;
      let score = 0;
      if (/search|keyword|find|job title|role|skill|describe|query|what/.test(text)) score += 5;
      if ((el.getAttribute('type') || '').toLowerCase() === 'search') score += 4;
      if (el.closest('form')?.querySelector('button[type="submit"], button')) score += 1;
      if (/location|remote/.test(text)) score -= 3;
      if (score >= 3 && (!best || score > best.score)) best = { el, score };
    }
    if (!best) return false;
    const el = best.el;
    if (clean((el as HTMLInputElement).value).toLowerCase() === query.toLowerCase()) return false; // URL already applied it
    const before = signature();
    el.focus();
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, query);
    else (el as HTMLInputElement).value = query;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(350);
    for (const type of ['keydown', 'keypress', 'keyup']) {
      el.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    }
    const form = el.closest('form');
    if (form && typeof form.requestSubmit === 'function') {
      try {
        form.requestSubmit();
      } catch {
        // some forms reject requestSubmit; the Enter key above is enough
      }
    }
    // a neighbouring "Search" button
    const scope = el.closest('form') || el.parentElement?.parentElement?.parentElement || document.body;
    const btn = Array.from(scope.querySelectorAll<HTMLElement>('button, [role="button"], input[type="submit"]')).find((b) => isVisible(b) && /search|find|go\b|submit/i.test(clean(b.textContent) + ' ' + (b.getAttribute('aria-label') || '') + ' ' + ((b as HTMLInputElement).value || '')));
    if (btn) btn.click();
    await sleep(900);
    await waitForResults(Math.min(9000, o.waitMs), before);
    return true;
  };

  // ---------- run ----------------------------------------------------------------------------------------------------
  await waitForResults(o.waitMs); // initial render
  if (o.doSearch) searched = await trySearch();

  // load lazy / infinite lists
  for (let i = 0; i < 4; i++) {
    window.scrollBy(0, Math.round(window.innerHeight * 0.9));
    await sleep(650);
  }
  window.scrollTo(0, 0);

  const jobs: PageRunResult['jobs'] = [];
  const seen = new Set<string>();
  const push = (title: string, company: string, loc: string, href: string, snippet: string) => {
    let url: string;
    try {
      url = new URL(href, location.href).toString().split('#')[0];
    } catch {
      return;
    }
    if (!title || title.length < 3 || title.length > 180 || seen.has(url)) return;
    seen.add(url);
    jobs.push({ title, company, location: loc, url, snippet });
  };

  // 1) schema.org JobPosting: the most stable data when a page has it
  document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
    try {
      const walk = (n: unknown) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) return n.forEach(walk);
        const x = n as Record<string, unknown>;
        if (x['@graph']) walk(x['@graph']);
        if (x.itemListElement) walk(x.itemListElement);
        if (x.item) walk(x.item);
        if (x['@type'] === 'JobPosting') {
          const org = x.hiringOrganization as { name?: string } | undefined;
          const jl = x.jobLocation as { address?: { addressLocality?: string; addressCountry?: unknown } } | Array<{ address?: { addressLocality?: string } }> | undefined;
          const addr = Array.isArray(jl) ? jl[0]?.address : jl?.address;
          push(String(x.title ?? ''), String(org?.name ?? ''), String(addr?.addressLocality ?? ''), String(x.url ?? ''), clean(String(x.description ?? '')).slice(0, 360));
        }
      };
      walk(JSON.parse(s.textContent || 'null'));
    } catch {
      // ignore malformed JSON-LD
    }
  });

  // 2) the listing group found by link shape
  const group = bestGroup();
  if (group) {
    const set = new Set<Element>(group.list);
    for (const a of group.list) {
      if (jobs.length >= o.limit) break;
      // climb to the card: the biggest ancestor that still contains only this one listing link
      let card: HTMLElement = a;
      for (let i = 0; i < 6 && card.parentElement && card.parentElement !== document.body; i++) {
        const parent = card.parentElement;
        let count = 0;
        for (const x of set) if (parent.contains(x)) count++;
        if (count !== 1) break;
        card = parent;
      }
      const lines = (card.innerText || a.innerText || '')
        .split('\n')
        .map((l) => clean(l))
        .filter((l) => l && l.length < 200);
      // Title: the line that contains the most query words (then the shortest); otherwise a heading; otherwise the link text.
      const heading = clean(card.querySelector('h1, h2, h3, h4, [class*="title" i], [class*="position" i]')?.textContent);
      const scoreLine = (l: string) => o.words.filter((w) => l.toLowerCase().includes(w.toLowerCase())).length;
      let title = '';
      const withWords = lines.filter((l) => l.length <= 110 && scoreLine(l) > 0).sort((x, y) => scoreLine(y) - scoreLine(x) || x.length - y.length);
      if (withWords.length) title = withWords[0];
      else title = heading && heading.length <= 140 ? heading : clean(a.textContent).split('  ')[0] || lines[0] || '';
      const companyEl = card.querySelector('[class*="company" i], [class*="employer" i], [class*="startup" i], [data-company], [itemprop="hiringOrganization"]');
      let company = clean(companyEl?.textContent);
      if (!company) company = lines.find((l) => l !== title && l.length <= 50 && !/[$€£₹]|\d+\s*(k|yr|year|day)/i.test(l)) || '';
      const loc = clean(card.querySelector('[class*="location" i], [itemprop="jobLocation"]')?.textContent) || lines.find((l) => /remote|hybrid|on-?site|anywhere|worldwide|, [A-Z]{2}\b|india|usa|united|europe|canada|germany|uk\b/i.test(l) && l !== title && l.length <= 60) || '';
      push(title, company, loc, a.href, clean(card.innerText).slice(0, 360));
    }
  }

  // ---------- diagnose an empty result ---------------------------------------------------------------------------------
  let blocked: PageRunResult['blocked'] = null;
  const groups = findGroups();
  const diag = `page "${clean(document.title).slice(0, 60)}" at ${location.pathname.slice(0, 50)}, ${anchors().length} links${groups[0] ? `, biggest link group ${groups[0].shape.replace(location.host, '')} x${groups[0].list.length}` : ', no repeated link group'}${searched ? ', search box used' : o.doSearch ? ', no search box found' : ''}`;
  if (jobs.length === 0) {
    const head = (document.title + ' ' + (document.body?.innerText || '').slice(0, 1200)).toLowerCase();
    const pwVisible = Array.from(document.querySelectorAll('input[type="password"]')).some(isVisible);
    const loginUrl = /(^|\/)(log-?in|sign-?in|sign-?up|session|auth|accounts\/login)(\/|$|\?)/i.test(location.pathname + location.search);
    if (/just a moment|verify you are (a )?human|are you a robot|press (&|and) hold|access denied|unusual traffic|attention required|checking your browser|captcha/.test(head)) blocked = 'bot';
    // A login wall is a login page or a password field, never just the word "log in" in a menu.
    else if (loginUrl || pwVisible || /(please )?(log|sign) in to (continue|view|see)|you must be (logged|signed) in|join to (view|continue)/.test(head)) blocked = 'login';
  }
  return { jobs, blocked, searched, diag };
}
