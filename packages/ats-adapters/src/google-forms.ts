import type {
  ATSPlatform,
  AutomationMode,
  CandidateProfileDto,
  FieldFillDetail,
  FillResult,
  FormField,
  FormSchema,
  JobDetails,
  ResumeDto,
  SubmissionResult,
  ValidationResult,
} from '@applypilot/shared-types';
import {
  BaseATSAdapter,
  attachDocumentToInput,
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
  type ExtraUploadFiles,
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
  readonly supportsAutoSubmit = true;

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
        return;
      }

      // Google Forms file upload questions: native <input type="file"> (rare) or Google Drive Picker "Add file" button.
      const fileInput = item.querySelector('input[type="file"]') as HTMLInputElement | null;
      const addFileBtn =
        fileInput ??
        (Array.from(item.querySelectorAll('button, [role="button"]')).find((btn) =>
          /^add\s+file$/i.test(
            (btn.getAttribute('aria-label') || btn.textContent || '').replace(/\s+/g, ' ').trim(),
          ),
        ) as HTMLElement | undefined) ??
        (item.querySelector('[aria-label*="Add file" i], [data-action-id*="upload" i]') as HTMLElement | null);

      if (addFileBtn) {
        addFileBtn.setAttribute('data-applypilot-gf', fieldId);
        const semanticKey = inferSemanticKey(cleanLabel, '', 'file');
        const field: FormField = {
          id: fieldId,
          name: fieldId,
          label: cleanLabel,
          type: 'file',
          required,
          semanticKey,
          selectorHint: `[data-applypilot-gf="${fieldId}"]`,
        };
        rememberElement(field, addFileBtn);
        fields.push(field);
        if (!semanticKey) customQuestions.push(field);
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
    resume: ResumeDto | null,
    answers: Record<string, string> = {},
    doc?: Document,
    _onResolveOption?: (label: string, targetValue: string, options: string[]) => Promise<string | null>,
    extraFiles?: ExtraUploadFiles,
  ): Promise<FillResult> {
    const schema = await this.detectForm(doc);
    const details: FieldFillDetail[] = [];
    const missingFields: string[] = [];
    const warnings: string[] = [];
    let filledCount = 0;
    let notedDrivePicker = false;

    if (schema.hasCaptcha) warnings.push('CAPTCHA detected on page. User must complete verification manually.');

    for (const { field, el, explicit, resolve } of this.planFields(schema, profile, answers, doc)) {
      const add = (status: FieldFillDetail['status'], value: string, reason?: string) => {
        if (status === 'FILLED') filledCount += 1;
        else if (field.required && status === 'MISSING_DATA') missingFields.push(field.label);
        details.push({ fieldId: field.id, label: field.label, value, status, ...(reason ? { reason } : {}) });
      };
      const kept = 'Already filled in on the page; kept as it is.';
      if (field.type === 'file') {
        const isNativeFile = Boolean(el && el.tagName?.toLowerCase() === 'input' && (el.getAttribute('type') || '').toLowerCase() === 'file');
        if (isNativeFile) {
          const outcome = attachDocumentToInput(el, field.semanticKey, field.label, resume, extraFiles);
          if (outcome.status === 'filled') add('FILLED', outcome.value, outcome.note);
          else if (outcome.status === 'review') add('NEEDS_REVIEW', outcome.value, outcome.reason);
          else if (outcome.status === 'missing') add('MISSING_DATA', '', outcome.reason);
        } else {
          if (!notedDrivePicker) {
            notedDrivePicker = true;
            warnings.push(
              'Google Forms uses Google Drive Picker for file uploads (Chrome blocks extensions from uploading into it). Download your file from JobSpirit and click "Add file" to attach.',
            );
          }
          if (field.semanticKey === 'resume') {
            add(
              'NEEDS_REVIEW',
              resume?.fileName || '',
              resume
                ? `Google Forms requires manual upload via Google Drive Picker. Download "${resume.fileName}" below and click "Add file".`
                : 'No resume selected. Upload or select a resume in JobSpirit, then click "Add file" in Google Forms.',
            );
          } else if (field.semanticKey === 'coverLetter') {
            const cl = extraFiles?.coverLetter;
            add(
              'NEEDS_REVIEW',
              cl?.fileName || '',
              cl
                ? `Google Forms requires manual upload via Google Drive Picker. Download "${cl.fileName}" below and click "Add file".`
                : 'No cover letter generated for this job yet — generate one in JobSpirit or attach manually via "Add file".',
            );
          } else {
            add(
              'NEEDS_REVIEW',
              '',
              `Google Forms requires manual upload via Google Drive Picker — please upload "${field.label}".`,
            );
          }
        }
        continue;
      }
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

  override async validateForm(doc?: Document): Promise<ValidationResult> {
    const schema = await this.detectForm(doc);
    const missingRequiredFields: string[] = [];
    const warnings: string[] = [];

    if (schema.hasCaptcha) {
      warnings.push('CAPTCHA present — manual completion required.');
    }

    if (doc) {
      const items = Array.from(doc.querySelectorAll('[role="listitem"]'));
      for (const field of schema.fields) {
        if (!field.required) continue;
        const card = items.find((item) => {
          const h = (item.querySelector('[role="heading"], .M7eMe')?.textContent || '')
            .replace(/\s*\*\s*$/, '')
            .replace(/\s+/g, ' ')
            .trim();
          return h === field.label;
        });
        if (!card) continue;

        let filled = false;
        if (field.type === 'radio' || field.type === 'checkbox') {
          filled = Boolean(card.querySelector(`[role="${field.type}"][aria-checked="true"]`));
        } else if (field.type === 'select') {
          const opt = card.querySelector('[role="option"][aria-selected="true"]');
          const txt = opt ? optionText(opt) : '';
          filled = Boolean(txt && !/^choose$/i.test(txt));
        } else if (field.type === 'file') {
          const nativeFile = card.querySelector('input[type="file"]') as HTMLInputElement | null;
          filled = Boolean(
            (nativeFile?.files && nativeFile.files.length > 0) ||
              card.querySelector('[aria-label*="Remove" i], [aria-label*="Delete" i]'),
          );
        } else {
          const input = card.querySelector('input:not([type="hidden"]), textarea') as HTMLElement | null;
          filled = Boolean(input && controlValue(input));
        }
        if (!filled) missingRequiredFields.push(field.label);
      }
    }

    return {
      valid: missingRequiredFields.length === 0 && !schema.hasCaptcha,
      missingRequiredFields,
      warnings,
    };
  }

  override async submitApplication(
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
        message: `Cannot submit Google Form: missing required fields (${validation.missingRequiredFields.join(', ')}) or verification gate present.`,
      };
    }

    if (mode === 'AUTOFILL') {
      return {
        submitted: false,
        mode,
        status: 'MANUAL_REQUIRED',
        message: 'Google Forms is configured for manual submission in Autofill mode.',
      };
    }

    if (!explicitUserApproval) {
      return {
        submitted: false,
        mode,
        status: 'AWAITING_APPROVAL',
        message: 'Explicit user approval is required before submitting this Google Form.',
      };
    }

    if (mode === 'APPROVAL') {
      return {
        submitted: false,
        mode,
        status: 'AWAITING_APPROVAL',
        message: 'Approval mode stages the Google Form for your final review click.',
      };
    }

    if (doc) {
      const submitBtn = Array.from(doc.querySelectorAll('div[role="button"], button, span[role="button"]')).find((el) => {
        const label = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim();
        return /^submit$/i.test(label);
      }) as HTMLElement | undefined;

      if (submitBtn) {
        simulateRealClick(submitBtn);
        const confirmed = await waitFor(
          doc,
          () => {
            const href = (doc.location?.href || '').toLowerCase();
            const txt = (doc.body?.textContent || '').toLowerCase();
            const stillHasSubmit = Array.from(doc.querySelectorAll('div[role="button"], button, span[role="button"]')).some(
              (el) => /^submit$/i.test((el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim()),
            );
            return (
              href.includes('formresponse') ||
              /your response has been recorded|response submitted|thank you/i.test(txt) ||
              !stillHasSubmit
            );
          },
          2500,
        );
        if (confirmed) {
          return {
            submitted: true,
            mode,
            status: 'SUBMITTED',
            message: 'Submitted Google Form automatically after all required fields verified.',
          };
        }
        return {
          submitted: false,
          mode,
          status: 'MANUAL_REQUIRED',
          message: 'Clicked Submit on Google Form, but confirmation was not detected — please verify in the open tab.',
        };
      }
    }

    return {
      submitted: false,
      mode,
      status: 'MANUAL_REQUIRED',
      message: 'Google Forms Submit button not found on the current page (may be on a later step).',
    };
  }
}
