import type {
  ATSAdapter,
  ATSPlatform,
  AutomationMode,
  CandidateProfileDto,
  FieldFillDetail,
  FillResult,
  FormField,
  FormFieldType,
  FormSchema,
  FormStatusResult,
  JobDetails,
  ResumeDto,
  StepAdvanceResult,
  SubmissionResult,
  TriggerActionResult,
  ValidationResult,
} from '@applypilot/shared-types';

import { isPresentDate, monthCandidates, monthName, toIsoDate, yearOf } from './dates';
import { type FieldResolution, createRowCounter, resolveField } from './form-answers';
import { countryInText, dialCodeOf, splitPhone, validateOption } from './options';

function escapeCssAttr(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

/** Tag check that also works for elements inside same-origin iframes, where `instanceof` does not. */
const isTag = <K extends keyof HTMLElementTagNameMap>(el: unknown, tag: K): el is HTMLElementTagNameMap[K] =>
  Boolean(el) && String((el as Element).tagName ?? '').toLowerCase() === tag;
const isInput = (el: unknown, type?: string): el is HTMLInputElement =>
  isTag(el, 'input') && (!type || (el.type || el.getAttribute?.('type') || 'text').toLowerCase() === type);

/** Text of a label without the text of controls placed inside it (a <select> in its label would add every option). */
function labelText(el: Element | null | undefined): string {
  if (!el) return '';
  let node: Element = el;
  if (el.querySelector?.('select, textarea, script, style')) {
    node = el.cloneNode(true) as Element;
    node.querySelectorAll('select, textarea, script, style').forEach((n) => n.remove());
  }
  return (node.textContent || '').replace(/\s+/g, ' ').trim();
}

/** Text-like inputs that are not rendered: templates, captcha fields and spam traps. They are not for the user, so not for us. */
export function isUnseenTextControl(el: Element): boolean {
  if (!isTag(el, 'textarea') && !(isTag(el, 'input') && !/^(radio|checkbox|file)$/.test((el.getAttribute('type') || '').toLowerCase()))) return false;
  return typeof el.checkVisibility === 'function' && !el.checkVisibility({ visibilityProperty: true });
}

function getRadioOptionLabel(radio: HTMLInputElement, doc: Document): string {
  const id = radio.getAttribute('id');
  if (id) {
    const explicit = doc.querySelector(`label[for="${escapeCssAttr(id)}"]`);
    if (explicit?.textContent?.trim()) return explicit.textContent.trim();
  }
  const parentLabel = radio.closest('label');
  if (parentLabel?.textContent?.trim()) return parentLabel.textContent.trim();
  const siblingLabel = radio.parentElement?.querySelector('label');
  if (siblingLabel?.textContent?.trim()) return siblingLabel.textContent.trim();
  return radio.getAttribute('aria-label')?.trim() || radio.value?.trim() || '';
}

export function extractRadioGroupInfo(
  radio: HTMLInputElement,
  doc: Document,
  scopeRoot: Element,
): { groupKey: string; label: string; options: string[]; radios: HTMLInputElement[] } {
  const name = radio.getAttribute('name');
  const fieldset = radio.closest('fieldset, [role="radiogroup"], .fb-dash-form-element');
  const rawRadios = name
    ? Array.from(scopeRoot.querySelectorAll(`input[type="radio"][name="${escapeCssAttr(name)}"]`))
    : fieldset
      ? Array.from(fieldset.querySelectorAll('input[type="radio"]'))
      : [radio];
  const radios = rawRadios.filter((r): r is HTMLInputElement => isInput(r));
  const options = radios.map((r) => getRadioOptionLabel(r, doc)).filter(Boolean);

  let questionLabel = '';
  if (fieldset) {
    const titleEl = fieldset.querySelector(
      'legend, [data-test-form-builder-radio-button-form-component__title], .fb-dash-form-element__label, [aria-hidden="true"]',
    );
    questionLabel = titleEl?.textContent?.replace(/\s+/g, ' ').trim() || '';
  }
  if (!questionLabel && fieldset) {
    questionLabel = resolveElementLabel(fieldset, doc);
    if (questionLabel === 'Unnamed Field') questionLabel = '';
  }
  if (!questionLabel) {
    // No fieldset: the question is the text around the group that is not one of the options.
    let node: Element | null = radio.parentElement;
    for (let depth = 0; node && node !== scopeRoot && depth < 6 && !questionLabel; depth += 1, node = node.parentElement) {
      if (!radios.every((r) => node!.contains?.(r))) continue;
      let text = labelText(node);
      for (const o of [...options].sort((a, b) => b.length - a.length)) text = text.replace(o, ' ');
      text = text.replace(/\s+/g, ' ').trim();
      if (text.length > 2) questionLabel = text.slice(0, 300);
    }
  }
  if (!questionLabel) {
    questionLabel = resolveElementLabel(radio, doc);
  }
  const groupKey = name || `radio-${radios[0]?.id || questionLabel.slice(0, 32)}`;
  return {
    groupKey,
    label: questionLabel.replace(/\s*\*\s*$/, '').trim() || 'Radio Selection',
    options,
    radios,
  };
}
/**
 * Queries first matching element across light DOM, open shadowRoots, and same-origin iframes.
 */
export function querySelectorDeep(root: Document | Element | ShadowRoot, selector: string): Element | null {
  const direct = root.querySelector(selector);
  if (direct) return direct;

  const all = Array.from(root.querySelectorAll('*'));
  for (const el of all) {
    if ((el as HTMLElement).shadowRoot) {
      const hit = querySelectorDeep((el as HTMLElement).shadowRoot!, selector);
      if (hit) return hit;
    }
    if (el.tagName === 'IFRAME') {
      try {
        const subDoc = (el as HTMLIFrameElement).contentDocument;
        if (subDoc) {
          const hit = querySelectorDeep(subDoc, selector);
          if (hit) return hit;
        }
      } catch {
        // Cross-origin iframe
      }
    }
  }
  return null;
}

/**
 * Collects matching elements across light DOM, open shadowRoots, and same-origin iframes.
 */
export function querySelectorAllDeep(root: Document | Element | ShadowRoot, selector: string): Element[] {
  const results: Element[] = Array.from(root.querySelectorAll(selector));
  const all = Array.from(root.querySelectorAll('*'));
  for (const el of all) {
    if ((el as HTMLElement).shadowRoot) {
      results.push(...querySelectorAllDeep((el as HTMLElement).shadowRoot!, selector));
    }
    if (el.tagName === 'IFRAME') {
      try {
        const subDoc = (el as HTMLIFrameElement).contentDocument;
        if (subDoc) {
          results.push(...querySelectorAllDeep(subDoc, selector));
        }
      } catch {
        // Cross-origin iframe
      }
    }
  }
  return results;
}

/**
 * Resolves accessible/semantic label text for an input element without relying on brittle CSS classes.
 */
export function resolveElementLabel(el: Element, doc: Document): string {
  const root = (el.ownerDocument as Document | undefined) ?? doc;
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  if (ariaLabel && !/^(select|choose|search)( an? option)?\W*$/i.test(ariaLabel)) return ariaLabel;

  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => labelText(root.getElementById(id)))
      .filter(Boolean)
      .join(' ');
    if (text) return text;
  }

  const id = el.getAttribute('id');
  if (id) {
    const text = labelText(root.querySelector(`label[for="${escapeCssAttr(id)}"]`));
    if (text) return text;
  }

  const wrapped = labelText(el.closest('label'));
  if (wrapped) return wrapped;

  // A label next to the control, not tied to it: only trusted while the wrapper holds this one control.
  let node = el.parentElement;
  for (let depth = 0; node && depth < 4; depth += 1, node = node.parentElement) {
    if (typeof node.querySelectorAll !== 'function') break;
    if (node.querySelectorAll('input:not([type="hidden"]), textarea, select').length > 1) break;
    const near = labelText(node.querySelector('label, legend, [class*="label" i]'));
    if (near && near.length <= 400) return near;
  }

  const placeholder = el.getAttribute('placeholder');
  if (placeholder?.trim()) return placeholder.trim();

  const name = el.getAttribute('name');
  if (name?.trim()) return name.trim();

  return ariaLabel || 'Unnamed Field';
}

const INTERN_TOKEN_REGEX = /(?:^|[^a-z])intern(?:ships?|s)?(?:$|[^a-z])/i;

/**
 * Counts verified internships from CandidateProfile.experiences (employmentType or designation),
 * falling back to resumeText experience headers only when experiences array is empty.
 */
export function countInternships(
  profile?: CandidateProfileDto | null,
  resumeText?: string | null,
): number {
  const experiences = profile?.experiences ?? [];
  if (experiences.length > 0) {
    return experiences.filter(
      (exp) =>
        INTERN_TOKEN_REGEX.test(exp.employmentType || '') ||
        INTERN_TOKEN_REGEX.test(exp.designation || ''),
    ).length;
  }

  if (!resumeText?.trim()) return 0;

  const lines = resumeText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  let matches = 0;
  for (const line of lines) {
    if (line.length > 140) continue;
    if (!INTERN_TOKEN_REGEX.test(line)) continue;
    if (/\b(seeking|looking for|aspiring|objective|summary|open to)\b/i.test(line)) continue;
    if (/\b(20\d{2}|19\d{2}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|present)\b|\||@|\s-\s|\s–\s/i.test(line)) {
      matches += 1;
    }
  }
  return matches;
}

/**
 * Identifies form questions asking for internship count or prior internship experience.
 */
export function isInternshipCountQuestion(text: string): boolean {
  const lower = (text || '').toLowerCase();
  if (!INTERN_TOKEN_REGEX.test(lower)) return false;
  if (/\b(why|describe|explain|tell us|cover letter|motivation|salary|stipend|location)\b/i.test(lower)) {
    return false;
  }
  if (/\bmonths?\b/i.test(lower)) return false;
  return /(count|number|how\s*many|total|no\.?\s*of|completed|previous|prior|done|experience|any\s+intern)/i.test(
    lower,
  );
}

export type FormSection = 'experience' | 'education';

const EXPERIENCE_HEADING = /(work\s*experience|employment|work\s*history|professional\s*experience|job\s*history|internship|experience)/i;
const EDUCATION_HEADING = /(education|academic|qualification|schooling)/i;
const OTHER_HEADING = /(contact|personal|about\s*you|questions?|additional|skills?|links?|documents?|resume|cover|eeo|diversity|demographic|consent|privacy|review|submit)/i;

function classifySection(text: string): FormSection | undefined {
  const t = (text || '').toLowerCase();
  if (EDUCATION_HEADING.test(t) && !/experience/.test(t)) return 'education';
  if (EXPERIENCE_HEADING.test(t)) return 'experience';
  if (EDUCATION_HEADING.test(t)) return 'education';
  return undefined;
}

/**
 * Which resume section a form control belongs to ("Work Experience" vs "Education"), from the control's own
 * ids / automation ids, its ancestors, or the closest heading above it. Date, company and title fields mean
 * different things in each, so this decides which part of the profile fills them.
 */
export function detectFormSection(el: Element): FormSection | undefined {
  try {
    return detectFormSectionUnsafe(el);
  } catch {
    return undefined; // an odd DOM node must never break form detection
  }
}

function detectFormSectionUnsafe(el: Element): FormSection | undefined {
  const attrs = (n: Element) =>
    typeof n.getAttribute === 'function'
      ? [n.getAttribute('id'), n.getAttribute('name'), n.getAttribute('data-automation-id'), n.getAttribute('data-testid'), n.getAttribute('aria-label')]
          .filter(Boolean)
          .join(' ')
      : '';
  let node: Element | null = el;
  for (let depth = 0; node && depth < 10; depth += 1, node = node.parentElement) {
    const hit = classifySection(attrs(node).replace(/years?[_\s-]*(of[_\s-]*)?experience/gi, ''));
    if (hit) return hit;
  }
  const root = el.closest('form, main') ?? el.ownerDocument?.body;
  if (!root) return undefined;
  const headings = Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6, legend, [role="heading"]')).filter(
    (h) => !h.contains(el) && Boolean(h.compareDocumentPosition(el) & 4 /* el follows h */),
  );
  for (const h of headings.slice(-4).reverse()) {
    const text = (h.textContent || '').replace(/\s+/g, ' ').trim();
    const hit = classifySection(text);
    if (hit) return hit;
    if (OTHER_HEADING.test(text)) return undefined;
  }
  return undefined;
}

/** Contact details of somebody else (parent, referee, emergency contact) or a second phone / email we do not have. */
export function isThirdPartyField(text: string): boolean {
  const t = (text || '').toLowerCase();
  if (/\bwhats\s?app\b.*\b(number|no|phone)\b/.test(t)) return true;
  return (
    /\b(father|mother|parent|guardian|spouse|husband|wife|sibling|emergency|nominee|referee|references?|alternat(?:e|ive)|secondary|manager|supervisor|recruiter|referrer|hr)\b/.test(t) &&
    /\b(name|phone|mobile|email|e-mail|contact|number|occupation|relation(?:ship)?|designation|company)\b/.test(t)
  );
}

// A sentence that asks something. "City" is a field; "Are you open to moving to another city?" is a question that
// only happens to contain the word.
const ASKS =
  /^(why|how|when|where|who|which|describe|explain|tell|share|list|rate|do|does|did|are|is|have|has|had|can|could|will|would|should|were|was|if|i|we|please|by|send|subscribe|receive|briefly)\b/;
const LABEL_PREFIX = /^(please |kindly )?(what(?:'s| is| are)|which is|enter|provide|mention|specify|select|choose|add|fill in|type)\s+(in )?(your |the |an? )?/;

/** The few things a full question can be about that have one saved answer. */
function questionKey(text: string, original: string): string | undefined {
  if (/\b(hispanic|latino)\b/.test(text)) return 'eeoHispanic';
  if (/\b(veteran|military service)\b/.test(text)) return 'eeoVeteran';
  if (/\barmed forces\b/.test(text)) return 'eeoArmedForces';
  if (/\bdisab(ility|led|ilities)\b/.test(text)) return 'eeoDisability';
  if (/\b(lgbt\w*|sexual orientation|transgender)\b/.test(text)) return 'eeoLgbt';
  if (/\b(race|ethnicity)\b/.test(text)) return 'eeoEthnicity';
  // "Can you work without sponsorship?" is the opposite question; the form-answers resolver handles it.
  if (/\b(without|no)\b[^?]*\bsponsor/.test(text)) return undefined;
  if (/sponsor/.test(text)) return 'sponsorship';
  if (/(work\s*auth|authori[sz]ed|eligible to work|legally.*work|right to work)/.test(text)) {
    const country = countryInText(original);
    return country === 'united states' ? 'workAuthUS' : country === 'canada' ? 'workAuthCanada' : country ? undefined : 'workAuth';
  }
  if (/how did you (hear|find|come to know|learn)|hear about (us|this)/.test(text)) return 'defaultSource';
  if (isInternshipCountQuestion(text)) return 'internshipCount';
  return undefined;
}

const PLACEHOLDER_VALUES = /^(company|extracted from resume|not specified)$/i;

export function inferSemanticKey(label: string, name: string, type: string, section?: FormSection): string | undefined {
  const combined = `${label} ${name}`.toLowerCase();
  const rowLabel = label.trim().toLowerCase();
  // "Why did you leave this role?" inside a work-history row is a question, not the job title.
  if (section && !(ASKS.test(rowLabel) && !/^(describe|list|please|briefly|i|if)\b/.test(rowLabel))) {
    const p = section;
    const mo = /month/.test(combined);
    const yr = /year/.test(combined);
    const dt = /date|mm\/yyyy|mm\/yy/.test(combined);
    const startish = /\b(start|from|begin|began|joined|joining)\b|start[_-]|from[_-]/.test(combined);
    const endish = /\b(end|until|finish|finished|graduation|graduat\w*|leaving|completion|to)\b|end[_-]|to[_-]/.test(combined);
    if (p === 'experience' && type === 'checkbox' && /currently|present|current\s+(role|job|position)|still/.test(combined)) {
      return 'experienceCurrent';
    }
    if ((mo || yr || dt) && (startish || endish)) {
      const isEnd = endish && (!startish || /\b(end|until|graduat\w*)\b|end[_-]/.test(combined));
      const part = mo && !yr ? 'Month' : yr && !mo ? 'Year' : 'Date';
      return `${p}${isEnd ? 'End' : 'Start'}${part}`;
    }
    if (p === 'experience') {
      if (/company|employer|organi[sz]ation|firm/.test(combined)) return 'experienceCompany';
      if (/job\s*title|title|role|position|designation/.test(combined)) return 'experienceTitle';
      if (/description|responsibilit|duties|achievement|summary/.test(combined)) return 'experienceDescription';
      if (/location|city/.test(combined)) return 'experienceLocation';
    }
  }
  if (combined.includes('cover letter') || combined.includes('cover_letter') || /\b(covering letter|cover note|motivation letter|letter of (interest|motivation))\b/.test(combined)) return 'coverLetter';
  if (type === 'file') {
    const nonResume =
      /\b(photo|picture|headshot|avatar|selfie|signature|sign\b|id\s*proof|aadhaar|aadhar|pan\s*card|\bpan\b|passport|voter|driver|licen[cs]e|marksheet|mark\s*sheet|transcript|certificate|degree|diploma|offer\s*letter|salary\s*slip|payslip|pay\s*slip|bank|cheque|passbook|video|audio|recording|intro\s*video|screenshot|receipt|invoice|noc|additional\s*documents?|other\s*documents?|supporting\s*documents?|extra\s*attachment|optional\s*attachment)\b/.test(
        combined,
      );
    if (nonResume) return undefined;
    if (/\b(resume|cv|curriculum\s*vitae|biodata|bio[\s-]*data|profile\s*pdf)\b/.test(combined)) return 'resume';
    return 'resume';
  }

  const plain = label
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[*?:]+\s*$/g, '')
    .trim()
    .replace(LABEL_PREFIX, '')
    .replace(/^your\s+/, '');
  if (ASKS.test(plain) || plain.split(' ').length > 9) return questionKey(plain, label);
  if (type === 'textarea') {
    if (/\b(street|mailing address|home address|current address)\b|^address\b/.test(plain)) return 'streetAddress';
    if (/^(key |technical |top |primary )?skills?$/.test(plain)) return 'skills';
    return undefined;
  }
  if (isThirdPartyField(plain)) return undefined;

  if (/\bresume\s*(headline|title)|profile headline/.test(combined)) return 'headline';
  if (/\b(resume|cv)\b/.test(combined)) return 'resume';
  if (/middle[\s_-]?name/.test(combined)) return 'middleName';
  if (/preferred[\s_-]?name|nickname|known as/.test(combined)) return 'preferredName';
  if (/(first|given)[\s_-]?name|\bforename\b/.test(combined)) return 'firstName';
  if (/(last|family)[\s_-]?name|\bsurname\b/.test(combined)) return 'lastName';
  if (/\busername\b|user[_-]?name/.test(combined)) return 'username';
  if (/(full|legal)[\s_-]?name/.test(combined) || /^((candidate|applicant)('s)? )?(complete )?name(\s*[(/-].*|\s+as (per|on|in)\b.*)?$/.test(plain)) return 'fullName';
  if (/\b(birthday|birth\s*date|date of birth|dob)\b/.test(combined)) return 'birthday';
  if (/\be-mail\b/.test(combined) || combined.includes('email')) return 'email';
  if (
    /\b(isd|dial(ling)?|std)[\s_-]?code\b/.test(combined) ||
    (combined.includes('country') && (combined.includes('code') || combined.includes('phone') || combined.includes('dial'))) ||
    combined.includes('dial_code')
  ) {
    return 'phoneCountryCode';
  }
  if (/(phone|mobile|device)\s*type|phone[_-]?type/.test(combined)) return 'phoneType';
  if (/phone|mobile|\bcontact\s*(no|number)\b|\bcell\b/.test(combined)) return 'phone';
  if (combined.includes('linkedin')) return 'linkedinUrl';
  if (combined.includes('github')) return 'githubUrl';
  if (/\b(twitter|x\.com|x profile|x handle)\b/.test(combined)) return 'twitterUrl';
  if (combined.includes('behance')) return 'behanceUrl';
  if (combined.includes('dribbble')) return 'dribbbleUrl';
  if (/additional website|other website|second website|website 2|other link/.test(combined)) return 'otherWebsites';
  if ((combined.includes('portfolio') || combined.includes('website')) && !/\b(company|employer|college|university)\b/.test(plain)) return 'portfolioUrl';
  if (/\bpermanent\b/.test(plain)) return undefined; // only one (current) address is saved
  if (/\b(postal|zip\s*code|zip|pin\s*code|pincode)\b/.test(combined)) return 'postalCode';
  if (/\b(street|address line|mailing address|home address|current address)\b|^address\b/.test(plain)) {
    return /\b(line\s*[2-9]|apt|apartment|landmark)\b/.test(plain) ? undefined : 'streetAddress';
  }
  if (/\b(preferred|desired|job|work|interview|exam|test)\b.*\b(location|city|cities|centre|center)\b/.test(plain)) {
    return /\b(preferred|desired)\b/.test(plain) ? 'preferredLocations' : undefined;
  }
  if (/\b(college|university|school|institute|company|employer)\b.*\b(location|city|state|country|address)\b/.test(plain)) return undefined;
  if (/\b(state|province|region)\b/.test(plain) && !plain.includes('united states')) return 'state';
  if (/\bcity\b/.test(plain)) return 'city';
  if (/\bcountry\b/.test(plain)) return 'country';
  if (/highest\s*(level of\s*)?(degree|education|qualification)/.test(combined)) return 'highestDegree';
  const schoolLevel = /\b(10th|12th|x|xii|ssc|hsc|high school|secondary|diploma)\b/.test(plain);
  if (!schoolLevel && /graduation\s*date|expected\s*graduation|grad\s*date/.test(combined)) return 'graduationDate';
  if (/\b(hispanic|latino)\b/.test(combined)) return 'eeoHispanic';
  if (/\b(veteran|military service)\b/.test(combined)) return 'eeoVeteran';
  if (/\barmed forces\b/.test(combined)) return 'eeoArmedForces';
  if (/\bdisabilit/.test(combined)) return 'eeoDisability';
  if (/\b(lgbt\w*|sexual orientation|transgender)\b/.test(combined)) return 'eeoLgbt';
  if (/\b(race|ethnic|ethnicity)\b/.test(combined)) return 'eeoEthnicity';
  if (/\b(gender|sex)\b/.test(combined) && !combined.includes('sexual')) return 'eeoGender';
  const screening = questionKey(plain, label);
  if (screening) return screening;
  if (/sponsor|authori[sz]/.test(plain)) return undefined;
  if (/\breferred\s*by\b|\b(name of|employee) referr(er|al)\b|\breferrer\b/.test(plain) && !/\b(id|code|number|email|phone)\b/.test(plain)) return 'referredBy';
  if (/application source|(?<!open )\bsource\b/.test(combined)) return 'defaultSource';
  if (/\b(today'?s?\s*date|current\s*date|date\s*signed|signature\s*date)\b/.test(combined)) return 'currentDate';
  if (/^(spoken |known )?languages?\b(?! proficiency)/.test(plain) && !/\b(programming|coding|scripting)\b/.test(plain)) return 'languages';
  if (/^((key|technical|top|primary|core|it|professional|relevant) )*(skills?|skill ?set)( set)?(\s*[(,/-].*)?$/.test(plain)) return 'skills';
  if (!schoolLevel) {
    if (/\b(roll|registration|enrol?lment|id|email|phone)\b/.test(plain) && /college|university|school/.test(plain)) return undefined;
    if (/school|university|college|\binstitut(e|ion)\b/.test(combined)) return 'educationSchool';
    if (combined.includes('degree')) return 'educationDegree';
    if (/discipline|\bmajor\b|field[ _]of[ _]study/.test(combined)) return 'educationFieldOfStudy';
    if ((combined.includes('start') && combined.includes('month')) || combined.includes('start_month')) return 'educationStartMonth';
    if ((combined.includes('start') && combined.includes('year')) || combined.includes('start_year')) return 'educationStartYear';
    if (((combined.includes('end') || combined.includes('grad')) && combined.includes('month')) || combined.includes('end_month')) return 'educationEndMonth';
    if (((/\bend\b/.test(combined) || combined.includes('grad')) && combined.includes('year')) || combined.includes('end_year')) return 'educationEndYear';
  }
  if (/\blocation\b/.test(plain)) return 'location';
  const past = /\b(last|previous|recent|former|past)\b/.test(plain);
  if (/^((current|present|last|previous|most recent|latest|or|and|\/)\s*)*(company|employer|organi[sz]ation)( name)?$/.test(plain)) return past ? 'latestCompany' : 'currentCompany';
  if (/\b(job title|designation)\b|^(current|present) (title|role|position|job)$|^title$/.test(plain) && !(type === 'select' && plain === 'title')) {
    return past && !/current|present/.test(plain) ? undefined : 'currentDesignation';
  }
  if (/\b(salary|compensation|ctc)\b/.test(plain)) {
    return /\b(current|present|existing|last|previous|fixed|variable|monthly|hourly)\b/.test(plain) ? undefined : 'expectedSalary';
  }
  if (/\bnotice\b/.test(plain) && !/\bserving\b/.test(plain)) return 'noticePeriod';
  if (
    !INTERN_TOKEN_REGEX.test(combined) &&
    /^((total|overall|work|working|professional|full[- ]?time|industry|years?|yrs?|months?|of|in|experience|\(|\))[\s)]*)+$/.test(plain) &&
    /\bexperience\b/.test(plain)
  ) {
    return 'experienceYears';
  }
  return undefined;
}

/**
 * `index` is which repeated block of the form this field is in (1st, 2nd... "Work Experience" entry), so the
 * 2nd block gets the 2nd job and the 2nd school instead of repeating the first.
 */
export function isAutofillFieldEnabled(
  semanticKey: string | undefined,
  profile: CandidateProfileDto,
): boolean {
  if (!semanticKey) return true;
  const disabledList = profile.preferences?.autofillDisabledFields;
  if (!Array.isArray(disabledList) || disabledList.length === 0) return true;
  const disabled = new Set(disabledList);
  if (disabled.has(semanticKey)) return false;
  if (
    semanticKey.startsWith('education') &&
    disabled.has('education')
  ) {
    return false;
  }
  if (
    semanticKey.startsWith('experience') &&
    semanticKey !== 'experienceCurrent' &&
    disabled.has('experience')
  ) {
    return false;
  }
  return true;
}

export function mapSemanticValue(
  semanticKey: string | undefined,
  profile: CandidateProfileDto,
  index = 0,
): string | undefined {
  if (!semanticKey) return undefined;
  if (!isAutofillFieldEnabled(semanticKey, profile)) return undefined;
  const parts = (profile.fullName || '').trim().split(/\s+/);
  const prefs = profile.preferences ?? {};
  const personal = prefs.personal ?? {};
  const address = prefs.address ?? {};
  const eeo = prefs.eeo ?? {};
  const screening = prefs.screening ?? {};
  const links = prefs.links ?? {};
  const other = prefs.other ?? {};
  const locTokens = (profile.location || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const edu = profile.educations?.[index];
  const primaryEdu = profile.educations?.[0];
  const exp = profile.experiences?.[index];
  const expEndsPresent = Boolean(exp && (exp.isCurrent || isPresentDate(exp.endDate)));
  const usable = (v?: string | null) => (v && !PLACEHOLDER_VALUES.test(v.trim()) ? v.trim() : undefined);
  const ynText = (v?: 'yes' | 'no' | 'decline') =>
    v === 'yes' ? 'Yes' : v === 'no' ? 'No' : v === 'decline' ? 'Prefer not to say' : undefined;
  switch (semanticKey) {
    case 'firstName':
      return parts[0] || undefined;
    case 'lastName': {
      const rest = parts.slice(1).join(' ');
      const middle = personal.middleName?.trim();
      // "Arjun Kumar Rao" with middle name "Kumar": the last name is "Rao".
      return (middle && rest.toLowerCase().startsWith(`${middle.toLowerCase()} `) ? rest.slice(middle.length + 1) : rest) || undefined;
    }
    case 'middleName':
      return personal.middleName?.trim() || undefined;
    case 'preferredName':
      return personal.preferredName?.trim() || parts[0] || undefined;
    case 'fullName':
      return profile.fullName || undefined;
    case 'username':
      return personal.username?.trim() || undefined;
    case 'birthday':
      return personal.birthday?.trim() || undefined;
    case 'email':
      return profile.email || undefined;
    case 'phoneType':
      return personal.phoneType?.trim() || undefined;
    case 'phoneCountryCode': {
      const { dial } = splitPhone(profile.phone);
      if (dial) return dial;
      const country = address.country?.trim() || locTokens[locTokens.length - 1];
      return dialCodeOf(country) ?? country ?? undefined;
    }
    case 'phone':
      return profile.phone || undefined;
    case 'linkedinUrl':
      return profile.linkedinUrl || undefined;
    case 'githubUrl':
      return profile.githubUrl || undefined;
    case 'portfolioUrl':
      return profile.portfolioUrl || undefined;
    case 'twitterUrl':
      return links.twitterUrl?.trim() || undefined;
    case 'behanceUrl':
      return links.behanceUrl?.trim() || undefined;
    case 'dribbbleUrl':
      return links.dribbbleUrl?.trim() || undefined;
    case 'otherWebsites':
      return links.otherWebsites?.length ? links.otherWebsites.join(', ') : undefined;
    case 'streetAddress':
      return address.streetAddress?.trim() || undefined;
    case 'city':
      return address.city?.trim() || locTokens[0] || undefined;
    case 'state':
      return address.state?.trim() || (locTokens.length >= 3 ? locTokens[1] : undefined);
    case 'country':
      return address.country?.trim() || (locTokens.length >= 2 ? locTokens[locTokens.length - 1] : undefined);
    case 'postalCode':
      return address.postalCode?.trim() || undefined;
    case 'location':
      return (
        profile.location ||
        [address.city, address.state, address.country].filter(Boolean).join(', ') ||
        undefined
      );
    case 'preferredLocations':
      return prefs.preferredJobLocations?.length ? prefs.preferredJobLocations.join(', ') : undefined;
    case 'headline':
      return prefs.writing?.headline?.trim() || undefined;
    case 'highestDegree':
      return primaryEdu?.degree || undefined;
    case 'graduationDate':
      return primaryEdu?.endDate || undefined;
    case 'eeoGender':
      return screening.eeoDefault === 'answer' ? eeo.gender?.trim() || undefined : 'Prefer not to say';
    case 'eeoEthnicity':
      return screening.eeoDefault === 'answer' ? eeo.ethnicity?.trim() || undefined : 'Prefer not to say';
    case 'eeoHispanic':
      return screening.eeoDefault === 'answer' ? ynText(eeo.hispanic) : 'Prefer not to say';
    case 'eeoVeteran':
      return screening.eeoDefault === 'answer' ? eeo.veteranStatus?.trim() || undefined : 'Prefer not to say';
    case 'eeoArmedForces':
      return screening.eeoDefault === 'answer' ? eeo.armedForces?.trim() || undefined : 'Prefer not to say';
    case 'eeoDisability':
      return screening.eeoDefault === 'answer' ? eeo.disability?.trim() || undefined : 'Prefer not to say';
    case 'eeoLgbt':
      return screening.eeoDefault === 'answer' ? eeo.lgbt?.trim() || undefined : 'Prefer not to say';
    case 'workAuth':
      return ynText(screening.authorizedToWork) || prefs.workAuthorization?.trim() || undefined;
    case 'workAuthUS':
      return ynText(screening.authorizedToWorkUS);
    case 'workAuthCanada':
      return ynText(screening.authorizedToWorkCanada);
    case 'sponsorship':
      return ynText(screening.requiresSponsorship);
    case 'skills':
      return profile.skills?.length ? profile.skills.map((s) => s.name).join(', ') : undefined;
    case 'languages':
      return other.languages?.length ? other.languages.join(', ') : undefined;
    case 'defaultSource':
      return other.defaultSource?.trim() || undefined;
    case 'referredBy':
      return other.referredBy?.trim() || undefined;
    case 'currentDate':
      return toIsoDate(new Date());
    case 'currentDesignation':
      return profile.currentDesignation || undefined;
    case 'expectedSalary':
      return profile.expectedSalary || undefined;
    case 'noticePeriod':
      return profile.noticePeriod || undefined;
    case 'experienceYears':
      return profile.experienceYears !== null && profile.experienceYears !== undefined
        ? String(profile.experienceYears)
        : undefined;
    case 'internshipCount':
      return Array.isArray(profile.experiences)
        ? String(countInternships(profile))
        : undefined;
    case 'educationSchool':
      return edu?.institution || undefined;
    case 'educationDegree':
      return edu?.degree || undefined;
    case 'educationFieldOfStudy':
      return edu?.fieldOfStudy || undefined;
    case 'educationStartMonth':
      return monthName(edu?.startDate);
    case 'educationStartYear':
      return yearOf(edu?.startDate);
    case 'educationEndMonth':
      return isPresentDate(edu?.endDate) ? undefined : monthName(edu?.endDate);
    case 'educationEndYear':
      return isPresentDate(edu?.endDate) ? undefined : yearOf(edu?.endDate);
    case 'educationStartDate':
      return edu?.startDate || undefined;
    case 'educationEndDate':
      return edu?.endDate || undefined;
    case 'currentCompany': {
      const cur =
        profile.experiences?.find((e) => e.isCurrent || isPresentDate(e.endDate)) ?? profile.experiences?.find((e) => !e.endDate);
      return usable(cur?.company);
    }
    case 'latestCompany':
      return usable((profile.experiences?.find((e) => e.isCurrent) ?? profile.experiences?.[0])?.company);
    case 'experienceCompany':
      return usable(exp?.company);
    case 'experienceTitle':
      return usable(exp?.designation);
    case 'experienceDescription':
      return exp?.description?.trim() || undefined;
    case 'experienceStartMonth':
      return monthName(exp?.startDate);
    case 'experienceStartYear':
      return yearOf(exp?.startDate);
    case 'experienceEndMonth':
      return expEndsPresent ? undefined : monthName(exp?.endDate);
    case 'experienceEndYear':
      return expEndsPresent ? undefined : yearOf(exp?.endDate);
    case 'experienceStartDate':
      return exp?.startDate || undefined;
    case 'experienceEndDate':
      return expEndsPresent ? undefined : exp?.endDate || undefined;
    case 'experienceCurrent':
      return exp ? (expEndsPresent ? 'true' : 'false') : undefined;
    default:
      return undefined;
  }
}

/**
 * Sets value on React/Angular/Wiz-controlled input/textarea/select elements cleanly
 * so framework synthetic event listeners register the change.
 */
export function setNativeControlValue(
  target: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
  shouldBlur = true,
): void {
  const tracker = (target as HTMLInputElement & { _valueTracker?: { setValue: (v: string) => void } })
    ._valueTracker;
  if (tracker) {
    tracker.setValue(value === '' ? '__applypilot_prev__' : '');
  }
  // The element's own prototype chain, so inputs inside iframes work too.
  let proto = Object.getPrototypeOf(target) as object | null;
  let descriptor: PropertyDescriptor | undefined;
  while (proto && !descriptor) {
    descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    proto = Object.getPrototypeOf(proto) as object | null;
  }
  if (descriptor?.set) {
    descriptor.set.call(target, value);
  } else {
    target.value = value;
  }
  target.dispatchEvent(new Event('input', { bubbles: true }));
  target.dispatchEvent(new Event('change', { bubbles: true }));
  if (shouldBlur) {
    target.dispatchEvent(new Event('blur', { bubbles: true }));
    target.dispatchEvent(new Event('focusout', { bubbles: true })); // what React listens to for onBlur
  }
}

/**
 * Resolves as soon as `check` passes. Reacts to page changes instead of sleeping, so it is quick on fast pages and is
 * not slowed down by timer throttling in background tabs. Gives the last (falsy) result once the time is up.
 */
export function waitFor<T>(doc: Document, check: () => T, timeoutMs: number): Promise<T> {
  const first = check();
  if (first || timeoutMs <= 0) return Promise.resolve(first);
  return new Promise<T>((resolve) => {
    let observer: MutationObserver | undefined;
    const finish = (value: T) => {
      observer?.disconnect();
      clearInterval(poll);
      clearTimeout(timer);
      resolve(value);
    };
    const run = () => {
      const value = check();
      if (value) finish(value);
    };
    // The poll covers what an observer cannot see: input values and shadow roots.
    const poll = setInterval(run, 50);
    const timer = setTimeout(() => finish(check()), timeoutMs);
    if (typeof MutationObserver !== 'undefined' && doc.documentElement) {
      observer = new MutationObserver(run);
      observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
    }
  });
}

/** Lets the page react to the events just sent; not throttled in background tabs the way timers are. */
const nextTask = (): Promise<void> =>
  new Promise((resolve) => {
    if (typeof MessageChannel === 'undefined') {
      setTimeout(resolve, 0);
      return;
    }
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });

const PLACEHOLDER_OPTION = /^\W*(select|choose|please|none selected|pick)\b|^[-\s.]*$/i;

/** What a control currently holds, as the user sees it; '' when it is still empty. */
export function controlValue(el: Element): string {
  if (isTag(el, 'select')) {
    const text = el.options?.[el.selectedIndex]?.text?.trim() ?? '';
    return PLACEHOLDER_OPTION.test(text) ? '' : text;
  }
  if (isInput(el, 'checkbox') || isInput(el, 'radio')) return el.checked ? 'true' : '';
  if (isInput(el, 'file')) return el.files?.[0]?.name ?? '';
  const typed = isTag(el, 'input') || isTag(el, 'textarea') ? (el.value ?? '').trim() : '';
  if (typed) return typed;
  if (el.getAttribute('role') === 'combobox' || el.getAttribute('aria-haspopup') === 'listbox') {
    const wrapper = isTag(el, 'button') ? el : getSelectWrapper(el as HTMLElement).control?.querySelector('[class*="single-value" i], [class*="singleValue"], [class*="multi-value" i], [class*="multiValue"]');
    const text = wrapper?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    return PLACEHOLDER_OPTION.test(text) ? '' : text;
  }
  return '';
}

const SET_MARK = 'data-applypilot-set';
const markOf = (value: string): string => {
  let h = 5381;
  for (let i = 0; i < value.length; i++) h = ((h * 33) ^ value.charCodeAt(i)) >>> 0;
  return h.toString(36);
};
/** Remembers on the element what we put there, so a later run can tell our value from one the user typed. */
const markSet = (el: Element, value = controlValue(el)) => el.setAttribute(SET_MARK, markOf(value));
const isOurs = (el: Element, value = controlValue(el)) => el.getAttribute(SET_MARK) === markOf(value);

const plainChars = (v: string) => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** The page may reformat a value ("+91 70652 73202"), but it must still be the same value. */
const sameValue = (held: string, wanted: string): boolean => {
  const a = plainChars(held);
  const b = plainChars(wanted);
  return Boolean(a) && (a === b || a.includes(b) || b.includes(a));
};

const OPTION_SELECTORS =
  '[role="option"], [data-automation-id="promptOption"], [data-automation-widget="wd-popup"] li, [id*="react-select"][id*="-option-"], .select__option, [class*="-option"]';

export function simulateRealClick(el: Element): void {
  if (typeof PointerEvent !== 'undefined') {
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
  }
  if (typeof MouseEvent !== 'undefined') {
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
  }
  if (typeof (el as HTMLElement).click === 'function') {
    (el as HTMLElement).click();
  } else if (typeof MouseEvent !== 'undefined') {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  }
}

function getSelectWrapper(el: HTMLElement): {
  shell: HTMLElement | null;
  control: HTMLElement | null;
  toggleBtn: HTMLElement | null;
} {
  const shell = el.closest('.select-shell, .select__container, [class*="-container"]') as HTMLElement | null;
  const control = el.closest('.select__control, [class*="-control"]') as HTMLElement | null;
  const toggleRoot = control ?? shell;
  const toggleBtn = toggleRoot
    ? (toggleRoot.querySelector(
        'button[aria-label="Toggle flyout"], .select__dropdown-indicator, [class*="indicatorContainer"], .select__indicators button',
      ) as HTMLElement | null)
    : null;
  return { shell, control, toggleBtn };
}

const isOptionNode = (n: Element): n is HTMLElement => n.nodeType === 1;

function getScopedOptionNodes(el: HTMLElement, doc: Document): HTMLElement[] {
  const controlledId = el.getAttribute('aria-controls') || el.getAttribute('aria-owns');
  if (controlledId) {
    const controlled = doc.getElementById(controlledId);
    if (controlled) {
      const scoped = Array.from(controlled.querySelectorAll(OPTION_SELECTORS)).filter(isOptionNode);
      if (scoped.length > 0) return scoped;
    }
  }

  const { shell } = getSelectWrapper(el);
  if (shell) {
    const localOpts = Array.from(shell.querySelectorAll(OPTION_SELECTORS)).filter(isOptionNode);
    if (localOpts.length > 0) return localOpts;
  }

  const menus = Array.from(
    doc.querySelectorAll('[role="listbox"], [data-automation-widget="wd-popup"], .select__menu, [class*="-menu"]'),
  ).filter(
    (m): m is HTMLElement => (m as HTMLElement).offsetParent !== null,
  );
  const activeMenu = menus[menus.length - 1];
  if (activeMenu) {
    return Array.from(activeMenu.querySelectorAll(OPTION_SELECTORS)).filter(isOptionNode);
  }

  return Array.from(doc.querySelectorAll(OPTION_SELECTORS)).filter(
    (n): n is HTMLElement => (n as HTMLElement).offsetParent !== null,
  );
}

export async function closeDropdown(el: HTMLElement, page: Document): Promise<void> {
  const doc = el.ownerDocument ?? page;
  if (el.getAttribute('aria-expanded') === 'true') {
    const { toggleBtn } = getSelectWrapper(el);
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    if (el.getAttribute('aria-expanded') === 'true' && toggleBtn) {
      simulateRealClick(toggleBtn);
    }
  }
  el.blur();
  doc.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
  doc.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
  await waitFor(doc, () => el.getAttribute('aria-expanded') !== 'true', 300);
}

export async function openDropdownAndReadOptions(
  el: HTMLElement,
  page: Document,
  searchQuery?: string,
): Promise<{ options: HTMLElement[]; texts: string[] }> {
  const doc = el.ownerDocument ?? page;
  const isOpen = () => el.getAttribute('aria-expanded') === 'true' || getScopedOptionNodes(el, doc).length > 0;
  el.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });

  const { control, toggleBtn } = getSelectWrapper(el);
  if (el.getAttribute('aria-expanded') !== 'true') {
    if (toggleBtn) {
      simulateRealClick(toggleBtn);
    } else if (control) {
      simulateRealClick(control);
    } else {
      simulateRealClick(el);
    }
    await waitFor(doc, isOpen, 100);
  }

  if (!isOpen()) {
    el.focus();
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true }));
  }

  if (searchQuery !== undefined && (isInput(el) || isTag(el, 'textarea'))) {
    el.focus();
    el.select?.();
    let typed = false;
    try {
      if (typeof doc.execCommand === 'function') {
        typed = doc.execCommand('insertText', false, searchQuery);
      }
    } catch {
      typed = false;
    }
    if (!typed || el.value !== searchQuery) {
      setNativeControlValue(el, searchQuery, false);
    }
  }

  const needle = searchQuery?.trim().toLowerCase() || '';
  let optionNodes: HTMLElement[] = [];
  await waitFor(
    doc,
    () => {
      optionNodes = getScopedOptionNodes(el, doc);
      if (optionNodes.length === 1 && /loading/i.test(optionNodes[0].textContent || '')) return false;
      return needle ? optionNodes.some((o) => (o.textContent || '').toLowerCase().includes(needle)) : optionNodes.length > 0;
    },
    searchQuery !== undefined ? 1200 : 400,
  );

  const texts = optionNodes
    .map((n) => n.textContent?.trim() || '')
    .filter((t) => t && !/^loading/i.test(t))
    .slice(0, 250);

  return { options: optionNodes, texts };
}

/** The form with the application questions: not the site search or a newsletter box that comes first in the page. */
function findApplicationForm(doc: Document): Element {
  const controls = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="search"]), textarea, select';
  const forms = Array.from(doc.querySelectorAll('form')).filter((f) => f.getAttribute('role') !== 'search');
  let best: Element | null = null;
  let most = 0;
  let inForms = 0;
  for (const f of forms) {
    const n = f.querySelectorAll(controls).length;
    inForms += n;
    if (n > most) {
      best = f;
      most = n;
    }
  }
  const loose = doc.querySelectorAll(controls).length - inForms;
  return best && most >= loose ? best : doc.body;
}

/** Element behind each detected field, so filling does not have to search the page again. */
const fieldElements = new WeakMap<FormField, Element>();
export const rememberElement = (field: FormField, el: Element): void => void fieldElements.set(field, el);
export const lengthLimit = (el: Element): number | undefined => {
  const n = Number(el.getAttribute('maxlength'));
  return n > 0 ? n : undefined;
};
/** Id for a control without one. The label is part of it, so "field 3" of the next step is not mistaken for this one. */
export const fallbackFieldId = (prefix: string, index: number, label: string): string =>
  `${prefix}-field-${index}-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`;

export interface FieldPlan {
  field: FormField;
  el: HTMLElement | null;
  /** Answer sent along with the request (AI answer or the user's edit); wins over saved data. */
  explicit?: string;
  row: number;
  /** Resolves the field from saved data, optionally against the options read from the page. */
  resolve: (options?: string[]) => FieldResolution;
}

type ResolveOption = (label: string, targetValue: string, options: string[]) => Promise<string | null>;
type Outcome =
  | { status: 'filled'; value: string; note?: string; newlyUploaded?: boolean }
  | { status: 'missing'; reason?: string }
  | { status: 'review'; value: string; reason: string }
  /** We know the value but no option says it; the resolver may pick the closest. */
  | { status: 'ask'; known: string; options: string[] };

const KEPT = 'Already filled in on the page; kept as it is.';
const OTHER_OPTION = /\b(other|others|not listed)\b/i;
/** "Other" is a true answer only for these, and only when we know the real value is not in the list. */
const OTHER_IS_TRUE = /^(educationSchool|educationDegree|educationFieldOfStudy|defaultSource)$/;

const isCustomDropdown = (el: Element): boolean =>
  !isTag(el, 'select') &&
  (/^(combobox|listbox)$/.test(el.getAttribute('role') || '') || el.getAttribute('aria-haspopup') === 'listbox');

function radioGroupOf(radio: HTMLInputElement, doc: Document) {
  const scope = radio.closest('.jobs-easy-apply-modal, [role="dialog"], dialog, form') ?? (radio.ownerDocument ?? doc).body;
  return extractRadioGroupInfo(radio, radio.ownerDocument ?? doc, scope);
}
const checkedRadio = (radio: HTMLInputElement, doc: Document) => radioGroupOf(radio, doc).radios.find((r) => r.checked);

const why = (r: FieldResolution): Outcome => ({
  status: 'missing',
  reason: r.needsAi ? 'Needs an AI answer.' : r.missing ? `Not in your profile: ${r.missing}` : undefined,
});
const noteFor = (r: FieldResolution, explicit?: string) =>
  !explicit && r.confidence === 'MEDIUM' ? 'Worked out from your profile. Please check it.' : undefined;

/** Puts a value into a plain control and sends the events frameworks listen to. */
function writeControl({ el }: FieldPlan, value: string, doc: Document): void {
  if (!el) return;
  if (isTag(el, 'select')) {
    const option = Array.from(el.options).find((o) => o.text.trim() === value);
    if (option) setNativeControlValue(el, option.value);
  } else if (isInput(el, 'radio')) {
    const radio = radioGroupOf(el, doc).radios.find((r) => getRadioOptionLabel(r, r.ownerDocument ?? doc) === value);
    if (!radio) return;
    // A real click only: setting `checked` first would hide the change from React.
    const id = radio.getAttribute('id');
    const label = (id ? (radio.ownerDocument ?? doc).querySelector(`label[for="${escapeCssAttr(id)}"]`) : null) || radio.closest('label');
    if (!radio.checked) simulateRealClick(label || radio);
    if (!radio.checked) simulateRealClick(radio);
    if (radio.checked) markSet(radio);
    return;
  } else if (isInput(el, 'checkbox')) {
    const want = /^(true|yes)$/i.test(value);
    if (el.checked !== want) el.click();
  } else setNativeControlValue(el as HTMLInputElement, value);
  markSet(el);
}

function stillHolds({ el, field }: FieldPlan, value: string, doc: Document): boolean {
  if (!el || field.type === 'file' || el.isConnected === false) return true; // re-rendered or uploaded: nothing to compare
  // Autocomplete chip inputs (e.g. Keka Skills) clear `.value` right after turning text into a chip;
  // retrying triggers duplicate-entry alert() popups like "Skill already added".
  if (field.semanticKey === 'skills' && isTag(el, 'input')) return true;
  if (isInput(el, 'radio')) return Boolean(checkedRadio(el, doc));
  if (isInput(el, 'checkbox')) return el.checked === /^(true|yes)$/i.test(value);
  const held = controlValue(el);
  // Some widgets show the choice in markup we do not know; only a value we can read counts as lost.
  return isCustomDropdown(el) ? !held || sameValue(held, value) : sameValue(held, value);
}

/** True when a single-line Skills autocomplete already has skill chips/tags rendered beside it. */
function hasExistingSkillChips(el: Element): boolean {
  let node: Element | null = el.parentElement;
  for (let depth = 0; node && depth < 3; depth += 1, node = node.parentElement) {
    if (typeof node.querySelectorAll !== 'function') break;
    if (node.querySelectorAll('input:not([type="hidden"]), textarea, select').length > 2) break;
    const chips = node.querySelectorAll(
      '[class*="chip" i], [class*="tag" i], [class*="token" i], [class*="pill" i], [class*="badge" i], [class*="skill-item" i], [class*="selected-item" i], [aria-label*="remove" i]',
    );
    if (chips.length > 0) return true;
  }
  return false;
}

/** The value in the shape the control takes; null when it cannot take it. */
function shapeForControl({ el, field }: FieldPlan, value: string): string | null {
  if (!isTag(el, 'input')) return value;
  const months = field.semanticKey?.endsWith('Month') ? monthCandidates(value) : [];
  const ph = (el.placeholder || '').toLowerCase();
  const isNumber = (el.type || '').toLowerCase() === 'number';
  if (months.length && (isNumber || /^(mm|m)$/.test(ph) || el.maxLength === 2)) {
    return ph === 'mm' || el.maxLength === 2 ? months[3] : months[2]; // 06 / 6, not "June"
  }
  const wantsNumber = isNumber || /numeric/i.test(el.getAttribute('id') || '') || el.getAttribute('inputmode') === 'numeric';
  if (!wantsNumber || field.type === 'tel') return value;
  const numbers = value.replace(/(\d),(?=\d)/g, '$1').match(/\d+(?:\.\d+)?/g) ?? [];
  if (numbers.length !== 1) return isNumber ? null : value;
  const step = el.getAttribute('step');
  const wholeOnly = !isNumber || !step || step === '1';
  // Years of experience in a whole-number box: completed years, never rounded up.
  if (wholeOnly && /\bexperience\b/i.test(field.label)) return String(Math.floor(Number(numbers[0])));
  return isNumber ? numbers[0] : value;
}

function fillPlain(plan: FieldPlan, doc?: Document, profile?: CandidateProfileDto, allowResumeAsk = false): Outcome {
  const { field, el, explicit } = plan;
  if (!doc || !el) {
    const r = plan.resolve();
    const value = explicit ?? r.answer;
    return value ? { status: 'filled', value, note: noteFor(r, explicit) } : why(r);
  }

  if (isInput(el, 'radio') || isTag(el, 'select')) {
    let options: string[];
    let current: string;
    let untouched: boolean;
    if (isTag(el, 'select')) {
      const all = Array.from(el.options);
      options = all.map((o) => o.text.trim()).filter((t) => t && !PLACEHOLDER_OPTION.test(t));
      current = controlValue(el);
      const preset = all.findIndex((o) => o.defaultSelected);
      untouched = !current || el.selectedIndex === Math.max(preset, 0) || isOurs(el);
    } else {
      const group = radioGroupOf(el, doc);
      options = group.options.length ? group.options : (field.options ?? []);
      const checked = group.radios.find((r) => r.checked);
      current = checked ? getRadioOptionLabel(checked, checked.ownerDocument ?? doc) : '';
      untouched = !checked || isOurs(checked);
    }
    if (!untouched) return { status: 'filled', value: current, note: KEPT };

    const r = plan.resolve(options);
    let choice = validateOption(explicit, options) ?? r.answer;
    const isPlaceKey = /^(preferredLocations|city|location|state)$/.test(field.semanticKey ?? '');
    const placeFallback =
      isPlaceKey && profile
        ? field.semanticKey === 'preferredLocations' && profile.preferences?.preferredJobLocations?.length
          ? profile.preferences.preferredJobLocations.join(', ')
          : profile.preferences?.address?.city || profile.location
        : undefined;
    const wanted = explicit ?? r.known ?? placeFallback;
    if (!choice && field.semanticKey?.endsWith('Month')) choice = matchMonth(explicit ?? plan.resolve([]).answer, options);
    if (!choice && isPlaceKey) {
      choice = matchPlace(wanted ?? '', options, profile) ?? undefined;
    }
    if (choice) {
      if (current !== choice) writeControl(plan, choice, doc);
      return { status: 'filled', value: choice, note: noteFor(r, explicit) };
    }
    if (current) return { status: 'review', value: current, reason: 'Preselected by the site. Please check it.' };
    const canAsk =
      options.length > 0 &&
      r.type !== 'eeo' &&
      r.type !== 'consent' &&
      !/captcha/i.test(field.label) &&
      Boolean(wanted || (allowResumeAsk && r.type !== 'yes_no'));
    return canAsk ? { status: 'ask', known: wanted ?? '', options } : why(r);
  }

  const r = plan.resolve();
  if (isInput(el, 'checkbox')) {
    if (el.checked && !isOurs(el)) return { status: 'filled', value: 'true', note: KEPT };
    const value = explicit ?? r.answer;
    if (!value || !/^(true|false|yes|no)$/i.test(value)) return why(r);
    writeControl(plan, value, doc);
    return { status: 'filled', value };
  }

  const current = controlValue(el);
  if (field.semanticKey === 'skills' && isTag(el, 'input')) {
    if (isOurs(el) || hasExistingSkillChips(el)) {
      return { status: 'filled', value: current || 'Already added', note: KEPT };
    }
  }
  const onlyDialCode = field.semanticKey === 'phone' && /^\+?\d{1,4}$/.test(current.replace(/[\s()-]/g, ''));
  if (current && !onlyDialCode && !isOurs(el)) return { status: 'filled', value: current, note: KEPT };
  const raw = explicit ?? r.answer;
  if (!raw) return why(r);
  const value = shapeForControl(plan, raw);
  if (value === null) return { status: 'missing', reason: `This field only takes a number; your saved value is "${raw.slice(0, 60)}".` };
  if (field.maxLength && value.length > field.maxLength) {
    return { status: 'review', value, reason: `Longer than the ${field.maxLength} characters this field allows. Shorten it and paste it in.` };
  }
  if (current !== value) writeControl(plan, value, doc);
  return { status: 'filled', value, note: noteFor(r, explicit) };
}

/** Month lists spell months many ways ("June", "Jun", "6", "06", "06 - June"). */
function matchMonth(month: string | undefined, options: string[]): string | undefined {
  const names = month ? monthCandidates(month).map((c) => c.toLowerCase()) : [];
  if (!names.length) return undefined;
  return (
    options.find((o) => names.includes(o.trim().toLowerCase())) ??
    options.find((o) => names.slice(0, 2).some((c) => new RegExp(`\\b${c}\\b`, 'i').test(o)))
  );
}

const CITY_ALIAS_GROUPS: string[][] = [
  ['bengaluru', 'bangalore', 'blr'],
  ['gurugram', 'gurgaon', 'ggn'],
  ['new delhi', 'delhi', 'delhi ncr', 'ncr'],
  ['noida', 'greater noida', 'delhi ncr', 'ncr'],
  ['mumbai', 'bombay', 'navi mumbai'],
  ['kolkata', 'calcutta'],
  ['chennai', 'madras'],
  ['hyderabad', 'hyd'],
  ['pune', 'poona'],
  ['kochi', 'cochin'],
  ['thiruvananthapuram', 'trivandrum'],
  ['ahmedabad', 'amdavad'],
  ['remote', 'work from home', 'wfh', 'anywhere'],
];

function placeVariants(raw: string): string[] {
  const clean = raw.toLowerCase().replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const cityOnly = clean.split(',')[0].trim();
  const out = new Set<string>([cityOnly]);
  for (const group of CITY_ALIAS_GROUPS) {
    if (group.some((alias) => cityOnly === alias || cityOnly.includes(alias))) {
      for (const alias of group) out.add(alias);
    }
  }
  return [...out];
}

/**
 * Matches a single place OR a comma-separated list of preferred locations against available options,
 * handling common Indian city aliases (e.g. Bengaluru <-> Bangalore, Gurgaon <-> Gurugram, Delhi NCR)
 * and preferring the user's saved country when multiple cities share a name.
 */
function matchPlace(place: string, options: string[], profile?: CandidateProfileDto): string | null {
  const candidates = place
    .split(/[\n,;|]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (candidates.length === 0 && profile) {
    if (profile.preferences?.preferredJobLocations?.length) {
      candidates.push(...profile.preferences.preferredJobLocations);
    } else if (profile.preferences?.address?.city) {
      candidates.push(profile.preferences.address.city);
    } else if (profile.location) {
      candidates.push(profile.location.split(',')[0].trim());
    }
  }
  if (candidates.length === 0 || options.length === 0) return null;

  const country = (
    profile?.preferences?.address?.country ||
    profile?.location?.split(',').map((t) => t.trim()).filter(Boolean)[1] ||
    ''
  ).toLowerCase();

  const pickBest = (hits: string[]): string | null => {
    if (hits.length === 0) return null;
    if (hits.length === 1) return hits[0];
    if (country) {
      const byCountry = hits.find((o) => o.toLowerCase().includes(country));
      if (byCountry) return byCountry;
    }
    return hits[0];
  };

  for (const candidate of candidates) {
    const variants = placeVariants(candidate);
    if (!variants.length) continue;
    // 1. Exact match (case-insensitive)
    const exact = pickBest(options.filter((o) => variants.includes(o.trim().toLowerCase())));
    if (exact) return exact;
    // 2. Prefix match (e.g. "Bangalore - HQ" or "Bengaluru, India")
    const prefix = pickBest(
      options.filter((o) => variants.some((v) => o.trim().toLowerCase().startsWith(v))),
    );
    if (prefix) return prefix;
    // 3. Word-boundary contains match (e.g. "Hybrid - Bengaluru Office")
    const contains = pickBest(
      options.filter((o) =>
        variants.some((v) => new RegExp(`\\b${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(o)),
      ),
    );
    if (contains) return contains;
  }
  return null;
}

async function fillDropdown(plan: FieldPlan, doc: Document, profile: CandidateProfileDto, allowResumeAsk = false): Promise<Outcome> {
  const { field, el, explicit } = plan;
  if (!el) return why(plan.resolve());
  const current = controlValue(el);
  if (current && !isOurs(el)) return { status: 'filled', value: current, note: KEPT };

  const first = plan.resolve(field.options);
  const key = field.semanticKey ?? '';
  const isSchool = key === 'educationSchool';
  const resumeOptionCandidate =
    allowResumeAsk &&
    !isSchool &&
    !/^(eeo|consent|yes_no)$/.test(first.type) &&
    !/captcha/i.test(field.label) &&
    (Boolean(field.options?.length) ||
      /preferred|location|city|state|degree|branch|major|role|designation|source|experience|skill|language|industry|year|department/i.test(field.label));
  // Nothing saved for it: opening the list would not help unless resume/AI can review options.
  if (!explicit && !first.answer && !first.known && !/^(eeo|yes_no|logistics)$/.test(first.type) && !resumeOptionCandidate) return why(first);
  if (current && (explicit ?? first.answer) && sameValue(current, explicit ?? first.answer!)) return { status: 'filled', value: current };

  const isPlace = /^(city|location|state|preferredLocations)$/.test(key);
  const saved =
    explicit ??
    first.answer ??
    first.known ??
    (key === 'preferredLocations' && profile.preferences?.preferredJobLocations?.length
      ? profile.preferences.preferredJobLocations.join(', ')
      : plan.resolve([]).answer);
  let nodes: HTMLElement[] = [];
  let texts: string[] = [];
  let choice: string | null | undefined;
  let last: FieldResolution = first;
  const read = async (query?: string) => {
    ({ options: nodes, texts } = await openDropdownAndReadOptions(el, doc, query));
    const options = texts.filter((t) => !PLACEHOLDER_OPTION.test(t));
    const real = isSchool ? options.filter((t) => !OTHER_OPTION.test(t)) : options;
    if (!real.length) return;
    last = plan.resolve(real);
    choice = validateOption(explicit, real) ?? last.answer;
    if (!choice && saved && isPlace) choice = matchPlace(saved, real, profile);
    if (!choice && key.endsWith('Month')) choice = matchMonth(saved, real);
    if (!choice && isSchool && saved) {
      const words = schoolWords(saved);
      choice = real.find((o) => o.toLowerCase().includes(saved.toLowerCase())) ?? (words.length ? real.find((o) => words.every((w) => o.toLowerCase().includes(w))) : undefined);
    }
  };

  if (!isSchool) await read();
  // Search boxes only list something once a query is typed (try each preferred city in order).
  if (!choice && saved && (isSchool || isPlace || !texts.length)) {
    const placeQueries = isPlace
      ? saved.split(/[\n,;|]+/).map((s) => s.trim()).filter(Boolean).slice(0, 4)
      : [saved];
    for (const q of placeQueries) {
      await read(q);
      if (choice) break;
      await closeDropdown(el, doc);
    }
    const word = isSchool ? (schoolWords(saved)[0] ?? '') : '';
    if (!choice && word && word !== saved.toLowerCase()) {
      await closeDropdown(el, doc);
      await read(word);
    }
    if (!choice && isSchool) {
      await closeDropdown(el, doc);
      ({ options: nodes, texts } = await openDropdownAndReadOptions(el, doc, 'Other'));
      choice = texts.find((t) => /^other$/i.test(t)) ?? texts.find((t) => OTHER_OPTION.test(t));
    }
  }

  const node = choice ? nodes.find((n) => n.textContent?.trim() === choice) : undefined;
  if (!choice || !node) {
    await closeDropdown(el, doc);
    const options = texts.filter((t) => !PLACEHOLDER_OPTION.test(t));
    // Let AI review & pick the closest valid option for non-EEO fields (using saved value or resume!).
    const canAsk =
      options.length > 0 &&
      !isSchool &&
      last.type !== 'eeo' &&
      last.type !== 'consent' &&
      !/captcha/i.test(field.label) &&
      Boolean(saved || (allowResumeAsk && last.type !== 'yes_no'));
    if (canAsk) {
      return { status: 'ask', known: saved ?? '', options };
    }
    return saved ? { status: 'missing', reason: 'Could not select a matching dropdown option.' } : why(last);
  }
  node.scrollIntoView({ block: 'nearest' });
  simulateRealClick(node);
  await waitFor(el.ownerDocument ?? doc, () => el.getAttribute('aria-expanded') !== 'true' || sameValue(controlValue(el), choice!), 400);
  await closeDropdown(el, doc);
  markSet(el);
  return { status: 'filled', value: choice, note: noteFor(last, explicit) };
}

const schoolWords = (name: string): string[] =>
  name
    .toLowerCase()
    .split(/[\s,.-]+/)
    .filter((w) => w.length >= 3 && !/^(university|institute|college|school|technology|engineering|of|the|and|in|other)$/.test(w));

export interface UploadFilePayload {
  fileName: string;
  fileType?: string;
  fileBase64?: string;
}

export interface ExtraUploadFiles {
  coverLetter?: UploadFilePayload | null;
}

function sanitizeUploadName(rawName: string | undefined, fallback: string): string {
  return (
    (rawName || fallback)
      .replace(/^.*[\\/]/, '')
      .replace(/[\u0000-\u001f\u007f"\\/:*?<>|]/g, '_')
      .slice(0, 120) || fallback
  );
}

/** Checks whether an `<input type="file" accept="...">` allows our PDF or DOCX payload. */
export function checkFileAccept(acceptAttr: string | null | undefined, isDocx: boolean): { ok: boolean; reason?: string } {
  const raw = (acceptAttr || '').trim().toLowerCase();
  if (!raw || raw.includes('*/*')) return { ok: true };
  const tokens = raw.split(',').map((t) => t.trim()).filter(Boolean);
  const matchesPdf = tokens.some(
    (t) => t === '.pdf' || t === 'application/pdf' || t === 'application/*',
  );
  const matchesDocx = tokens.some(
    (t) =>
      t === '.docx' ||
      t === '.doc' ||
      t.includes('wordprocessingml') ||
      t === 'application/msword' ||
      t === 'application/*',
  );
  if (isDocx ? matchesDocx : matchesPdf) return { ok: true };
  const mediaOnly = tokens.every((t) => /^(image|video|audio)\/|\.(png|jpe?g|webp|gif|svg|bmp|mp4|mov|webm|mp3|wav)$/i.test(t));
  if (mediaOnly) {
    return { ok: false, reason: `Field expects ${raw} — attach that file manually.` };
  }
  return {
    ok: false,
    reason: `Your ${isDocx ? 'DOCX' : 'PDF'} file doesn't match accepted types (${raw}) — attach a matching file manually.`,
  };
}

function assignFilesToInput(el: HTMLInputElement, files: FileList): boolean {
  try {
    el.files = files;
    if (el.files && el.files.length > 0) return true;
  } catch {
    // Fallback to prototype setter below
  }
  try {
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files');
    desc?.set?.call(el, files);
    return Boolean(el.files && el.files.length > 0);
  } catch {
    return false;
  }
}

export function attachDocumentToInput(
  el: HTMLElement | null,
  semanticKey: string | undefined,
  label: string,
  resume: ResumeDto | null,
  extraFiles?: ExtraUploadFiles,
): Outcome {
  if (!semanticKey) {
    return {
      status: 'review',
      value: '',
      reason: `Upload "${label}" manually (not a resume or cover letter field).`,
    };
  }

  const isCoverLetter = semanticKey === 'coverLetter';
  const payload: UploadFilePayload | null = isCoverLetter
    ? extraFiles?.coverLetter ?? null
    : resume;

  if (!payload) {
    return isCoverLetter
      ? {
          status: 'review',
          value: '',
          reason: 'No cover letter generated for this job yet — generate one in JobSpirit or attach manually.',
        }
      : {
          status: 'missing',
          reason: 'No resume selected. Upload or select a resume in JobSpirit.',
        };
  }

  const rawType = (payload.fileType || '').toLowerCase();
  const isDocx =
    rawType.includes('docx') ||
    rawType.includes('wordprocessingml') ||
    /\.docx$/i.test(payload.fileName || '');

  if (isInput(el, 'file')) {
    const acceptCheck = checkFileAccept(el.getAttribute('accept'), isDocx);
    if (!acceptCheck.ok) {
      return {
        status: 'review',
        value: '',
        reason: acceptCheck.reason || 'Field requires a different file format — attach manually.',
      };
    }
  }

  if (payload.fileBase64 && isInput(el, 'file') && typeof DataTransfer !== 'undefined') {
    try {
      const fallback = isCoverLetter
        ? (isDocx ? 'cover-letter.docx' : 'cover-letter.pdf')
        : (isDocx ? 'resume.docx' : 'resume.pdf');
      const safeName = sanitizeUploadName(payload.fileName, fallback);
      const mark = `${safeName}:${payload.fileBase64.length}`;
      // Attached on an earlier run, or by the user: do not upload it a second time.
      if (isOurs(el, mark)) return { status: 'filled', value: safeName };
      if (el.files?.length && !el.hasAttribute(SET_MARK)) return { status: 'filled', value: el.files[0].name, note: KEPT };
      const bytes = Uint8Array.from(atob(payload.fileBase64), (c) => c.charCodeAt(0));
      const mimeType = isDocx
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf';
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], safeName, { type: mimeType }));
      const attached = assignFilesToInput(el, dt.files);
      if (!attached) {
        return {
          status: 'review',
          value: safeName,
          reason: `"${safeName}" ready — portal blocked scripted upload; attach manually.`,
        };
      }
      el.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
      el.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
      if (!el.files || el.files.length === 0) {
        return {
          status: 'review',
          value: safeName,
          reason: `"${safeName}" ready — portal cleared the scripted upload; attach manually.`,
        };
      }
      markSet(el, mark);
      return { status: 'filled', value: safeName, newlyUploaded: true };
    } catch {
      // Fall through to manual attachment guidance if the payload is malformed
    }
  }

  return {
    status: 'review',
    value: payload.fileName,
    reason: isCoverLetter
      ? `Cover letter "${payload.fileName}" ready — attach manually if portal blocks scripted upload.`
      : `Resume "${payload.fileName}" ready — attach manually if portal blocks scripted upload.`,
  };
}

function attachFile({ field, el }: FieldPlan, resume: ResumeDto | null, extraFiles?: ExtraUploadFiles): Outcome {
  return attachDocumentToInput(el, field.semanticKey, field.label, resume, extraFiles);
}

function countFilledControls(plans: FieldPlan[], doc: Document): number {
  let count = 0;
  for (const plan of plans) {
    if (plan.field.type === 'file') continue;
    const el = plan.el ?? (plan.field.selectorHint ? querySelectorDeep(doc, plan.field.selectorHint) : null);
    if (!el) continue;
    if (isInput(el, 'radio')) {
      if (checkedRadio(el, doc)) count += 1;
    } else if (isInput(el, 'checkbox')) {
      if (el.checked) count += 1;
    } else if (controlValue(el)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Waits briefly after uploading a resume so ATS portals (Keka, Workday, Greenhouse, Lever, etc.)
 * can finish their own resume-parser autofill before JobSpirit fills any remaining empty fields.
 */
async function waitForResumeAutofill(plans: FieldPlan[], doc: Document, initialFilled: number): Promise<void> {
  if (!doc.defaultView) return;
  const maxWaitMs = 4000;
  const noChangeCutoffMs = 1800;
  const settleMs = 900;
  const start = Date.now();
  let lastCount = initialFilled;
  let lastChangeAt = start;
  let sawParseActivity = false;

  while (Date.now() - start < maxWaitMs) {
    await new Promise((r) => setTimeout(r, 200));
    const current = countFilledControls(plans, doc);
    if (current > lastCount) {
      lastCount = current;
      lastChangeAt = Date.now();
      sawParseActivity = true;
    }
    const elapsed = Date.now() - start;
    const idleFor = Date.now() - lastChangeAt;
    if (sawParseActivity && idleFor >= settleMs) break;
    if (!sawParseActivity && elapsed >= noChangeCutoffMs) break;
  }
}

export abstract class BaseATSAdapter implements ATSAdapter {
  abstract readonly platform: ATSPlatform;
  abstract readonly displayName: string;
  abstract readonly supportsAutoSubmit: boolean;

  abstract detect(url: string, doc?: Document): Promise<boolean>;
  abstract extractJobDetails(url: string, doc?: Document): Promise<JobDetails>;

  protected detectCaptchaOrAuth(doc?: Document): { hasCaptcha: boolean; requiresAuth: boolean } {
    if (!doc) return { hasCaptcha: false, requiresAuth: false };

    // Only flag actual visible interactive CAPTCHA challenges — ignore scripts, comments,
    // hidden templates, and invisible reCAPTCHA v3 badges that sites like Keka embed globally.
    const isVisibleChallenge = (el: Element): boolean => {
      if (typeof el.getAttribute === 'function') {
        const size = (el.getAttribute('data-size') || '').toLowerCase();
        const src = (el.getAttribute('src') || '').toLowerCase();
        const cls = (el.getAttribute('class') || '').toLowerCase();
        const style = (el.getAttribute('style') || '').toLowerCase();
        if (size === 'invisible' || src.includes('size=invisible')) return false;
        if (cls.includes('grecaptcha-badge')) return false;
        if (/display\s*:\s*none|visibility\s*:\s*hidden/.test(style)) return false;
      }
      if (typeof (el as HTMLElement).closest === 'function' && (el as HTMLElement).closest('.grecaptcha-badge')) {
        return false;
      }
      if (typeof (el as HTMLElement).checkVisibility === 'function') {
        return (el as HTMLElement).checkVisibility({ visibilityProperty: true });
      }
      return true;
    };

    const challengeNodes = Array.from(
      doc.querySelectorAll(
        'iframe[src*="recaptcha/api2/anchor"], iframe[src*="recaptcha/api2/bframe"], iframe[src*="hcaptcha.com"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, .cf-turnstile, img[src*="captcha" i], canvas[id*="captcha" i], input[name*="captcha" i], input[id*="captcha" i]',
      ),
    );
    const hasCaptcha = challengeNodes.some(isVisibleChallenge);

    const requiresAuth =
      Boolean(doc.querySelector('input[type="password"]')) &&
      !Boolean(doc.querySelector('input[type="file"], textarea'));
    return { hasCaptcha, requiresAuth };
  }

  async detectForm(doc?: Document, inspectComboboxOptions = false): Promise<FormSchema> {
    if (!doc) {
      return {
        platform: this.platform,
        fields: [],
        customQuestions: [],
        hasCaptcha: false,
        requiresAuth: false,
      };
    }

    const { hasCaptcha, requiresAuth } = this.detectCaptchaOrAuth(doc);
    const form = findApplicationForm(doc);
    const screenText = (doc.querySelector('main, form')?.textContent || doc.body?.innerText || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 4500);
    const elements = Array.from(
      form.querySelectorAll('input, textarea, select, button[aria-haspopup="listbox"]'),
    ) as HTMLElement[];

    const fields: FormField[] = [];
    const customQuestions: FormField[] = [];
    const seenIds = new Set<string>();

    for (let index = 0; index < elements.length; index++) {
      const el = elements[index];
      const inputType = (el.getAttribute('type') || el.tagName.toLowerCase()).toLowerCase();
      const isListButton = isTag(el, 'button');
      if (!isListButton && ['hidden', 'submit', 'button', 'reset', 'search', 'image', 'password'].includes(inputType)) continue;
      if (isUnseenTextControl(el)) continue;

      if (inputType === 'radio' && isInput(el)) {
        const group = extractRadioGroupInfo(el, doc, form);
        const radioKey = `radio:${group.groupKey}`;
        if (seenIds.has(radioKey)) continue;
        seenIds.add(radioKey);

        const stampId = `ap-${this.platform.toLowerCase()}-${index}`;
        el.setAttribute('data-applypilot-field', stampId);
        const semanticKey = inferSemanticKey(group.label, el.getAttribute('name') || group.groupKey, 'radio', detectFormSection(el));
        const required =
          el.hasAttribute('required') ||
          el.getAttribute('aria-required') === 'true' ||
          Boolean(el.closest('fieldset')?.querySelector('[aria-required="true"], [class*="required"]'));
        const field: FormField = {
          id: group.groupKey,
          name: el.getAttribute('name') || group.groupKey,
          label: group.label,
          type: 'radio',
          required,
          options: group.options.length > 0 ? group.options : undefined,
          semanticKey,
          selectorHint: `[data-applypilot-field="${stampId}"]`,
        };
        rememberElement(field, el);
        fields.push(field);
        if (!semanticKey) customQuestions.push(field);
        continue;
      }

      const label = resolveElementLabel(el, doc);
      const id = el.getAttribute('id') || el.getAttribute('name') || fallbackFieldId(this.platform.toLowerCase(), index, label);
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      const name = el.getAttribute('name') || id;
      const required =
        el.hasAttribute('required') ||
        el.getAttribute('aria-required') === 'true' ||
        label.includes('*');

      let type: FormFieldType = 'text';
      if (el.tagName.toLowerCase() === 'textarea') type = 'textarea';
      else if (el.tagName.toLowerCase() === 'select' || isListButton || el.getAttribute('role') === 'combobox') type = 'select';
      else if (inputType === 'email') type = 'email';
      else if (inputType === 'tel') type = 'tel';
      else if (inputType === 'url') type = 'url';
      else if (inputType === 'number') type = 'number';
      else if (inputType === 'radio') type = 'radio';
      else if (inputType === 'checkbox') type = 'checkbox';
      else if (inputType === 'file') type = 'file';
      else if (inputType === 'date') type = 'date';

      let options =
        el.tagName.toLowerCase() === 'select'
          ? Array.from((el as HTMLSelectElement).options)
              .map((opt) => opt.text.trim())
              .filter(Boolean)
          : undefined;

      const semanticKey = inferSemanticKey(label, name, type, detectFormSection(el));

      // Interactive option inspection: click each combobox/listbox one-by-one to read live screen options
      if (
        inspectComboboxOptions &&
        (isListButton || el.getAttribute('role') === 'combobox' || el.getAttribute('role') === 'listbox') &&
        (!options || options.length === 0) &&
        semanticKey !== 'educationSchool'
      ) {
        try {
          const { texts } = await openDropdownAndReadOptions(el, doc);
          if (texts.length > 0) {
            options = texts;
          }
          await closeDropdown(el, doc);
        } catch {
          // Ignore non-interactive comboboxes
        }
      }

      const stampId = `ap-${this.platform.toLowerCase()}-${index}`;
      el.setAttribute('data-applypilot-field', stampId);
      const field: FormField = {
        id,
        name,
        label: label.replace(/\s*\*\s*$/, '').trim(),
        type,
        required,
        placeholder: el.getAttribute('placeholder') || undefined,
        options,
        maxLength: lengthLimit(el),
        semanticKey,
        selectorHint: `[data-applypilot-field="${stampId}"]`,
      };

      rememberElement(field, el);
      fields.push(field);
      if (!semanticKey && (type === 'textarea' || type === 'select' || type === 'radio' || label.length > 30)) {
        customQuestions.push(field);
      }
    }

    return {
      platform: this.platform,
      formAction: doc.querySelector('form')?.getAttribute('action') || undefined,
      screenText,
      fields,
      customQuestions,
      hasCaptcha,
      requiresAuth,
    };
  }

  /** Pairs every field with its element, the answer sent along, and what saved data says about it. */
  protected planFields(schema: FormSchema, profile: CandidateProfileDto, answers: Record<string, string>, doc?: Document): FieldPlan[] {
    const rowOf = createRowCounter();
    const splitPhoneField = schema.fields.some((f) => f.semanticKey === 'phoneCountryCode');
    return schema.fields.map((field) => {
      const el = (fieldElements.get(field) ?? (doc && field.selectorHint ? querySelectorDeep(doc, field.selectorHint) : null)) as HTMLElement | null;
      const row = rowOf(field.semanticKey);
      // Month pickers look like text fields in the schema; the date has to be written in the shape they take.
      const controlType = (el?.getAttribute('type') || '').toLowerCase();
      const fieldType = controlType === 'month' ? 'month' : field.type;
      const explicit = (answers[field.id] ?? answers[field.label] ?? answers[field.name])?.trim() || undefined;
      return {
        field,
        el,
        row,
        explicit,
        resolve: (options = field.options) =>
          resolveField({ label: field.label, fieldType, options, placeholder: field.placeholder, maxLength: field.maxLength }, profile, {
            name: field.name,
            semanticKey: field.semanticKey,
            blockIndex: row,
            splitPhone: splitPhoneField || field.maxLength === 10,
          }),
      };
    });
  }

  async fillApplication(
    profile: CandidateProfileDto,
    resume: ResumeDto | null,
    answers: Record<string, string> = {},
    doc?: Document,
    onResolveOption?: ResolveOption,
    extraFiles?: ExtraUploadFiles,
  ): Promise<FillResult> {
    const schema = await this.detectForm(doc);
    const warnings: string[] = [];
    if (schema.hasCaptcha) {
      warnings.push('CAPTCHA detected on page. User must complete verification manually.');
    }
    if (schema.requiresAuth) {
      warnings.push('Authentication required before accessing full application form.');
    }

    let plans = this.planFields(schema, profile, answers, doc);
    const outcomes = new Map<FieldPlan, Outcome>();
    const preservedFileOutcomes = new Map<string, Outcome>();

    // Phase 0: Upload resume (and cover letter) FIRST so the ATS portal can run its own resume-parser autofill.
    // Any fields the portal fills from the resume will then be preserved untouched (never overwritten).
    let uploadedResumeFirst = false;
    let resumeAlreadyAttached = false;
    const rankFile = (k?: string) => (k === 'resume' ? 0 : k === 'coverLetter' ? 1 : 2);
    const filePlans = plans
      .filter((p) => p.field.type === 'file')
      .sort((a, b) => rankFile(a.field.semanticKey) - rankFile(b.field.semanticKey));

    const preUploadFilled = doc ? countFilledControls(plans, doc) : 0;
    for (const plan of filePlans) {
      const { field } = plan;
      if (field.semanticKey && !isAutofillFieldEnabled(field.semanticKey, profile)) {
        const out: Outcome = { status: 'review', value: '', reason: 'Disabled in Fields to autofill settings.' };
        outcomes.set(plan, out);
        preservedFileOutcomes.set(field.id, out);
        continue;
      }
      // Never upload the same resume PDF into a second unnamed / additional-document file input.
      if (field.semanticKey === 'resume' && resumeAlreadyAttached) {
        const out: Outcome = {
          status: 'review',
          value: '',
          reason: 'Resume already uploaded above — attach any extra document manually.',
        };
        outcomes.set(plan, out);
        preservedFileOutcomes.set(field.id, out);
        continue;
      }
      const out = attachFile(plan, resume, extraFiles);
      outcomes.set(plan, out);
      preservedFileOutcomes.set(field.id, out);
      if (out.status === 'filled' && field.semanticKey === 'resume') {
        resumeAlreadyAttached = true;
        if (out.newlyUploaded) uploadedResumeFirst = true;
      }
    }

    if (uploadedResumeFirst && doc && plans.some((p) => p.field.type !== 'file')) {
      await waitForResumeAutofill(plans, doc, preUploadFilled);
      // Re-detect & re-plan if the portal's resume parser re-rendered any form inputs.
      const detached = plans.some((p) => p.el && p.el.isConnected === false);
      if (detached) {
        const freshSchema = await this.detectForm(doc);
        plans = this.planFields(freshSchema, profile, answers, doc);
        outcomes.clear();
        for (const plan of plans) {
          if (plan.field.type === 'file') {
            const prev = preservedFileOutcomes.get(plan.field.id);
            outcomes.set(plan, prev ?? attachFile(plan, resume, extraFiles));
          }
        }
      }
    }

    // Phase 1: Plain controls — fill ONLY empty fields; preserve anything filled by the resume parser or user.
    const allowResumeAsk = Boolean(onResolveOption && resume);
    const dropdowns: FieldPlan[] = [];
    for (const plan of plans) {
      const { field, el } = plan;
      if (field.type === 'file' || outcomes.has(plan)) continue;
      if (field.semanticKey && !isAutofillFieldEnabled(field.semanticKey, profile)) {
        outcomes.set(plan, { status: 'review', value: '', reason: 'Disabled in Fields to autofill settings.' });
      } else if (doc && el && isCustomDropdown(el)) dropdowns.push(plan);
      else outcomes.set(plan, fillPlain(plan, doc, profile, allowResumeAsk));
    }

    // Phase 2: Custom dropdowns have to be opened one at a time (also keeps existing non-empty values).
    for (const plan of dropdowns) outcomes.set(plan, await fillDropdown(plan, doc!, profile, allowResumeAsk));

    // Phase 3: Known values no option spells out: ask for the closest option, all questions at once.
    const asks = [...outcomes].filter((e): e is [FieldPlan, Extract<Outcome, { status: 'ask' }>] => e[1].status === 'ask');
    const picks = await Promise.all(
      asks.map(([{ field }, ask]) => (onResolveOption ? onResolveOption(field.label, ask.known, ask.options).catch(() => null) : null)),
    );
    for (let i = 0; i < asks.length; i++) {
      const [plan, ask] = asks[i];
      const other = OTHER_IS_TRUE.test(plan.field.semanticKey ?? '') ? ask.options.find((o) => OTHER_OPTION.test(o)) : undefined;
      const choice = validateOption(picks[i], ask.options) ?? other;
      if (!choice) outcomes.set(plan, { status: 'missing', reason: 'Could not match your saved value to one of the options.' });
      else if (plan.el && isCustomDropdown(plan.el)) outcomes.set(plan, await fillDropdown({ ...plan, explicit: choice }, doc!, profile));
      else outcomes.set(plan, fillPlain({ ...plan, explicit: choice }, doc, profile));
    }

    // Phase 4: Frameworks can throw a value away again: look once more, retry once (never touch KEPT/parsed values).
    if (doc) {
      await nextTask();
      const lost = [...outcomes].filter(
        ([plan, o]) => o.status === 'filled' && o.note !== KEPT && !stillHolds(plan, o.value, doc),
      );
      for (const [plan, o] of lost) if (o.status === 'filled' && plan.el && !isCustomDropdown(plan.el)) writeControl(plan, o.value, doc);
      if (lost.length) await nextTask();
      for (const [plan, o] of lost) {
        if (o.status === 'filled' && !stillHolds(plan, o.value, doc)) {
          outcomes.set(plan, { status: 'review', value: o.value, reason: 'The page did not keep this value. Please enter it yourself.' });
        }
      }
    }

    const details: FieldFillDetail[] = [];
    const missingFields: string[] = [];
    let filledCount = 0;
    for (const plan of plans) {
      const { field } = plan;
      const o = outcomes.get(plan)!;
      const base = { fieldId: field.id, label: field.label };
      if (o.status === 'filled') {
        filledCount += 1;
        details.push({ ...base, value: o.value, status: 'FILLED', ...(o.note ? { reason: o.note } : {}) });
      } else if (o.status === 'review') {
        if (field.required && field.type !== 'file' && plan.el && !controlValue(plan.el)) missingFields.push(field.label);
        details.push({ ...base, value: o.value, status: 'NEEDS_REVIEW', reason: o.reason });
      } else {
        if (field.required) missingFields.push(field.label);
        details.push({
          ...base,
          value: '',
          status: 'MISSING_DATA',
          reason: (o.status === 'missing' && o.reason) || 'No matching profile data or approved answer available.',
        });
      }
    }

    return {
      platform: this.platform,
      filledCount,
      totalFields: schema.fields.length,
      details,
      missingFields,
      warnings,
    };
  }

  getFormStatus(doc?: Document): FormStatusResult {
    const hasFields = Boolean(doc?.querySelector('form, input, textarea, select'));
    return { ready: hasFields, stepSignature: hasFields ? 'form-ready' : 'empty' };
  }

  triggerApply(_doc?: Document): TriggerActionResult {
    return { triggered: false };
  }

  triggerNextStep(_doc?: Document): TriggerActionResult {
    return { triggered: false };
  }

  async prepareForm(_doc?: Document): Promise<boolean> {
    return false;
  }

  async advanceToNextStep(_doc?: Document): Promise<StepAdvanceResult> {
    return { advanced: false };
  }

  async validateForm(doc?: Document): Promise<ValidationResult> {
    const schema = await this.detectForm(doc);
    const missingRequiredFields: string[] = [];
    const warnings: string[] = [];

    if (schema.hasCaptcha) {
      warnings.push('CAPTCHA present — manual completion required.');
    }

    if (doc) {
      for (const field of schema.fields) {
        if (!field.required || !field.selectorHint) continue;
        const el = fieldElements.get(field) ?? querySelectorDeep(doc, field.selectorHint);
        if (!el) continue;
        const empty = isInput(el, 'radio') ? !checkedRadio(el, doc) : !controlValue(el);
        if (empty) {
          missingRequiredFields.push(field.label);
        }
      }
    }

    return {
      valid: missingRequiredFields.length === 0 && !schema.hasCaptcha,
      missingRequiredFields,
      warnings,
    };
  }

  async submitApplication(
    mode: AutomationMode,
    explicitUserApproval: boolean,
    doc?: Document,
  ): Promise<SubmissionResult> {
    const validation = await this.validateForm(doc);
    if (!validation.valid) {
      return {
        submitted: false,
        mode,
        status: 'BLOCKED',
        message: `Cannot submit: missing required fields (${validation.missingRequiredFields.join(', ')}) or verification gate present.`,
      };
    }

    if (mode === 'AUTOFILL' || !this.supportsAutoSubmit) {
      return {
        submitted: false,
        mode,
        status: 'MANUAL_REQUIRED',
        message: `${this.displayName} is configured for user-controlled manual submission after autofill.`,
      };
    }

    if (!explicitUserApproval) {
      return {
        submitted: false,
        mode,
        status: 'AWAITING_APPROVAL',
        message: 'Explicit user approval is required before submitting this application.',
      };
    }

    if (mode === 'APPROVAL') {
      return {
        submitted: false,
        mode,
        status: 'AWAITING_APPROVAL',
        message: 'Approval mode stages the application for final user click.',
      };
    }

    // RESTRICTED_AUTOMATION with explicitUserApproval === true and supportsAutoSubmit === true
    if (doc) {
      const submitBtn = doc.querySelector(
        'button[type="submit"], input[type="submit"]',
      ) as HTMLElement | null;
      if (submitBtn) {
        submitBtn.click();
        return {
          submitted: true,
          mode,
          status: 'SUBMITTED',
          message: `Triggered guarded submission on ${this.displayName}.`,
        };
      }
    }

    return {
      submitted: false,
      mode,
      status: 'MANUAL_REQUIRED',
      message: 'Submit button not found automatically; please submit manually.',
    };
  }
}
