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
  inferSemanticKey,
  mapSemanticValue,
  setNativeControlValue,
} from './base';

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
      const fieldId = `gf-q-${idx}`;

      const textInput = item.querySelector('input:not([type="hidden"]), textarea') as
        | HTMLInputElement
        | HTMLTextAreaElement
        | null;
      const radios = Array.from(item.querySelectorAll('[role="radio"]'));
      const checkboxes = Array.from(item.querySelectorAll('[role="checkbox"]'));

      if (textInput) {
        const type = textInput.tagName.toLowerCase() === 'textarea' ? 'textarea' : 'text';
        const semanticKey = inferSemanticKey(cleanLabel, '', type);
        const field: FormField = {
          id: fieldId,
          name: fieldId,
          label: cleanLabel,
          type,
          required,
          semanticKey,
          selectorHint: `[data-applypilot-gf="${fieldId}"]`,
        };
        textInput.setAttribute('data-applypilot-gf', fieldId);
        fields.push(field);
        if (!semanticKey) customQuestions.push(field);
        return;
      }

      if (radios.length > 0 || checkboxes.length > 0) {
        const optionNodes = radios.length > 0 ? radios : checkboxes;
        const options = optionNodes
          .map((n) => n.getAttribute('data-value') || n.getAttribute('data-answer-value') || n.getAttribute('aria-label') || '')
          .map((s) => s.trim())
          .filter(Boolean);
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

    for (const field of schema.fields) {
      const explicitAnswer = answers[field.id] ?? answers[field.label];
      const semanticValue = mapSemanticValue(field.semanticKey, profile);
      const valueToSet = explicitAnswer ?? semanticValue;

      if (!valueToSet) {
        if (field.required) missingFields.push(field.label);
        details.push({
          fieldId: field.id,
          label: field.label,
          value: '',
          status: 'MISSING_DATA',
          reason: 'No matching profile data or AI answer available.',
        });
        continue;
      }

      if (doc && field.selectorHint) {
        if (field.type === 'radio' || field.type === 'checkbox') {
          const group = doc.querySelector(field.selectorHint);
          const role = field.type === 'radio' ? '[role="radio"]' : '[role="checkbox"]';
          const options = group ? Array.from(group.querySelectorAll(role)) as HTMLElement[] : [];
          const match = options.find((opt) => {
            const val = (
              opt.getAttribute('data-value') ||
              opt.getAttribute('data-answer-value') ||
              opt.getAttribute('aria-label') ||
              ''
            ).toLowerCase();
            return val === valueToSet.toLowerCase() || val.includes(valueToSet.toLowerCase());
          });
          if (match) {
            if (match.getAttribute('aria-checked') !== 'true') {
              match.click();
            }
            filledCount += 1;
            details.push({ fieldId: field.id, label: field.label, value: valueToSet, status: 'FILLED' });
          } else {
            details.push({
              fieldId: field.id,
              label: field.label,
              value: valueToSet,
              status: 'NEEDS_REVIEW',
              reason: 'Could not match option automatically.',
            });
          }
          continue;
        }

        const input = doc.querySelector(field.selectorHint) as
          | HTMLInputElement
          | HTMLTextAreaElement
          | null;
        if (input) {
          setNativeControlValue(input, valueToSet);
          filledCount += 1;
          details.push({ fieldId: field.id, label: field.label, value: valueToSet, status: 'FILLED' });
          continue;
        }
      }

      details.push({ fieldId: field.id, label: field.label, value: valueToSet, status: 'FILLED' });
      filledCount += 1;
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
