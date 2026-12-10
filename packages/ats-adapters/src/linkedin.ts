import type {
  ATSPlatform,
  FormField,
  FormFieldType,
  FormSchema,
  FormStatusResult,
  JobDetails,
  StepAdvanceResult,
  TriggerActionResult,
} from '@applypilot/shared-types';
import {
  BaseATSAdapter,
  closeDropdown,
  extractRadioGroupInfo,
  inferSemanticKey,
  detectFormSection,
  openDropdownAndReadOptions,
  querySelectorAllDeep,
  querySelectorDeep,
  resolveElementLabel,
} from './base';

function isHtmlElement(el: unknown): el is HTMLElement {
  return Boolean(
    el &&
      typeof el === 'object' &&
      (typeof HTMLElement !== 'undefined' ? el instanceof HTMLElement : 'tagName' in el),
  );
}

function isElementVisible(el: Element): boolean {
  if (!isHtmlElement(el)) return false;
  const style = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
  if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) {
    return false;
  }
  const rect = el.getBoundingClientRect?.();
  if (rect && rect.width === 0 && rect.height === 0 && el.offsetParent === null) {
    return false;
  }
  return true;
}

function findEasyApplyModal(doc: Document): HTMLElement | null {
  const direct = querySelectorDeep(
    doc,
    '[data-test-modal-id="easy-apply-modal"], .jobs-easy-apply-modal, .artdeco-modal.jobs-easy-apply-modal',
  );
  if (direct && isHtmlElement(direct) && isElementVisible(direct)) return direct;

  const dialogs = querySelectorAllDeep(
    doc,
    '.artdeco-modal[role="dialog"], [role="dialog"], [aria-modal="true"], dialog[open], dialog, .artdeco-modal',
  );
  for (const dialog of dialogs) {
    if (!isHtmlElement(dialog) || !isElementVisible(dialog)) continue;
    const rect = dialog.getBoundingClientRect?.();
    if (rect && (rect.width < 180 || rect.height < 120)) continue;

    const header = dialog.querySelector('h1, h2, h3, .artdeco-modal__header, [class*="header"]')?.textContent?.trim() || '';
    const text = (dialog.textContent || '').replace(/\s+/g, ' ').trim();
    const hasFormFields = Boolean(dialog.querySelector('input, select, textarea'));
    const hasEasyApplyControls = Boolean(
      dialog.querySelector(
        '.jobs-easy-apply-content, button[aria-label*="Continue to next step"], button[aria-label*="Review your application"], button[aria-label*="Submit application"], input[id*="jobs-document-upload"]',
      ),
    );
    const hasApplyCopy =
      /\bapply to\b/i.test(header) ||
      /\bapply to\b/i.test(text.slice(0, 120)) ||
      (hasFormFields && /\b(contact info|phone country code|upload resume|additional questions|submit application)\b/i.test(text));

    if (hasEasyApplyControls || hasApplyCopy) {
      return dialog;
    }
    if (hasFormFields && !/\b(messaging|search|cookie|try premium|filter)\b/i.test(text.slice(0, 140))) {
      return dialog;
    }
  }
  return null;
}

function findEasyApplyButton(doc: Document): HTMLElement | null {
  const isExcluded = (el: Element): boolean =>
    Boolean(
      el.closest(
        '.search-reusables__filter-bar, .search-reusables__filter-list, [data-test-reusables-filters], .jobs-search-results-list, .scaffold-layout__list, nav, header',
      ) ||
        /searchFilter/i.test(el.getAttribute('id') || '') ||
        /\bfilter\b/i.test(el.getAttribute('aria-label') || '') ||
        el.classList.contains('search-reusables__filter-pill-button'),
    );

  const prioritySelectors = [
    '.jobs-s-apply button[aria-label*="Easy Apply"]',
    '.jobs-apply-button--top-card button',
    'button.jobs-apply-button[aria-label*="Easy Apply"]',
    'button[data-live-test-job-apply-button]',
    'a[data-live-test-job-apply-button]',
    'a[href*="/apply/"][aria-label*="Easy Apply"]',
    'a[aria-label*="Easy Apply"]',
    '[data-view-name="job-apply-button"]',
    '.jobs-search__job-details button.jobs-apply-button',
    '.jobs-details__main-content button.jobs-apply-button',
    'button.jobs-apply-button',
  ];

  for (const sel of prioritySelectors) {
    const candidates = Array.from(doc.querySelectorAll(sel));
    for (const c of candidates) {
      if (!isHtmlElement(c) || isExcluded(c) || !isElementVisible(c)) continue;
      if ((c as HTMLButtonElement).disabled || c.getAttribute('aria-disabled') === 'true') continue;
      const text = `${c.getAttribute('aria-label') || ''} ${c.textContent || ''}`.toLowerCase();
      if (text.includes('easy apply')) return c;
    }
  }

  // Fallback across job details / main pane (handles LinkedIn SDUI <button> or <a href> with SVG icon text)
  const detailContainer =
    doc.querySelector(
      '.jobs-search__job-details, .jobs-details__main-content, .job-view-layout, .scaffold-layout__detail, main',
    ) ?? doc;
  const allInteractive = Array.from(detailContainer.querySelectorAll('button, a, [role="button"]'));
  return (
    allInteractive.find((btn): btn is HTMLElement => {
      if (!isHtmlElement(btn) || isExcluded(btn) || !isElementVisible(btn)) return false;
      if ((btn as HTMLButtonElement).disabled || btn.getAttribute('aria-disabled') === 'true') return false;
      const aria = btn.getAttribute('aria-label') || '';
      const txt = btn.textContent?.replace(/\s+/g, ' ').trim() || '';
      if (txt.length > 45) return false;
      return /\beasy apply\b/i.test(aria) || /\beasy apply\b/i.test(txt);
    }) ?? null
  );
}

function getModalStepSignature(modal: HTMLElement): string {
  const heading =
    modal.querySelector('h2, h3, .jobs-easy-apply-form-section__grouping, .t-16.t-bold')?.textContent?.trim() || '';
  const ids = Array.from(modal.querySelectorAll('input, textarea, select'))
    .map((el) => el.getAttribute('id') || el.getAttribute('name') || el.tagName)
    .join('|');
  const submitBtn = modal.querySelector('button[aria-label*="Submit application"]') ? 'SUBMIT' : '';
  return `${heading}::${ids}::${submitBtn}`;
}

/**
 * LinkedIn Assistance Adapter
 *
 * Detection:
 *  - URLs matching `linkedin.com/jobs/*` or active Easy Apply modal.
 * Form Detection & Automation:
 *  - Scopes DOM scanning strictly to LinkedIn's Easy Apply modal so search filter pills are never touched.
 *  - Automatically clicks "Easy Apply" when user runs autofill, walks multi-step Next/Review screens,
 *    and stops at Final Review ("Submit application") for explicit human submission.
 */
export class LinkedInAdapter extends BaseATSAdapter {
  readonly platform: ATSPlatform = 'LINKEDIN';
  readonly displayName = 'LinkedIn';
  readonly supportsAutoSubmit = false;

  async detect(url: string, doc?: Document): Promise<boolean> {
    const lower = url.toLowerCase();
    if (lower.includes('linkedin.com/jobs')) return true;
    if (doc) {
      return Boolean(findEasyApplyModal(doc));
    }
    return false;
  }

  override getFormStatus(doc?: Document): FormStatusResult {
    if (!doc) return { ready: false, stepSignature: 'no-doc' };
    const modal = findEasyApplyModal(doc);
    if (!modal) {
      return { ready: false, stepSignature: 'no-modal' };
    }
    const submitBtn = Array.from(modal.querySelectorAll('button')).find((b) => {
      if (!isElementVisible(b)) return false;
      const aria = b.getAttribute('aria-label') || '';
      const txt = b.textContent?.trim() || '';
      return /submit application/i.test(aria) || /^submit application$/i.test(txt);
    });
    const errorEl = modal.querySelector(
      '.artdeco-inline-feedback--error .artdeco-inline-feedback__message, [data-test-form-element-error-messages]',
    );
    const hasInputs = Boolean(modal.querySelector('input, select, textarea, button'));
    return {
      ready: hasInputs,
      stepSignature: getModalStepSignature(modal),
      atFinalReview: Boolean(submitBtn),
      error: errorEl?.textContent?.trim() || undefined,
    };
  }

  override triggerApply(doc?: Document): TriggerActionResult {
    if (!doc) return { triggered: false };
    if (findEasyApplyModal(doc)) return { triggered: true };
    const btn = findEasyApplyButton(doc);
    if (!btn) return { triggered: false, error: 'Easy Apply button not found on page' };

    btn.scrollIntoView({ block: 'center' });
    btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
    btn.click();
    return { triggered: true };
  }

  override triggerNextStep(doc?: Document): TriggerActionResult {
    if (!doc) return { triggered: false };
    const status = this.getFormStatus(doc);
    if (!status.ready) return { triggered: false };
    if (status.atFinalReview) return { triggered: false, atFinalReview: true };

    const modal = findEasyApplyModal(doc);
    if (!modal) return { triggered: false };
    const nextBtn =
      (modal.querySelector(
        'button[aria-label*="Continue to next step"], button[aria-label*="Review your application"]',
      ) as HTMLElement | null) ||
      Array.from(modal.querySelectorAll('button')).find((b): b is HTMLButtonElement => {
        if (!isHtmlElement(b) || !isElementVisible(b)) return false;
        const txt = b.textContent?.replace(/\s+/g, ' ').trim() || '';
        return /^(next|continue|review)$/i.test(txt);
      }) ||
      null;
    if (!nextBtn) return { triggered: false };

    nextBtn.scrollIntoView({ block: 'center' });
    nextBtn.click();
    return { triggered: true };
  }

  override async prepareForm(doc?: Document): Promise<boolean> {
    if (!doc) return false;
    if (findEasyApplyModal(doc)) return true;

    const trigger = this.triggerApply(doc);
    if (!trigger.triggered) return false;

    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 150));
      const modal = findEasyApplyModal(doc);
      if (modal && (modal.querySelector('input, select, textarea, button') || modal.textContent?.trim())) {
        await new Promise((r) => setTimeout(r, 250));
        return true;
      }
    }
    return Boolean(findEasyApplyModal(doc));
  }

  async extractJobDetails(url: string, doc?: Document): Promise<JobDetails> {
    const idMatch = url.match(/jobs\/view\/(\d+)/) || url.match(/currentJobId=(\d+)/);
    const detailRoot =
      doc?.querySelector(
        '.jobs-search__job-details, .jobs-details__main-content, .job-details-jobs-unified-top-card__container--two-pane, .job-view-layout',
      ) ?? doc;

    let title =
      detailRoot
        ?.querySelector(
          '.job-details-jobs-unified-top-card__job-title h1, .job-details-jobs-unified-top-card__job-title a, .job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title, h1.t-24, [class*="job-title"] a, [class*="job-title"] h1, [class*="job-title"] h2',
        )
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() || '';

    let companyName =
      detailRoot
        ?.querySelector(
          '.job-details-jobs-unified-top-card__company-name a, .job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name a, .jobs-unified-top-card__company-name, [data-test-company-name], .topcard__org-name-link',
        )
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() || '';

    // Reliable fallback from Easy Apply button aria-label, company link, or tab title ("Software Engineer | CallKaro AI | LinkedIn")
    if (doc) {
      const easyBtn = findEasyApplyButton(doc);
      const aria = easyBtn?.getAttribute('aria-label') || '';
      const ariaMatch = aria.match(/Easy Apply to (.+?) at (.+?)$/i);
      if (ariaMatch) {
        if (!title) title = ariaMatch[1].trim();
        if (!companyName) companyName = ariaMatch[2].trim();
      }
      if (!companyName) {
        const companyLink = detailRoot?.querySelector('a[href*="/company/"]')?.textContent?.replace(/\s+/g, ' ').trim();
        if (companyLink && companyLink.length < 100) companyName = companyLink;
      }
      const modalHeader = findEasyApplyModal(doc)?.querySelector('h2, .artdeco-modal__header')?.textContent || '';
      const applyToMatch = modalHeader.match(/Apply to (.+)/i);
      if (!companyName && applyToMatch) {
        companyName = applyToMatch[1].trim();
      }
      if ((!title || !companyName) && typeof doc.title === 'string' && doc.title.includes('|')) {
        const parts = doc.title
          .replace(/^\(\d+\)\s*/, '')
          .split('|')
          .map((s) => s.trim())
          .filter(Boolean);
        if (parts.length >= 3 && /linkedin/i.test(parts[parts.length - 1])) {
          if (!title) title = parts[0];
          if (!companyName) companyName = parts[1];
        } else if (parts.length === 2 && /linkedin/i.test(parts[1]) && !title) {
          title = parts[0];
        }
      }
    }

    const location =
      detailRoot
        ?.querySelector(
          '.job-details-jobs-unified-top-card__tertiary-description-container span, .job-details-jobs-unified-top-card__bullet, .topcard__flavor--bullet',
        )
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() || undefined;
    const description =
      detailRoot
        ?.querySelector('#job-details, .jobs-description__content, .jobs-box__html-content, .description__text')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim() || `LinkedIn job captured from ${url}`;

    return {
      externalJobId: idMatch?.[1],
      companyName: companyName || 'LinkedIn Company',
      title: title || 'LinkedIn Job',
      description,
      location,
      applicationUrl: url,
      sourcePlatform: 'LINKEDIN',
      metadata: { assistedModeOnly: true },
    };
  }

  override async detectForm(doc?: Document, inspectOptions = false): Promise<FormSchema> {
    if (!doc) {
      return super.detectForm(doc, inspectOptions);
    }

    const modal = findEasyApplyModal(doc);
    if (!modal) {
      return {
        platform: this.platform,
        fields: [],
        customQuestions: [],
        hasCaptcha: false,
        requiresAuth: false,
      };
    }

    const modalDoc = modal.ownerDocument || doc;
    const { hasCaptcha, requiresAuth } = this.detectCaptchaOrAuth(modalDoc);
    const scope = modal;
    const screenText = (modal.textContent || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 4500);
    const elements = querySelectorAllDeep(scope, 'input, textarea, select') as HTMLElement[];
    if (!elements.some((el) => (el.getAttribute('type') || '').toLowerCase() === 'file')) {
      const portalFileInputs = querySelectorAllDeep(modalDoc, 'input[type="file"]') as HTMLElement[];
      const resumeFileInput =
        portalFileInputs.find((el) =>
          /resume|cv|document|upload|pdf|doc/i.test(
            `${el.getAttribute('id') || ''} ${el.getAttribute('name') || ''} ${el.getAttribute('accept') || ''}`,
          ),
        ) ?? (portalFileInputs.length === 1 ? portalFileInputs[0] : undefined);
      if (resumeFileInput) elements.push(resumeFileInput);
    }
    const fields: FormField[] = [];
    const customQuestions: FormField[] = [];
    const seen = new Set<string>();

    for (let idx = 0; idx < elements.length; idx++) {
      const el = elements[idx];
      const inputType = (el.getAttribute('type') || el.tagName.toLowerCase()).toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'search'].includes(inputType)) continue;
      if (el.closest('[role="search"], .search-global-typeahead')) continue;

      if (inputType === 'radio' && el instanceof HTMLInputElement) {
        const group = extractRadioGroupInfo(el, modalDoc, scope);
        const radioKey = `radio:${group.groupKey}`;
        if (seen.has(radioKey)) continue;
        seen.add(radioKey);

        const liRadioId = `li-radio-${idx}`;
        el.setAttribute('data-applypilot-li', liRadioId);
        const semanticKey = inferSemanticKey(group.label, el.getAttribute('name') || group.groupKey, 'radio');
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
          selectorHint: `[data-applypilot-li="${liRadioId}"]`,
        };
        fields.push(field);
        if (!semanticKey) customQuestions.push(field);
        continue;
      }

      const id = el.getAttribute('id') || el.getAttribute('name') || `li-field-${idx}`;
      if (seen.has(id)) continue;
      seen.add(id);

      let label = resolveElementLabel(el, modalDoc)
        .replace(/\s*\*+\s*(?:Required)?$/i, '')
        .replace(/\s+Required$/i, '')
        .trim();
      if (label === 'Unnamed Field' || !label) {
        const wrapperLabel =
          el
            .closest('.fb-dash-form-element, .artdeco-text-input--container, .jobs-easy-apply-form-element')
            ?.querySelector('label, .fb-dash-form-element__label')
            ?.textContent?.replace(/\s+/g, ' ')
            .trim() ||
          el.parentElement?.querySelector('label, p, span')?.textContent?.replace(/\s*\*\s*$/, '').trim() ||
          el.parentElement?.parentElement?.querySelector('label')?.textContent?.replace(/\s*\*\s*$/, '').trim();
        if (wrapperLabel) label = wrapperLabel;
      }
      if (inputType === 'file' && (/unnamed/i.test(label) || /upload/i.test(id))) {
        label = 'Resume Upload';
      }

      const name = el.getAttribute('name') || id;
      const required =
        el.hasAttribute('required') ||
        el.getAttribute('aria-required') === 'true' ||
        Boolean(el.closest('.fb-dash-form-element')?.querySelector('[aria-required="true"], .fb-dash-form-element__label[aria-hidden]')) ||
        label.toLowerCase().includes('required');

      let type: FormFieldType = 'text';
      if (el.tagName.toLowerCase() === 'textarea') type = 'textarea';
      else if (el.tagName.toLowerCase() === 'select' || el.getAttribute('role') === 'combobox') type = 'select';
      else if (inputType === 'email') type = 'email';
      else if (inputType === 'tel') type = 'tel';
      else if (inputType === 'url') type = 'url';
      else if (inputType === 'number') type = 'number';
      else if (inputType === 'checkbox') type = 'checkbox';
      else if (inputType === 'file') type = 'file';

      // Skip promotional "Follow <Company>" checkbox inside footer of Easy Apply
      if (type === 'checkbox' && /^follow\s+/i.test(label)) continue;

      let options =
        el.tagName.toLowerCase() === 'select'
          ? Array.from((el as HTMLSelectElement).options)
              .map((o) => o.text.trim())
              .filter(Boolean)
          : undefined;

      const semanticKey = inferSemanticKey(label, name, type, detectFormSection(el));

      if (
        inspectOptions &&
        (el.getAttribute('role') === 'combobox' || el.getAttribute('role') === 'listbox') &&
        (!options || options.length === 0)
      ) {
        try {
          const { texts } = await openDropdownAndReadOptions(el, modalDoc);
          if (texts.length > 0) options = texts;
          await closeDropdown(el, modalDoc);
        } catch {
          // Non-interactive combobox
        }
      }

      const liStamp = `li-${idx}`;
      el.setAttribute('data-applypilot-li', liStamp);

      const field: FormField = {
        id,
        name,
        label,
        type,
        required,
        options,
        semanticKey,
        selectorHint: `[data-applypilot-li="${liStamp}"]`,
      };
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

  override async advanceToNextStep(doc?: Document): Promise<StepAdvanceResult> {
    if (!doc) return { advanced: false };
    const modal = findEasyApplyModal(doc);
    if (!modal) return { advanced: false };

    const submitBtn = Array.from(modal.querySelectorAll('button')).find((b) => {
      if (!isElementVisible(b)) return false;
      const aria = b.getAttribute('aria-label') || '';
      const txt = b.textContent?.trim() || '';
      return /submit application/i.test(aria) || /^submit application$/i.test(txt);
    });
    if (submitBtn) {
      return { advanced: false, atFinalReview: true };
    }

    const nextBtn =
      (modal.querySelector(
        'button[aria-label*="Continue to next step"], button[aria-label*="Review your application"]',
      ) as HTMLElement | null) ||
      Array.from(modal.querySelectorAll('button')).find((b): b is HTMLButtonElement => {
        if (!isHtmlElement(b) || !isElementVisible(b)) return false;
        const txt = b.textContent?.replace(/\s+/g, ' ').trim() || '';
        return /^(next|continue|review)$/i.test(txt);
      }) ||
      null;

    if (!nextBtn) {
      return { advanced: false, atFinalReview: false };
    }

    const beforeSig = getModalStepSignature(modal);
    nextBtn.scrollIntoView({ block: 'center' });
    nextBtn.click();

    const deadline = Date.now() + 2400;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 150));
      const liveModal = findEasyApplyModal(doc);
      if (!liveModal) return { advanced: false };

      const hasSubmitNow = Array.from(liveModal.querySelectorAll('button')).some((b) => {
        if (!isElementVisible(b)) return false;
        const aria = b.getAttribute('aria-label') || '';
        const txt = b.textContent?.trim() || '';
        return /submit application/i.test(aria) || /^submit application$/i.test(txt);
      });
      if (hasSubmitNow) {
        await new Promise((r) => setTimeout(r, 200));
        return { advanced: true, atFinalReview: true };
      }

      const afterSig = getModalStepSignature(liveModal);
      if (afterSig !== beforeSig) {
        await new Promise((r) => setTimeout(r, 250));
        return { advanced: true, atFinalReview: false };
      }

      const errorEl = liveModal.querySelector(
        '.artdeco-inline-feedback--error .artdeco-inline-feedback__message, [data-test-form-element-error-messages]',
      );
      if (errorEl?.textContent?.trim()) {
        return {
          advanced: false,
          atFinalReview: false,
          reason: errorEl.textContent.trim(),
        };
      }
    }

    return { advanced: false, atFinalReview: false };
  }
}
