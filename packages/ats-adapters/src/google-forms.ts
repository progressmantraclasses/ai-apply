import type {
  ATSPlatform,
  CandidateProfileDto,
  FieldFillDetail,
  FillResult,
  FormField,
  FormSchema,
  JobDetails,
  ResumeDto,
} from '@applypilot/shared-types';
import {
  BaseATSAdapter,
  closeDropdown,
  controlValue,
  fallbackFieldId,
  inferSemanticKey,
  isAutofillFieldEnabled,
  isUnseenTextControl,
  lengthLimit,
  openDropdownAndReadOptions,
  rememberElement,
  setNativeControlValue,
  simulateRealClick,
  waitFor,
} from './base';
import { validateOption } from './options';

const optionText = (n: Element): string =>
  (n.getAttribute('data-value') || n.getAttribute('data-answer-value') || n.getAttribute('aria-label') || n.textContent || '').trim();
/** The free-text "Other:" choice is not an answer by itself. */
const isOtherChoice = (text: string) => /^(__other_option__|other:?)$/i.test(text);

/**
 * Google Forms Adapter
 *
 * Detection:
 *  - URLs matching `docs.google.com/forms/*`.
 * Extraction & Form Detection:
 *  - Parses `[role="listitem"]` question cards using `[role="heading"]` labels,
 *    text `<input>` / `<textarea>`, `[role="radio"]` groups, and `[role="checkbox"]` groups.
 * Automation Policy:
 *  - Fills verified profile/AI answers using native value setter + events; never auto-submits.
 */
export class GoogleFormsAdapter extends BaseATSAdapter {
  readonly platform: ATSPlatform = 'GOOGLE_FORMS';
  readonly displayName = 'Google Forms';
  readonly supportsAutoSubmit = false;

  async detect(url: string, _doc?: Document): Promise<boolean> {
    return url.toLowerCase().includes('docs.google.com/forms');
  }

  async extractJobDetails(url: string, doc?: Document): Promise<JobDetails> {
    const title =
      doc?.querySelector('[role="heading"][aria-level="1"], .F9yp7e, h1')?.textContent?.trim() ||
      doc?.title?.replace(/\s*-\s*Google Forms$/i, '').trim() ||
      'Google Form Application';
    const description =
      doc?.querySelector('.cBGGJ, form')?.textContent?.trim()?.slice(0, 4000) ||
      `Google Form opened at ${url}`;

    return {
      externalJobId: url.match(/\/forms\/d\/(?:e\/)?([^/]+)/)?.[1],
      companyName: 'Google Form',
      title,
      description,
      applicationUrl: url,
      sourcePlatform: 'MANUAL',
      metadata: {
        atsPlatform: 'GOOGLE_FORMS',
        atsDisplayName: 'Google Forms',
      },
    };
  }

  override async detectForm(doc?: Document, _inspectOptions = false): Promise<FormSchema> {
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
    const items = Array.from(doc.querySelectorAll('[role="listitem"]'));
    const fields: FormField[] = [];
    const customQuestions: FormField[] = [];

    items.forEach((item, idx) => {
      const heading = item.querySelector('[role="heading"], .M7eMe')?.textContent?.trim();
      if (!heading) return;
      const cleanLabel = heading.replace(/\s*\*\s*$/, '').trim();
      const required = heading.includes('*') || Boolean(item.querySelector('[aria-label*="Required" i]'));
      const fieldId = fallbackFieldId('gf', idx, cleanLabel);

      const listbox = item.querySelector('[role="listbox"]');
      if (listbox) {
        const options = Array.from(listbox.querySelectorAll('[role="option"]'))
          .map(optionText)
          .filter((t) => t && !/^choose$/i.test(t));
        listbox.setAttribute('data-applypilot-gf', fieldId);
        const semanticKey = inferSemanticKey(cleanLabel, '', 'select');
        const field: FormField = {
          id: fieldId,
          name: fieldId,
          label: cleanLabel,
          type: 'select',
          required,
          options,
          semanticKey,
          selectorHint: `[data-applypilot-gf="${fieldId}"]`,
        };
        rememberElement(field, listbox);
        fields.push(field);
        if (!semanticKey) customQuestions.push(field);
        return;
      }

      const textInput = Array.from(item.querySelectorAll('input:not([type="hidden"]), textarea')).find((el) => !isUnseenTextControl(el)) as
        | HTMLInputElement
        | HTMLTextAreaElement
        | undefined;
      const radios = Array.from(item.querySelectorAll('[role="radio"]'));
      const checkboxes = Array.from(item.querySelectorAll('[role="checkbox"]'));

      // A choice question can carry a text box for "Other"; it is still a choice question.
      if (textInput && !radios.length && !checkboxes.length) {
        const inputType = (textInput.getAttribute('type') || '').toLowerCase();
        const type =
          textInput.tagName.toLowerCase() === 'textarea' ? 'textarea' : /^(date|email|number|tel|url)$/.test(inputType) ? (inputType as FormField['type']) : 'text';
        const semanticKey = inferSemanticKey(cleanLabel, '', type);
        const field: FormField = {
          id: fieldId,
          name: fieldId,
          label: cleanLabel,
          type,
          required,
          maxLength: lengthLimit(textInput),
          semanticKey,
          selectorHint: `[data-applypilot-gf="${fieldId}"]`,
        };
        rememberElement(field, textInput);
        textInput.setAttribute('data-applypilot-gf', fieldId);
        fields.push(field);
        if (!semanticKey) customQuestions.push(field);
        return;
      }

      if (radios.length > 0 || checkboxes.length > 0) {
        const optionNodes = radios.length > 0 ? radios : checkboxes;
        const options = optionNodes.map(optionText).filter((t) => t && !isOtherChoice(t));
        item.setAttribute('data-applypilot-gf-group', fieldId);
        const field: FormField = {
          id: fieldId,
          name: fieldId,
          label: cleanLabel,
          type: radios.length > 0 ? 'radio' : 'checkbox',
          required,
          options,
          selectorHint: `[data-applypilot-gf-group="${fieldId}"]`,
        };
        rememberElement(field, item);
        fields.push(field);
        customQuestions.push(field);
      }
    });

    return {
      platform: this.platform,
      fields,
      customQuestions,
      hasCaptcha,
      requiresAuth,
    };
  }

  override async fillApplication(
    profile: CandidateProfileDto,
    _resume: ResumeDto | null,
    answers: Record<string, string> = {},
    doc?: Document,
    _onResolveOption?: (label: string, targetValue: string, options: string[]) => Promise<string | null>,
  ): Promise<FillResult> {
    const schema = await this.detectForm(doc);
    const details: FieldFillDetail[] = [];
    const missingFields: string[] = [];
    const warnings: string[] = [];
    let filledCount = 0;

    if (schema.hasCaptcha) warnings.push('CAPTCHA detected on page. User must complete verification manually.');

    for (const { field, el, explicit, resolve } of this.planFields(schema, profile, answers, doc)) {
      const add = (status: FieldFillDetail['status'], value: string, reason?: string) => {
        if (status === 'FILLED') filledCount += 1;
        else if (field.required && status === 'MISSING_DATA') missingFields.push(field.label);
        details.push({ fieldId: field.id, label: field.label, value, status, ...(reason ? { reason } : {}) });
      };
      const kept = 'Already filled in on the page; kept as it is.';
      if (field.semanticKey && !isAutofillFieldEnabled(field.semanticKey, profile)) {
        add('NEEDS_REVIEW', '', 'Disabled in Fields to autofill settings.');
        continue;
      }
      const r = resolve();
      const isChoice = field.type === 'radio' || field.type === 'checkbox' || field.type === 'select';
      // Several boxes can be right at once, so an answer may name more than one, one per line or separated by commas.
      const wanted = isChoice
        ? [validateOption(explicit, field.options)].concat(
            field.type === 'checkbox' && explicit ? explicit.split(/\s*[\n,;]\s*/).map((v) => validateOption(v, field.options)) : [],
          )
        : [explicit ?? null];
      const values = [...new Set(wanted.filter((v): v is string => Boolean(v)))];
      if (!values.length && r.answer) values.push(r.answer);

      if (!doc || !el) {
        if (values.length) add('FILLED', values.join(', '));
        else add('MISSING_DATA', '', 'No matching profile data or AI answer available.');
        continue;
      }

      if (field.type === 'radio' || field.type === 'checkbox') {
        const nodes = Array.from(el.querySelectorAll(`[role="${field.type}"]`)) as HTMLElement[];
        const isOn = (n: Element) => n.getAttribute('aria-checked') === 'true';
        const on = nodes.filter(isOn);
        if (on.length) {
          add('FILLED', on.map(optionText).join(', '), kept);
          continue;
        }
        const picks = nodes.filter((n) => values.includes(optionText(n)));
        if (!picks.length) {
          if (explicit) add('NEEDS_REVIEW', explicit, 'Could not match option automatically.');
          else add('MISSING_DATA', '', 'No matching profile data or AI answer available.');
          continue;
        }
        picks.forEach((n) => n.click());
        const ok = await waitFor(doc, () => picks.every(isOn), 300);
        const value = picks.map(optionText).join(', ');
        if (ok) add('FILLED', value);
        else add('NEEDS_REVIEW', value, 'The page did not keep this choice. Please select it yourself.');
        continue;
      }

      if (field.type === 'select') {
        const chosen = () => optionText(el.querySelector('[role="option"][aria-selected="true"]') ?? el);
        const now = el.querySelector('[role="option"][aria-selected="true"]') ? chosen() : '';
        if (now && !/^choose$/i.test(now)) {
          add('FILLED', now, kept);
          continue;
        }
        if (!values.length) {
          add('MISSING_DATA', '', 'No matching profile data or AI answer available.');
          continue;
        }
        await openDropdownAndReadOptions(el, doc);
        const node = (Array.from(doc.querySelectorAll('[role="option"]')) as HTMLElement[]).filter((n) => optionText(n) === values[0]).pop();
        if (node) simulateRealClick(node);
        const ok = node && (await waitFor(doc, () => chosen() === values[0], 600));
        await closeDropdown(el, doc);
        if (ok) add('FILLED', values[0]);
        else add('NEEDS_REVIEW', values[0], 'Could not select this option automatically.');
        continue;
      }

      const current = controlValue(el);
      if (current && current !== values[0]) {
        add('FILLED', current, kept);
        continue;
      }
      if (!values.length) {
        add('MISSING_DATA', '', r.needsAi ? 'Needs an AI answer.' : 'No matching profile data or AI answer available.');
        continue;
      }
      if (!current) setNativeControlValue(el as HTMLInputElement, values[0]);
      if (controlValue(el)) add('FILLED', values[0]);
      else add('NEEDS_REVIEW', values[0], 'The page did not keep this value. Please enter it yourself.');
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
}
