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

import { formatDateForControl, isPresentDate, monthCandidates, monthName, yearOf } from './dates';

function escapeCssAttr(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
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
  const radios = rawRadios.filter((r): r is HTMLInputElement => r instanceof HTMLInputElement);
  const options = radios.map((r) => getRadioOptionLabel(r, doc)).filter(Boolean);

  let questionLabel = '';
  if (fieldset) {
    const titleEl = fieldset.querySelector(
      'legend, [data-test-form-builder-radio-button-form-component__title], .fb-dash-form-element__label, [aria-hidden="true"]',
    );
    questionLabel = titleEl?.textContent?.replace(/\s+/g, ' ').trim() || '';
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
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel?.trim()) return ariaLabel.trim();

  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const labelEl = doc.getElementById(labelledBy);
    if (labelEl?.textContent?.trim()) return labelEl.textContent.trim();
  }

  const id = el.getAttribute('id');
  if (id) {
    const explicitLabel = doc.querySelector(`label[for="${escapeCssAttr(id)}"]`);
    if (explicitLabel?.textContent?.trim()) return explicitLabel.textContent.trim();
  }

  const parentLabel = el.closest('label');
  if (parentLabel?.textContent?.trim()) return parentLabel.textContent.trim();

  const placeholder = el.getAttribute('placeholder');
  if (placeholder?.trim()) return placeholder.trim();

  const name = el.getAttribute('name');
  if (name?.trim()) return name.trim();

  return 'Unnamed Field';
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

const PLACEHOLDER_VALUES = /^(company|extracted from resume|not specified)$/i;

export function inferSemanticKey(label: string, name: string, type: string, section?: FormSection): string | undefined {
  const combined = `${label} ${name}`.toLowerCase();
  if (section) {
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
  if (combined.includes('cover letter') || combined.includes('cover_letter')) return 'coverLetter';
  if (type === 'file' || combined.includes('resume') || combined.includes('cv')) return 'resume';
  if (combined.includes('first name') || combined.includes('first_name')) return 'firstName';
  if (combined.includes('last name') || combined.includes('last_name')) return 'lastName';
  if (combined.includes('full name') || combined.trim() === 'name') return 'fullName';
  if (combined.includes('email')) return 'email';
  if (
    (combined.includes('country') && (combined.includes('code') || combined.includes('phone') || combined.includes('dial'))) ||
    combined.includes('dial_code') ||
    combined.includes('countrycode')
  ) {
    return 'phoneCountryCode';
  }
  if (combined.includes('phone') || combined.includes('mobile')) return 'phone';
  if (combined.includes('linkedin')) return 'linkedinUrl';
  if (combined.includes('github')) return 'githubUrl';
  if (combined.includes('portfolio') || combined.includes('website')) return 'portfolioUrl';
  if (combined.includes('school') || combined.includes('university') || combined.includes('college') || combined.includes('institution')) return 'educationSchool';
  if (combined.includes('degree')) return 'educationDegree';
  if (combined.includes('discipline') || combined.includes('major') || combined.includes('field of study') || combined.includes('field_of_study')) return 'educationFieldOfStudy';
  if ((combined.includes('start') && combined.includes('month')) || combined.includes('start_month')) return 'educationStartMonth';
  if ((combined.includes('start') && combined.includes('year')) || combined.includes('start_year')) return 'educationStartYear';
  if (((combined.includes('end') || combined.includes('grad')) && combined.includes('month')) || combined.includes('end_month')) return 'educationEndMonth';
  if (((combined.includes('end') || combined.includes('grad')) && combined.includes('year')) || combined.includes('end_year')) return 'educationEndYear';
  if (combined.includes('location') || combined.includes('city')) return 'location';
  if (combined.includes('company') || combined.includes('current employer')) return 'currentCompany';
  if (combined.includes('title') || combined.includes('designation')) return 'currentDesignation';
  if (combined.includes('salary') || combined.includes('compensation')) return 'expectedSalary';
  if (combined.includes('notice')) return 'noticePeriod';
  if (isInternshipCountQuestion(combined)) return 'internshipCount';
  if (
    !INTERN_TOKEN_REGEX.test(combined) &&
    (combined.includes('years of experience') || combined.includes('experience'))
  ) {
    return 'experienceYears';
  }
  return undefined;
}

/**
 * `index` is which repeated block of the form this field is in (1st, 2nd... "Work Experience" entry), so the
 * 2nd block gets the 2nd job and the 2nd school instead of repeating the first.
 */
export function mapSemanticValue(
  semanticKey: string | undefined,
  profile: CandidateProfileDto,
  index = 0,
): string | undefined {
  if (!semanticKey) return undefined;
  const parts = (profile.fullName || '').trim().split(/\s+/);
  const edu = profile.educations?.[index];
  const exp = profile.experiences?.[index];
  const expEndsPresent = Boolean(exp && (exp.isCurrent || isPresentDate(exp.endDate)));
  const usable = (v?: string | null) => (v && !PLACEHOLDER_VALUES.test(v.trim()) ? v.trim() : undefined);
  switch (semanticKey) {
    case 'firstName':
      return parts[0] || undefined;
    case 'lastName':
      return parts.length > 1 ? parts.slice(1).join(' ') : undefined;
    case 'fullName':
      return profile.fullName || undefined;
    case 'email':
      return profile.email || undefined;
    case 'phoneCountryCode': {
      const dialMatch = (profile.phone || '').match(/^\+\d{1,3}/);
      if (dialMatch) return dialMatch[0];
      const locParts = (profile.location || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return locParts[locParts.length - 1] || undefined;
    }
    case 'phone':
      return profile.phone || undefined;
    case 'linkedinUrl':
      return profile.linkedinUrl || undefined;
    case 'githubUrl':
      return profile.githubUrl || undefined;
    case 'portfolioUrl':
      return profile.portfolioUrl || undefined;
    case 'location':
      return profile.location || undefined;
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
      const cur = profile.experiences?.find((e) => e.isCurrent) ?? profile.experiences?.[0];
      return usable(cur?.company);
    }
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
  const proto =
    target instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : target instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor?.set) {
    descriptor.set.call(target, value);
  } else {
    target.value = value;
  }
  target.dispatchEvent(new Event('input', { bubbles: true }));
  target.dispatchEvent(new Event('change', { bubbles: true }));
  if (shouldBlur) {
    target.dispatchEvent(new Event('blur', { bubbles: true }));
  }
}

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

function getScopedOptionNodes(el: HTMLElement, doc: Document): HTMLElement[] {
  const controlledId = el.getAttribute('aria-controls') || el.getAttribute('aria-owns');
  if (controlledId) {
    const controlled = doc.getElementById(controlledId);
    if (controlled) {
      const scoped = Array.from(controlled.querySelectorAll(OPTION_SELECTORS)).filter(
        (n): n is HTMLElement => n instanceof HTMLElement,
      );
      if (scoped.length > 0) return scoped;
    }
  }

  const { shell } = getSelectWrapper(el);
  if (shell) {
    const localOpts = Array.from(shell.querySelectorAll(OPTION_SELECTORS)).filter(
      (n): n is HTMLElement => n instanceof HTMLElement,
    );
    if (localOpts.length > 0) return localOpts;
  }

  const menus = Array.from(
    doc.querySelectorAll('[role="listbox"], [data-automation-widget="wd-popup"], .select__menu, [class*="-menu"]'),
  ).filter(
    (m): m is HTMLElement => m instanceof HTMLElement && m.offsetParent !== null,
  );
  const activeMenu = menus[menus.length - 1];
  if (activeMenu) {
    return Array.from(activeMenu.querySelectorAll(OPTION_SELECTORS)).filter(
      (n): n is HTMLElement => n instanceof HTMLElement,
    );
  }

  return Array.from(doc.querySelectorAll(OPTION_SELECTORS)).filter(
    (n): n is HTMLElement => n instanceof HTMLElement && n.offsetParent !== null,
  );
}

export async function closeDropdown(el: HTMLElement, doc: Document): Promise<void> {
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
  await new Promise((r) => setTimeout(r, 120));
}

export async function openDropdownAndReadOptions(
  el: HTMLElement,
  doc: Document,
  searchQuery?: string,
): Promise<{ options: HTMLElement[]; texts: string[] }> {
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
    await new Promise((r) => setTimeout(r, 80));
  }

  if (el.getAttribute('aria-expanded') !== 'true') {
    el.focus();
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true }));
  }

  if (searchQuery !== undefined && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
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

  const maxWaitMs = searchQuery !== undefined ? 1050 : 250;
  const stepMs = 150;
  const needle = searchQuery?.trim().toLowerCase() || '';
  let optionNodes: HTMLElement[] = [];
  for (let waited = 0; waited < maxWaitMs; waited += stepMs) {
    await new Promise((r) => setTimeout(r, stepMs));
    optionNodes = getScopedOptionNodes(el, doc);
    const hasLoadingOnly =
      optionNodes.length === 1 && /loading/i.test(optionNodes[0].textContent || '');
    if (hasLoadingOnly) continue;
    if (searchQuery === undefined && optionNodes.length > 0) break;
    if (needle && optionNodes.some((o) => (o.textContent || '').toLowerCase().includes(needle))) {
      break;
    }
  }

  const texts = optionNodes
    .map((n) => n.textContent?.trim() || '')
    .filter((t) => t && !/^loading/i.test(t))
    .slice(0, 250);

  return { options: optionNodes, texts };
}

export abstract class BaseATSAdapter implements ATSAdapter {
  abstract readonly platform: ATSPlatform;
  abstract readonly displayName: string;
  abstract readonly supportsAutoSubmit: boolean;

  abstract detect(url: string, doc?: Document): Promise<boolean>;
  abstract extractJobDetails(url: string, doc?: Document): Promise<JobDetails>;

  protected detectCaptchaOrAuth(doc?: Document): { hasCaptcha: boolean; requiresAuth: boolean } {
    if (!doc) return { hasCaptcha: false, requiresAuth: false };
    const html = doc.body?.innerHTML?.toLowerCase() ?? '';
    const hasCaptcha =
      html.includes('g-recaptcha') ||
      html.includes('h-captcha') ||
      html.includes('cf-turnstile') ||
      Boolean(
        doc.querySelector(
          'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], img[src*="captcha" i], canvas[id*="captcha" i], input[name*="captcha" i], input[id*="captcha" i]',
        ),
      );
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
    const form = doc.querySelector('form') ?? doc.body;
    const screenText = (doc.querySelector('main, form')?.textContent || doc.body?.innerText || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 4500);
    const elements = Array.from(
      form.querySelectorAll('input, textarea, select'),
    ) as HTMLElement[];

    const fields: FormField[] = [];
    const customQuestions: FormField[] = [];
    const seenIds = new Set<string>();

    for (let index = 0; index < elements.length; index++) {
      const el = elements[index];
      const inputType = (el.getAttribute('type') || el.tagName.toLowerCase()).toLowerCase();
      if (['hidden', 'submit', 'button', 'reset'].includes(inputType)) continue;

      if (inputType === 'radio' && el instanceof HTMLInputElement) {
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
        fields.push(field);
        if (!semanticKey) customQuestions.push(field);
        continue;
      }

      const id = el.getAttribute('id') || el.getAttribute('name') || `${this.platform.toLowerCase()}-field-${index}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      const label = resolveElementLabel(el, doc);
      const name = el.getAttribute('name') || id;
      const required =
        el.hasAttribute('required') ||
        el.getAttribute('aria-required') === 'true' ||
        label.includes('*');

      let type: FormFieldType = 'text';
      if (el.tagName.toLowerCase() === 'textarea') type = 'textarea';
      else if (el.tagName.toLowerCase() === 'select' || el.getAttribute('role') === 'combobox') type = 'select';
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
        (el.getAttribute('role') === 'combobox' || el.getAttribute('role') === 'listbox') &&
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
        semanticKey,
        selectorHint: `[data-applypilot-field="${stampId}"]`,
      };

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

  async fillApplication(
    profile: CandidateProfileDto,
    resume: ResumeDto | null,
    answers: Record<string, string> = {},
    doc?: Document,
    onResolveOption?: (label: string, targetValue: string, options: string[]) => Promise<string | null>,
  ): Promise<FillResult> {
    const schema = await this.detectForm(doc);
    const details: FieldFillDetail[] = [];
    const missingFields: string[] = [];
    const warnings: string[] = [];

    if (schema.hasCaptcha) {
      warnings.push('CAPTCHA detected on page. User must complete verification manually.');
    }
    if (schema.requiresAuth) {
      warnings.push('Authentication required before accessing full application form.');
    }

    let filledCount = 0;

    // A repeated entry (Work Experience #2, Education #2) starts when a slot already filled in the current entry
    // comes up again. "Start Month"+"Start Year" and a single "Start Date" cover the same slot, so entries that
    // mix those shapes are still told apart.
    const blocks: Record<string, { idx: number; seen: Set<string> }> = {};
    const blockIndexFor = (key?: string): number => {
      const m = key?.match(/^(experience|education)(.+?)(Month|Year|Date)?$/);
      if (!m) return 0;
      const [, group, slot, part] = m;
      const tokens = (part === 'Month' ? ['M'] : part === 'Year' ? ['Y'] : part === 'Date' ? ['M', 'Y'] : ['-']).map(
        (p) => `${slot}:${p}`,
      );
      const b = (blocks[group] ??= { idx: 0, seen: new Set<string>() });
      if (tokens.some((t) => b.seen.has(t))) {
        b.idx += 1;
        b.seen.clear();
      }
      tokens.forEach((t) => b.seen.add(t));
      return b.idx;
    };
    for (const field of schema.fields) {
      const blockIndex = blockIndexFor(field.semanticKey);
      if (field.type === 'file') {
        if (field.semanticKey === 'coverLetter') {
          details.push({
            fieldId: field.id,
            label: field.label,
            value: '',
            status: 'NEEDS_REVIEW',
            reason: 'Optional cover letter left for manual attachment.',
          });
          continue;
        }
        if (doc && resume?.fileBase64 && field.selectorHint && typeof DataTransfer !== 'undefined') {
          const el = querySelectorDeep(doc, field.selectorHint);
          if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'file') {
            try {
              const binary = atob(resume.fileBase64);
              const bytes = new Uint8Array(binary.length);
              for (let i = 0; i < binary.length; i++) {
                bytes[i] = binary.charCodeAt(i);
              }
              const rawType = (resume.fileType || '').toLowerCase();
              const isDocx = rawType.includes('docx') || rawType.includes('wordprocessingml');
              const mimeType = isDocx
                ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                : 'application/pdf';
              const safeName = (resume.fileName || (isDocx ? 'resume.docx' : 'resume.pdf'))
                .replace(/^.*[\\/]/, '')
                .replace(/[\u0000-\u001f\u007f"\\/:*?<>|]/g, '_')
                .slice(0, 120) || (isDocx ? 'resume.docx' : 'resume.pdf');
              const dt = new DataTransfer();
              dt.items.add(new File([bytes], safeName, { type: mimeType }));
              el.files = dt.files;
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
              filledCount += 1;
              details.push({
                fieldId: field.id,
                label: field.label,
                value: safeName,
                status: 'FILLED',
              });
              continue;
            } catch {
              // Fall through to manual attachment guidance if base64 payload is malformed
            }
          }
        }
        details.push({
          fieldId: field.id,
          label: field.label,
          value: resume ? resume.fileName : '',
          status: resume ? 'NEEDS_REVIEW' : 'MISSING_DATA',
          reason: resume
            ? `Resume "${resume.fileName}" ready — attach manually if portal blocks scripted upload.`
            : 'No resume selected. Upload or select a resume in ApplyJobs.',
        });
        if (!resume && field.required) missingFields.push(field.label);
        continue;
      }

      const explicitAnswer = answers[field.id] ?? answers[field.label] ?? answers[field.name];
      const semanticValue = mapSemanticValue(field.semanticKey, profile, blockIndex);
      const hintEl = doc && field.selectorHint ? querySelectorDeep(doc, field.selectorHint) : null;
      let valueToSet: string | undefined = semanticValue ?? explicitAnswer;
      // Whole-date controls ("Start date") take the date in the shape that control expects (type=month, MM/YYYY...).
      const dateKey = field.semanticKey?.match(/(Start|End)Date$/);
      if (dateKey && semanticValue) {
        valueToSet = formatDateForControl(semanticValue, dateKey[1] === 'Start' ? 'start' : 'end', {
          type: hintEl?.getAttribute('type') || undefined,
          placeholder: hintEl?.getAttribute('placeholder') || field.placeholder,
        });
      }
      const monthCands =
        field.semanticKey?.endsWith('Month') && valueToSet ? monthCandidates(valueToSet).map((c) => c.toLowerCase()) : [];
      const isInteractiveDropdown =
        Boolean(hintEl || (doc && field.selectorHint)) &&
        (field.type === 'select' ||
          (field.type === 'radio' && Boolean(field.options?.length)) ||
          hintEl?.getAttribute('role') === 'combobox' ||
          hintEl?.getAttribute('role') === 'listbox' ||
          hintEl?.getAttribute('aria-haspopup') === 'listbox');

      if (!valueToSet && !(isInteractiveDropdown && onResolveOption)) {
        if (field.required) missingFields.push(field.label);
        details.push({
          fieldId: field.id,
          label: field.label,
          value: '',
          status: 'MISSING_DATA',
          reason: 'No matching profile data or approved answer available.',
        });
        continue;
      }

      let resolvedFinalValue: string | undefined = valueToSet;

      if (doc && field.selectorHint) {
        const target = (hintEl ?? querySelectorDeep(doc, field.selectorHint)) as
          | HTMLInputElement
          | HTMLTextAreaElement
          | HTMLSelectElement
          | null;
        const targetDoc = target?.ownerDocument || doc;
        if (target) {
          if (
            target.getAttribute('role') === 'combobox' ||
            target.getAttribute('role') === 'listbox' ||
            target.getAttribute('aria-haspopup') === 'listbox'
          ) {
            let match: HTMLElement | undefined;

            if (field.semanticKey === 'educationSchool') {
              // Step 1: Search by full college name or first word; Step 2: If no exact/genuine match, select "Other"; Step 3: Otherwise leave blank.
              const collegeQuery = (valueToSet || '').trim();
              if (collegeQuery) {
                const keywords = collegeQuery
                  .toLowerCase()
                  .split(/[\s,.-]+/)
                  .filter(
                    (w) =>
                      w.length >= 3 &&
                      !/^(university|institute|college|school|technology|engineering|of|the|and|in|other)$/i.test(w),
                  );
                const firstWord = keywords[0] || collegeQuery.split(/\s+/)[0] || collegeQuery;

                let { options } = await openDropdownAndReadOptions(target, doc, collegeQuery);
                let nonOther = options.filter((o) => !/^(other|not listed)$/i.test(o.textContent?.trim() || ''));
                match =
                  nonOther.find((o) => o.textContent?.trim().toLowerCase() === collegeQuery.toLowerCase()) ||
                  nonOther.find((o) => o.textContent?.trim().toLowerCase().includes(collegeQuery.toLowerCase()));

                if (!match && firstWord.toLowerCase() !== collegeQuery.toLowerCase()) {
                  await closeDropdown(target, doc);
                  ({ options } = await openDropdownAndReadOptions(target, doc, firstWord));
                  nonOther = options.filter((o) => !/^(other|not listed)$/i.test(o.textContent?.trim() || ''));
                  match =
                    nonOther.find((o) => o.textContent?.trim().toLowerCase() === collegeQuery.toLowerCase()) ||
                    nonOther.find((o) => o.textContent?.trim().toLowerCase().includes(collegeQuery.toLowerCase())) ||
                    nonOther.find((o) => keywords.length > 0 && keywords.every((kw) => (o.textContent || '').toLowerCase().includes(kw)));
                }
              }

              if (!match) {
                // College not matched -> explicitly search and select "Other"
                await closeDropdown(target, doc);
                let { options } = await openDropdownAndReadOptions(target, doc, 'Other');
                match =
                  options.find((o) => o.textContent?.trim().toLowerCase() === 'other') ||
                  options.find((o) => /\b(other|not listed|school not listed)\b/i.test(o.textContent?.trim() || ''));

                if (!match) {
                  await closeDropdown(target, doc);
                  ({ options } = await openDropdownAndReadOptions(target, doc, 'Not Listed'));
                  match = options.find((o) => /\b(other|not listed)\b/i.test(o.textContent?.trim() || ''));
                }
              }
              // If still no match (neither college nor "Other" exists), match remains undefined so field is left blank
            } else {
              // Standard dropdown/combobox: read live options, exact match first, otherwise ALWAYS ask Gemini/LLM, then Other fallback!
              let { options, texts } = await openDropdownAndReadOptions(target, doc);
              if (options.length === 0 && valueToSet) {
                ({ options, texts } = await openDropdownAndReadOptions(target, doc, valueToSet));
              }

              if (valueToSet) {
                match = options.find((o) => o.textContent?.trim().toLowerCase() === valueToSet.toLowerCase());
              }
              if (!match && monthCands.length) {
                match = options.find((o) => monthCands.includes((o.textContent || '').trim().toLowerCase()));
              }

              if (!match && texts.length > 0 && onResolveOption) {
                const resolvedText = await onResolveOption(field.label, valueToSet || '', texts);
                if (resolvedText) {
                  match =
                    options.find((o) => o.textContent?.trim().toLowerCase() === resolvedText.toLowerCase()) ||
                    options.find((o) => o.textContent?.trim().toLowerCase().includes(resolvedText.toLowerCase()));
                }
              }

              if (!match && valueToSet) {
                match = options.find((o) => o.textContent?.trim().toLowerCase().includes(valueToSet.toLowerCase()));
              }

              if (!match) {
                match =
                  options.find((o) => o.textContent?.trim().toLowerCase() === 'other') ||
                  options.find((o) => /\b(other|not listed)\b/i.test(o.textContent?.trim() || ''));
              }
            }

            if (match) {
              resolvedFinalValue = match.textContent?.trim() || valueToSet;
              match.scrollIntoView({ block: 'nearest' });
              simulateRealClick(match);
              await new Promise((r) => setTimeout(r, 150));
              await closeDropdown(target, targetDoc);
            } else {
              await closeDropdown(target, targetDoc);
              if (field.required) missingFields.push(field.label);
              details.push({
                fieldId: field.id,
                label: field.label,
                value: '',
                status: 'MISSING_DATA',
                reason: 'Could not select a matching dropdown option.',
              });
              continue;
            }
          } else if (target instanceof HTMLSelectElement) {
            const optTexts = Array.from(target.options).map((o) => o.text.trim()).filter(Boolean);
            // Month dropdowns spell months many ways ("June", "Jun", "6", "06", "06 - June"): match them all.
            let monthOpt: HTMLOptionElement | undefined;
            if (monthCands.length) {
              const opts = Array.from(target.options);
              monthOpt =
                opts.find((o) => monthCands.includes(o.text.trim().toLowerCase()) || monthCands.includes(o.value.trim().toLowerCase())) ||
                opts.find((o) => monthCands.slice(0, 2).some((c) => new RegExp(`\\b${c}\\b`, 'i').test(o.text)));
            }
            let matchOpt: HTMLOptionElement | undefined = monthOpt ?? (valueToSet
              ? Array.from(target.options).find(
                  (o) =>
                    o.text.trim().toLowerCase() === valueToSet.toLowerCase() ||
                    o.value.trim().toLowerCase() === valueToSet.toLowerCase(),
                )
              : undefined);
            if (!matchOpt && valueToSet) {
              const dialMatch = valueToSet.match(/\+\d{1,3}/);
              if (dialMatch) {
                const dial = dialMatch[0];
                matchOpt = Array.from(target.options).find(
                  (o) => o.text.includes(`(${dial})`) || o.text.includes(dial),
                );
              }
            }
            if (!matchOpt && onResolveOption && optTexts.length > 0) {
              const resolvedText = await onResolveOption(field.label, valueToSet || '', optTexts);
              if (resolvedText) {
                matchOpt =
                  Array.from(target.options).find(
                    (o) => o.text.trim().toLowerCase() === resolvedText.toLowerCase(),
                  ) ||
                  Array.from(target.options).find((o) =>
                    o.text.trim().toLowerCase().includes(resolvedText.toLowerCase()),
                  );
              }
            }
            if (!matchOpt && valueToSet) {
              matchOpt = Array.from(target.options).find((o) =>
                o.text.toLowerCase().includes(valueToSet.toLowerCase()),
              );
            }
            if (matchOpt) {
              resolvedFinalValue = matchOpt.text.trim();
              setNativeControlValue(target, matchOpt.value);
            } else {
              const currentSelected = target.options[target.selectedIndex];
              const currentText = currentSelected?.text.trim() || '';
              if (
                currentText &&
                !/^(select|choose|--|please select)/i.test(currentText)
              ) {
                resolvedFinalValue = currentText;
              } else {
                if (field.required) missingFields.push(field.label);
                details.push({
                  fieldId: field.id,
                  label: field.label,
                  value: '',
                  status: 'MISSING_DATA',
                });
                continue;
              }
            }
          } else if (target instanceof HTMLInputElement && target.type === 'radio') {
            const scope = target.closest('.jobs-easy-apply-modal, [role="dialog"], dialog, form') ?? targetDoc.body;
            const group = extractRadioGroupInfo(target, targetDoc, scope);
            const optTexts = group.options.length > 0 ? group.options : field.options ?? [];
            let chosenLabel = valueToSet;
            const lowerVal = (valueToSet || '').trim().toLowerCase();

            let radioMatch = lowerVal
              ? group.radios.find((r) => {
                  const lbl = getRadioOptionLabel(r, targetDoc).toLowerCase();
                  return lbl === lowerVal || r.value.toLowerCase() === lowerVal;
                })
              : undefined;

            if (!radioMatch && onResolveOption && optTexts.length > 0) {
              const resolvedText = await onResolveOption(field.label, valueToSet || '', optTexts);
              if (resolvedText) {
                chosenLabel = resolvedText;
                const rLower = resolvedText.trim().toLowerCase();
                radioMatch =
                  group.radios.find((r) => getRadioOptionLabel(r, targetDoc).toLowerCase() === rLower) ||
                  group.radios.find((r) => getRadioOptionLabel(r, targetDoc).toLowerCase().includes(rLower));
              }
            }

            if (!radioMatch && lowerVal) {
              radioMatch = group.radios.find((r) => {
                const lbl = getRadioOptionLabel(r, targetDoc).toLowerCase();
                return lbl.includes(lowerVal) || lowerVal.includes(lbl);
              });
            }

            if (radioMatch) {
              resolvedFinalValue = getRadioOptionLabel(radioMatch, targetDoc) || chosenLabel || valueToSet;
              const radioId = radioMatch.getAttribute('id');
              const clickTarget =
                (radioId ? targetDoc.querySelector(`label[for="${escapeCssAttr(radioId)}"]`) : null) ||
                radioMatch.closest('label') ||
                radioMatch;
              radioMatch.checked = true;
              simulateRealClick(clickTarget);
              if (clickTarget !== radioMatch) {
                radioMatch.dispatchEvent(new Event('input', { bubbles: true }));
                radioMatch.dispatchEvent(new Event('change', { bubbles: true }));
              }
            } else {
              if (field.required) missingFields.push(field.label);
              details.push({
                fieldId: field.id,
                label: field.label,
                value: '',
                status: 'MISSING_DATA',
                reason: 'Could not match a radio option.',
              });
              continue;
            }
          } else if (target instanceof HTMLInputElement && target.type === 'checkbox') {
            if (!valueToSet) continue;
            target.checked = valueToSet.toLowerCase() === 'true' || valueToSet.toLowerCase() === 'yes';
            target.dispatchEvent(new Event('input', { bubbles: true }));
            target.dispatchEvent(new Event('change', { bubbles: true }));
          } else if (valueToSet) {
            let v = valueToSet;
            // A plain month box (type=number, "MM" placeholder) wants 6 / 06, not "June".
            if (monthCands.length && target instanceof HTMLInputElement) {
              const ph = (target.placeholder || '').toLowerCase();
              if (target.type === 'number' || /^(mm|m)$/.test(ph) || target.maxLength === 2) {
                v = /^mm$/.test(ph) || target.maxLength === 2 ? monthCands[3] : monthCands[2];
              }
            }
            setNativeControlValue(target, v);
            resolvedFinalValue = v;
          }
        }
      }

      if (!resolvedFinalValue) {
        if (field.required) missingFields.push(field.label);
        details.push({
          fieldId: field.id,
          label: field.label,
          value: '',
          status: 'MISSING_DATA',
        });
        continue;
      }

      filledCount += 1;
      details.push({
        fieldId: field.id,
        label: field.label,
        value: resolvedFinalValue,
        status: 'FILLED',
      });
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
        const el = doc.querySelector(field.selectorHint) as
          | HTMLInputElement
          | HTMLTextAreaElement
          | HTMLSelectElement
          | null;
        if (!el) continue;
        const empty =
          el instanceof HTMLInputElement && el.type === 'file'
            ? (el.files?.length ?? 0) === 0
            : !el.value?.trim();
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
