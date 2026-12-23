/**
 * Pulls recruiter-outreach context from the page the user is looking at:
 *  - LinkedIn hiring post (feed / permalink)  -> kind POST
 *  - LinkedIn job page or any JD page         -> kind JD
 *  - LinkedIn profile                         -> kind NONE (+ name/headline)
 * Selected text always wins, because LinkedIn's class names change often.
 */
export interface OutreachPageContext {
  kind: 'JD' | 'POST' | 'NONE';
  text: string;
  recruiterName?: string;
  company?: string;
  roleTitle?: string;
  linkedinUrl?: string;
  email?: string;
  sourceUrl: string;
  source: 'selection' | 'linkedin-post' | 'linkedin-job' | 'linkedin-profile' | 'page';
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
/** The server accepts 12,000 characters and picks the relevant lines itself. */
const MAX_TEXT = 11000;

const clean = (s: string | null | undefined) => (s || '').replace(/\s+/g, ' ').trim();
const cleanBlock = (s: string | null | undefined) =>
  (s || '')
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

function firstText(root: ParentNode, selectors: string[]): string {
  for (const sel of selectors) {
    const el = root.querySelector<HTMLElement>(sel);
    const t = clean(el?.innerText || el?.textContent);
    if (t) return t;
  }
  return '';
}

/** Like firstText, but keeps line breaks: headings and bullets are how the server finds the requirements. */
function firstBlock(root: ParentNode, selectors: string[]): string {
  for (const sel of selectors) {
    const el = root.querySelector<HTMLElement>(sel);
    const t = cleanBlock(el?.innerText || el?.textContent);
    if (t) return t;
  }
  return '';
}

/** "Senior Recruiter at Acme Corp | Hiring" -> "Acme Corp" */
export function companyFromHeadline(headline: string): string | undefined {
  const m = headline.match(/\bat\s+([^|•·,\n]+?)(?:\s*[|•·,\n]|$)/i) || headline.match(/@\s*([^|•·,\n]+)/);
  const company = clean(m?.[1]);
  return company || undefined;
}

export function firstEmail(text: string): string | undefined {
  const m = text.match(EMAIL_RE);
  return m ? m[0].toLowerCase() : undefined;
}

/** Strip LinkedIn tracking params and keep /in/<slug>. */
export function normalizeProfileUrl(href: string | null | undefined): string | undefined {
  if (!href) return undefined;
  try {
    const u = new URL(href, 'https://www.linkedin.com');
    const m = u.pathname.match(/^\/in\/[^/]+/);
    return m ? `https://www.linkedin.com${m[0]}` : undefined;
  } catch {
    return undefined;
  }
}

function pickPostContainer(doc: Document, pathname: string): HTMLElement | null {
  const selectors = [
    'div.feed-shared-update-v2',
    '[data-urn^="urn:li:activity"]',
    'article.main-feed-activity-card',
    'div.update-components-update-v2',
    'article',
  ];
  const all = selectors.flatMap((s) => Array.from(doc.querySelectorAll<HTMLElement>(s)));
  if (!all.length) return null;
  // Permalink pages show one post; in the feed prefer the one most in view.
  if (/^\/(feed\/update|posts)\//.test(pathname)) return all[0];
  const vh = (doc.defaultView?.innerHeight ?? 800) / 2;
  let best: HTMLElement | null = null;
  let bestDist = Infinity;
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.height < 40) continue;
    const dist = Math.abs(r.top + r.height / 2 - vh);
    if (dist < bestDist) {
      best = el;
      bestDist = dist;
    }
  }
  return best ?? all[0];
}

export function extractOutreachContext(doc: Document, loc: Pick<Location, 'href' | 'pathname' | 'hostname'>): OutreachPageContext {
  const sourceUrl = loc.href;
  const isLinkedIn = /(^|\.)linkedin\.com$/i.test(loc.hostname);
  const selection = cleanBlock(doc.defaultView?.getSelection?.()?.toString());

  const base: OutreachPageContext = { kind: 'NONE', text: '', sourceUrl, source: 'page' };

  if (isLinkedIn && /^\/in\//.test(loc.pathname)) {
    const name = firstText(doc, ['main h1', 'h1']);
    const headline = firstText(doc, ['main .text-body-medium', '.pv-text-details__left-panel .text-body-medium']);
    const about = firstText(doc, ['#about ~ div .inline-show-more-text', 'section[data-view-name="profile-card"] .display-flex.full-width span[aria-hidden="true"]']);
    return {
      ...base,
      kind: selection ? 'POST' : 'NONE',
      text: selection.slice(0, MAX_TEXT) || [headline, about].filter(Boolean).join('\n').slice(0, MAX_TEXT),
      recruiterName: name || undefined,
      company: companyFromHeadline(headline),
      linkedinUrl: normalizeProfileUrl(loc.href),
      email: firstEmail(selection || about),
      source: selection ? 'selection' : 'linkedin-profile',
    };
  }

  if (isLinkedIn && /^\/(feed|posts|company)\b|^\/search\/results\/content/.test(loc.pathname)) {
    const container = pickPostContainer(doc, loc.pathname);
    const author = container
      ? firstText(container, [
          '.update-components-actor__title span[aria-hidden="true"]',
          '.update-components-actor__name span[aria-hidden="true"]',
          '.update-components-actor__single-line-truncate span[aria-hidden="true"]',
          '.base-main-card__title',
        ])
      : '';
    const authorHeadline = container
      ? firstText(container, ['.update-components-actor__description span[aria-hidden="true"]', '.update-components-actor__description'])
      : '';
    const link = container?.querySelector<HTMLAnchorElement>('a[href*="/in/"]');
    const postText = selection
      ? selection
      : cleanBlock(
          container
            ? firstBlock(container, [
                '.update-components-text',
                '.feed-shared-update-v2__description',
                '.feed-shared-inline-show-more-text',
                '.attributed-text-segment-list__content',
              ]) || (container as HTMLElement).innerText
            : '',
        );
    return {
      ...base,
      kind: 'POST',
      text: postText.slice(0, MAX_TEXT),
      recruiterName: author || undefined,
      company: companyFromHeadline(authorHeadline),
      linkedinUrl: normalizeProfileUrl(link?.getAttribute('href')),
      email: firstEmail(postText),
      source: selection ? 'selection' : 'linkedin-post',
    };
  }

  if (isLinkedIn && /^\/jobs\//.test(loc.pathname)) {
    const description = selection || cleanBlock(
      firstBlock(doc, [
        '.jobs-description__content',
        '.jobs-box__html-content',
        '#job-details',
        '.show-more-less-html__markup',
        '.description__text',
      ]),
    );
    const title = firstText(doc, [
      '.job-details-jobs-unified-top-card__job-title',
      '.jobs-unified-top-card__job-title',
      '.top-card-layout__title',
      'h1',
    ]);
    const company = firstText(doc, [
      '.job-details-jobs-unified-top-card__company-name',
      '.jobs-unified-top-card__company-name',
      '.topcard__org-name-link',
      '.top-card-layout__card a[href*="/company/"]',
    ]);
    const poster = firstText(doc, [
      '.hirer-card__hirer-information a',
      '.jobs-poster__name',
      '.job-details-people-who-can-help__connections-card-title',
    ]);
    const posterLink = doc.querySelector<HTMLAnchorElement>('.hirer-card__hirer-information a[href*="/in/"], .jobs-poster a[href*="/in/"]');
    return {
      ...base,
      kind: 'JD',
      text: description.slice(0, MAX_TEXT),
      roleTitle: title || undefined,
      company: company || undefined,
      recruiterName: poster || undefined,
      linkedinUrl: normalizeProfileUrl(posterLink?.getAttribute('href')),
      email: firstEmail(description),
      source: selection ? 'selection' : 'linkedin-job',
    };
  }

  // Any other page (company career page, ATS job page, blog post with an email…)
  const og = doc.querySelector<HTMLMetaElement>('meta[property="og:site_name"]')?.content;
  const title = clean(doc.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content) || clean(doc.title);
  const body = selection || cleanBlock(doc.body?.innerText).slice(0, MAX_TEXT);
  return {
    ...base,
    kind: body ? 'JD' : 'NONE',
    text: body.slice(0, MAX_TEXT),
    roleTitle: title ? title.slice(0, 120) : undefined,
    company: og ? clean(og) : undefined,
    email: firstEmail(body),
    source: selection ? 'selection' : 'page',
  };
}
