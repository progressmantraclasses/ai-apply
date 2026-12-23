import type {
  ATSPlatform,
  FormField,
  FormFieldType,
  FormSchema,
  FormStatusResult,
  JobDetails,
  TriggerActionResult,
} from '@applypilot/shared-types';
import {
  BaseATSAdapter,
  closeDropdown,
  extractRadioGroupInfo,
  fallbackFieldId,
  inferSemanticKey,
  detectFormSection,
  isUnseenTextControl,
  lengthLimit,
  openDropdownAndReadOptions,
  rememberElement,
  querySelectorAllDeep,
  resolveElementLabel,
  simulateRealClick,
} from './base';

function isVisibleControl(el: Element): boolean {
  if (typeof HTMLElement !== 'undefined' && !(el instanceof HTMLElement)) return false;
  const h = el as HTMLElement;
  const style = h.ownerDocument?.defaultView?.getComputedStyle?.(h);
  if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) {
    return false;
  }
  const rect = h.getBoundingClientRect?.();
  if (rect && rect.width === 0 && rect.height === 0 && h.offsetParent === null) {
    return false;
  }
  return true;
}

function resolveWorkdaySemanticKey(el: Element, label: string, name: string, type: string): string | undefined {
  const autoId = (el.getAttribute('data-automation-id') || '').toLowerCase();
  if (autoId.includes('firstname')) return 'firstName';
  if (autoId.includes('lastname')) return 'lastName';
  if (autoId.includes('country-phone-code') || autoId.includes('phonecode')) return 'phoneCountryCode';
  if (autoId.includes('phone-number') || autoId.includes('phonenumber')) return 'phone';
  if (autoId.includes('city')) return 'location';
  if (autoId.includes('school')) return 'educationSchool';
  if (autoId.includes('degree')) return 'educationDegree';
  if (autoId.includes('fieldofstudy')) return 'educationFieldOfStudy';
  if (autoId.includes('file-upload')) return 'resume';
  return inferSemanticKey(label, `${name} ${autoId}`, type, detectFormSection(el));
}

function resolveWorkdayLabel(el: Element, doc: Document): string {
  const direct = resolveElementLabel(el, doc);
  if (direct && direct !== 'Unnamed Field') {
    return direct.replace(/\s*\*\s*$/, '').trim();
  }
  const fieldWrap = el.closest(
    '[data-automation-id^="formField"], [data-automation-id*="Section"], fieldset, .css-1n7v3ny-container',
  );
  const labelNode = fieldWrap?.querySelector('label, [data-automation-id="fieldLabel"], legend');
  const wrapped = labelNode?.textContent?.replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim();
  if (wrapped) return wrapped;

  const autoId = el.getAttribute('data-automation-id');
  if (autoId) {
    return autoId
      .replace(/[-_]+/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .trim();
  }
  return 'Unnamed Field';
}

/**
 * Workday ATS Adapter
 *
 * Detection:
 *  - URLs matching `*.myworkdayjobs.com` or Workday `data-automation-id` attributes.
 * Multi-Step Flow:
 *  - Automatically clicks `Apply` -> `Apply Manually` when starting on a job listing,
 *    detects native inputs, Workday `button[aria-haspopup="listbox"]` dropdowns, radios, and resume upload,
 *    and advances pages via `Save and Continue` (`bottom-navigation-next-button`) up to Final Review (`Submit`).
 * Automation Policy:
 *  - Never bypasses Workday Sign In / MFA and never auto-clicks `Submit`.
 */
export class WorkdayAdapter extends BaseATSAdapter {
  readonly platform: ATSPlatform = 'WORKDAY';
  readonly displayName = 'Workday';
  readonly supportsAutoSubmit = false;

  async detect(url: string, doc?: Document): Promise<boolean> {
    if (url.toLowerCase().includes('myworkdayjobs.com')) return true;
    if (doc) {
      return Boolean(
        doc.querySelector(
          '[data-automation-id="jobPostingHeader"], [data-automation-id="applyManually"], [data-automation-id="bottom-navigation-next-button"]',
        ),
      );
    }
    return false;
  }

  override getFormStatus(doc?: Document): FormStatusResult {
    if (!doc) return { ready: false, stepSignature: 'no-doc' };

    const hasNextButton = Boolean(
      doc.querySelector('[data-automation-id="bottom-navigation-next-button"]'),
    );
    const hasSignIn =
      Boolean(doc.querySelector('[data-automation-id="signInSubmitButton"], [data-automation-id="createAccountSubmitButton"], input[type="password"]')) &&
      !hasNextButton;
    if (hasSignIn) {
      return {
        ready: false,
        stepSignature: 'auth-required',
        error: 'Sign in to your Workday account first, then run Auto-Fill again.',
      };
    }

    const applyManuallyBtn = doc.querySelector('[data-automation-id="applyManually"]');
    if (applyManuallyBtn && isVisibleControl(applyManuallyBtn)) {
      return { ready: false, stepSignature: 'apply-choice-open' };
    }

    const flowRoot =
      doc.querySelector('[data-automation-id="applyFlowPage"], [data-automation-id="jobApplicationPage"], main') ??
      doc.body;
    const controls = Array.from(
      flowRoot?.querySelectorAll('input, textarea, select, button[aria-haspopup="listbox"]') ?? [],
    ).filter((el) => {
      const t = (el.getAttribute('type') || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'search'].includes(t)) return false;
      const autoId = el.getAttribute('data-automation-id') || '';
      return !/keywordSearch|locationSearch/i.test(autoId);
    });

    if (controls.length === 0 && !hasNextButton) {
      return { ready: false, stepSignature: 'job-posting' };
    }

    const activeStep =
      doc.querySelector('[data-automation-id="progressBarActiveStep"], [aria-current="step"]')?.textContent?.trim() || '';
    const heading = flowRoot?.querySelector('h2, h3')?.textContent?.trim() || '';
    const nextBtn = doc.querySelector('[data-automation-id="bottom-navigation-next-button"]');
    const nextText = nextBtn?.textContent?.replace(/\s+/g, ' ').trim() || '';
    const atFinalReview =
      /\bsubmit\b/i.test(nextText) ||
      (/\breview\b/i.test(activeStep) && !/save and continue|next/i.test(nextText));

    const errorEl = doc.querySelector(
      '[data-automation-id="errorBanner"], [data-automation-id="fieldErrorMessage"], [data-automation-id="errorMessage"]',
    );

    const fieldSig = controls
      .map((el) => el.getAttribute('data-automation-id') || el.getAttribute('id') || el.getAttribute('name') || el.tagName)
      .join('|');

    return {
      ready: controls.length > 0 || atFinalReview,
      stepSignature: `${activeStep}::${heading}::${fieldSig}::${nextText}`,
      atFinalReview,
      error: errorEl?.textContent?.trim() || undefined,
    };
  }

  override triggerApply(doc?: Document): TriggerActionResult {
    if (!doc) return { triggered: false };

    const authCheck = this.getFormStatus(doc);
    if (authCheck.stepSignature === 'auth-required') {
      return { triggered: false, error: authCheck.error };
    }
    if (authCheck.ready) return { triggered: true };

    const applyManually = doc.querySelector('[data-automation-id="applyManually"]') as HTMLElement | null;
    if (applyManually && isVisibleControl(applyManually)) {
      applyManually.scrollIntoView({ block: 'center' });
      simulateRealClick(applyManually);
      return { triggered: true };
    }

    const applyBtn =
      (doc.querySelector('[data-automation-id="adventureButton"]') as HTMLElement | null) ||
      Array.from(doc.querySelectorAll('a, button')).find((el): el is HTMLElement => {
        if (!isVisibleControl(el)) return false;
        const txt = el.textContent?.replace(/\s+/g, ' ').trim() || '';
        return /^apply$/i.test(txt);
      }) ||
      null;

    if (!applyBtn) {
      return { triggered: false, error: 'Workday Apply button or active application step not found.' };
    }

    applyBtn.scrollIntoView({ block: 'center' });
    simulateRealClick(applyBtn);
    return { triggered: true };
  }

  override triggerNextStep(doc?: Document): TriggerActionResult {
    if (!doc) return { triggered: false };
    const status = this.getFormStatus(doc);
    if (status.atFinalReview) {
      return { triggered: false, atFinalReview: true };
    }

    const nextBtn =
      (doc.querySelector('[data-automation-id="bottom-navigation-next-button"]') as HTMLElement | null) ||
      Array.from(doc.querySelectorAll('button')).find((el): el is HTMLButtonElement => {
        if (!isVisibleControl(el)) return false;
        const txt = el.textContent?.replace(/\s+/g, ' ').trim() || '';
        return /^(save and continue|next|continue)$/i.test(txt);
      }) ||
      null;

    if (!nextBtn || !isVisibleControl(nextBtn)) {
      return { triggered: false };
    }

    const txt = nextBtn.textContent?.replace(/\s+/g, ' ').trim() || '';
    if (/\bsubmit\b/i.test(txt)) {
      return { triggered: false, atFinalReview: true };
    }

    nextBtn.scrollIntoView({ block: 'center' });
    simulateRealClick(nextBtn);
    return { triggered: true };
  }

  override async detectForm(doc?: Document, inspectOptions = false): Promise<FormSchema> {
    if (!doc) {
      return super.detectForm(doc, inspectOptions);
    }

    const status = this.getFormStatus(doc);
    if (!status.ready) {
      return {
        platform: this.platform,
        fields: [],
        customQuestions: [],
        hasCaptcha: false,
        requiresAuth: status.stepSignature === 'auth-required',
      };
    }

    const { hasCaptcha, requiresAuth } = this.detectCaptchaOrAuth(doc);
    const root =
      doc.querySelector('[data-automation-id="applyFlowPage"], [data-automation-id="jobApplicationPage"], main') ??
      doc.body;
    const screenText = (root?.textContent || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 4500);

    const elements = querySelectorAllDeep(
      root,
      'input, textarea, select, button[aria-haspopup="listbox"]',
    ) as HTMLElement[];

    const fields: FormField[] = [];
    const customQuestions: FormField[] = [];
    const seen = new Set<string>();

    for (let idx = 0; idx < elements.length; idx++) {
      const el = elements[idx];
      const tag = el.tagName.toLowerCase();
      const inputType = (el.getAttribute('type') || tag).toLowerCase();
      const autoId = el.getAttribute('data-automation-id') || '';

      if (tag !== 'button' && ['hidden', 'submit', 'button', 'reset', 'search'].includes(inputType)) continue;
      if (/keywordSearch|locationSearch/i.test(autoId) || el.closest('[role="search"], header, nav')) continue;

      if (isUnseenTextControl(el)) continue;

      if (inputType === 'radio') {
        const group = extractRadioGroupInfo(el as HTMLInputElement, doc, root);
        const radioKey = `radio:${group.groupKey}`;
        if (seen.has(radioKey)) continue;
        seen.add(radioKey);

        const wdStamp = `wd-radio-${idx}`;
        el.setAttribute('data-applypilot-wd', wdStamp);
        const semanticKey = resolveWorkdaySemanticKey(el, group.label, el.getAttribute('name') || group.groupKey, 'radio');
        const field: FormField = {
          id: group.groupKey,
          name: el.getAttribute('name') || group.groupKey,
          label: group.label,
          type: 'radio',
          required:
            el.hasAttribute('required') ||
            el.getAttribute('aria-required') === 'true' ||
            Boolean(el.closest('fieldset')?.querySelector('[aria-required="true"]')),
          options: group.options.length > 0 ? group.options : undefined,
          semanticKey,
          selectorHint: `[data-applypilot-wd="${wdStamp}"]`,
        };
        rememberElement(field, el);
        fields.push(field);
        if (!semanticKey) customQuestions.push(field);
        continue;
      }

      let label = resolveWorkdayLabel(el, doc);
      const id = el.getAttribute('id') || autoId || el.getAttribute('name') || fallbackFieldId('wd', idx, label);
      if (seen.has(id)) continue;
      seen.add(id);

      if (inputType === 'file' && (/unnamed|file upload/i.test(label) || /file-upload/i.test(id))) {
        label = 'Resume Upload';
      }

      const name = el.getAttribute('name') || autoId || id;
      const required =
        el.hasAttribute('required') ||
        el.getAttribute('aria-required') === 'true' ||
        Boolean(el.closest('[data-automation-id^="formField"]')?.querySelector('[aria-required="true"], abbr'));

      let type: FormFieldType = 'text';
      if (tag === 'textarea') type = 'textarea';
      else if (tag === 'select' || tag === 'button' || el.getAttribute('role') === 'combobox') type = 'select';
      else if (inputType === 'email') type = 'email';
      else if (inputType === 'tel') type = 'tel';
      else if (inputType === 'url') type = 'url';
      else if (inputType === 'number') type = 'number';
      else if (inputType === 'checkbox') type = 'checkbox';
      else if (inputType === 'file') type = 'file';

      let options =
        tag === 'select'
          ? Array.from((el as HTMLSelectElement).options)
              .map((o) => o.text.trim())
              .filter(Boolean)
          : undefined;

      const semanticKey = resolveWorkdaySemanticKey(el, label, name, type);

      if (
        inspectOptions &&
        (el.getAttribute('aria-haspopup') === 'listbox' ||
          el.getAttribute('role') === 'combobox' ||
          el.getAttribute('role') === 'listbox') &&
        (!options || options.length === 0)
      ) {
        try {
          const { texts } = await openDropdownAndReadOptions(el, doc);
          if (texts.length > 0) options = texts;
          await closeDropdown(el, doc);
        } catch {
          // Non-interactive listbox
        }
      }

      const wdStamp = `wd-${idx}`;
      el.setAttribute('data-applypilot-wd', wdStamp);

      const field: FormField = {
        id,
        name,
        label,
        type,
        required,
        options,
        maxLength: lengthLimit(el),
        semanticKey,
        selectorHint: `[data-applypilot-wd="${wdStamp}"]`,
      };
      rememberElement(field, el);
      fields.push(field);
      if (!semanticKey) customQuestions.push(field);
    }

    return {
      platform: this.platform,
      screenText,
      fields,
      customQuestions,
      hasCaptcha,
      requiresAuth,
    };
  }

  async extractJobDetails(url: string, doc?: Document): Promise<JobDetails> {
    const parsedUrl = new URL(url);
    const hostParts = parsedUrl.hostname.split('.');
    const companyName = hostParts[0] || 'Workday Employer';
    const title =
      doc?.querySelector('[data-automation-id="jobPostingHeader"], h2, h1')?.textContent?.trim() ||
      'Workday Role';
    const location =
      doc?.querySelector('[data-automation-id="locations"]')?.textContent?.trim() || undefined;
    const description =
      doc?.querySelector('[data-automation-id="jobPostingDescription"], main')?.textContent?.trim() ||
      `Workday role imported from ${url}`;

    return {
      externalJobId: parsedUrl.pathname.split('/').filter(Boolean).pop(),
      companyName,
      title,
      description,
      location,
      applicationUrl: url,
      sourcePlatform: 'WORKDAY',
    };
  }
}
