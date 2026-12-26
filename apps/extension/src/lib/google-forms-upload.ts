import type { AutofillDocumentFile, FillResult } from '@applypilot/shared-types';

export interface GoogleFormUploadTarget {
  fieldId: string;
  label: string;
  file: AutofillDocumentFile;
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

const sanitizeFileName = (rawName: string | undefined, fallback: string): string =>
  (rawName || fallback)
    .replace(/^.*[\\/]/, '')
    .replace(/[\u0000-\u001f\u007f"\\/:*?<>|]/g, '_')
    .slice(0, 120) || fallback;

/**
 * Best-effort automatic uploader for Google Forms "Add File" questions.
 *
 * Google Forms does not put a native `<input type="file">` on the top page — clicking "Add File"
 * opens a Google Drive Picker iframe (`docs.google.com/picker` or `drive.google.com`). Because the
 * extension has `scripting` + `host_permissions`, `chrome.scripting.executeScript` with
 * `allFrames: true` can reach into the Picker frame, switch to its "Upload" tab, and inject the
 * file via `DataTransfer` onto its `<input type="file">` (plus a `drop` event fallback).
 *
 * If Chrome or Google blocks the frame, requires Drive sign-in, or rejects the synthetic event,
 * this returns honest feedback so the user can use the 1-click Download button instead.
 */
export async function tryUploadGoogleFormFiles(
  tabId: number,
  fillResult: FillResult,
  opts: {
    resume: AutofillDocumentFile | null;
    coverLetter?: AutofillDocumentFile | null;
    onStatus?: (msg: string) => void;
    signal?: AbortSignal;
  },
): Promise<FillResult> {
  if (fillResult.platform !== 'GOOGLE_FORMS' || typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
    return fillResult;
  }

  const targets: GoogleFormUploadTarget[] = [];
  for (const d of fillResult.details) {
    if (d.status === 'FILLED') continue;
    if (!/google drive picker|add file/i.test(d.reason || '')) continue;
    const isCover = /cover\s*(letter|note)|covering\s*letter|motivation\s*letter/i.test(d.label);
    const file = isCover ? opts.coverLetter ?? null : opts.resume;
    if (!file?.fileBase64) continue;
    // Skip clearly non-resume/non-cover fields (photo, ID proof, marksheet, etc.)
    if (
      !isCover &&
      /\b(photo|picture|headshot|avatar|selfie|signature|id\s*proof|aadhaar|aadhar|\bpan\b|passport|marksheet|transcript|certificate|video|audio|receipt|cheque)\b/i.test(
        d.label,
      )
    ) {
      continue;
    }
    targets.push({ fieldId: d.fieldId, label: d.label, file });
  }

  if (targets.length === 0) return fillResult;

  const updatedDetails = fillResult.details.map((d) => ({ ...d }));
  let filledDelta = 0;
  let anyRemainingDrivePicker = false;

  for (const target of targets) {
    if (opts.signal?.aborted) break;
    const isDocx =
      (target.file.fileType || '').toLowerCase().includes('docx') ||
      (target.file.fileType || '').toLowerCase().includes('wordprocessingml') ||
      /\.docx$/i.test(target.file.fileName || '');
    const safeName = sanitizeFileName(target.file.fileName, isDocx ? 'resume.docx' : 'resume.pdf');
    const mimeType = isDocx
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : 'application/pdf';
    const baseNameStem = safeName.replace(/\.[^.]+$/, '').toLowerCase();

    opts.onStatus?.(`Uploading "${safeName}" to Google Forms…`);

    // 1. Click "Add File" inside the target question card on frame 0 (unless already attached).
    const openRes = await chrome.scripting
      .executeScript({
        target: { tabId, frameIds: [0] },
        args: [target.label, baseNameStem],
        func: (fieldLabel: string, stem: string) => {
          const norm = (s: string) => s.replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim().toLowerCase();
          const want = norm(fieldLabel);
          const items = Array.from(document.querySelectorAll('[role="listitem"]'));
          const card = items.find((item) => {
            const heading = item.querySelector('[role="heading"], .M7eMe')?.textContent || '';
            return norm(heading) === want || (want.length >= 6 && norm(heading).includes(want));
          });
          if (!card) return { state: 'card_not_found' as const };
          const text = (card.textContent || '').toLowerCase();
          const hasRemove = Boolean(card.querySelector('[aria-label*="Remove" i], [aria-label*="Delete" i]'));
          if (hasRemove && (stem.length >= 4 && text.includes(stem))) {
            return { state: 'already_attached' as const };
          }
          const addBtn = Array.from(card.querySelectorAll('button, [role="button"]')).find((b) =>
            /^add\s+file$/i.test((b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim()),
          ) as HTMLElement | undefined;
          if (!addBtn) return { state: 'button_not_found' as const };
          addBtn.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
          addBtn.click();
          return { state: 'clicked' as const };
        },
      })
      .then((r) => r?.[0]?.result)
      .catch(() => ({ state: 'script_error' as const }));

    const idx = updatedDetails.findIndex((d) => d.fieldId === target.fieldId);

    if (openRes?.state === 'already_attached') {
      if (idx >= 0) {
        updatedDetails[idx] = { ...updatedDetails[idx], status: 'FILLED', value: safeName, reason: undefined };
        filledDelta += 1;
      }
      continue;
    }

    if (openRes?.state !== 'clicked') {
      anyRemainingDrivePicker = true;
      continue;
    }

    // 2. Poll all frames for Google Drive Picker iframe -> switch to Upload tab -> inject file.
    let uploadTriggered = false;
    let needsAuth = false;
    let confirmedOnForm = false;
    const deadline = Date.now() + 18_000;
    const mark = `js-gf:${safeName}:${target.file.fileBase64.length}`;

    while (Date.now() < deadline && !opts.signal?.aborted) {
      await delay(650);

      // Check whether the Google Form card already received the file!
      const formCheck = await chrome.scripting
        .executeScript({
          target: { tabId, frameIds: [0] },
          args: [target.label, baseNameStem],
          func: (fieldLabel: string, stem: string) => {
            const norm = (s: string) => s.replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim().toLowerCase();
            const want = norm(fieldLabel);
            const card = Array.from(document.querySelectorAll('[role="listitem"]')).find((item) => {
              const heading = item.querySelector('[role="heading"], .M7eMe')?.textContent || '';
              return norm(heading) === want || (want.length >= 6 && norm(heading).includes(want));
            });
            if (!card) return false;
            const hasRemove = Boolean(card.querySelector('[aria-label*="Remove" i], [aria-label*="Delete" i]'));
            const txt = (card.textContent || '').toLowerCase();
            return hasRemove || (stem.length >= 4 && txt.includes(stem));
          },
        })
        .then((r) => Boolean(r?.[0]?.result))
        .catch(() => false);

      if (formCheck) {
        confirmedOnForm = true;
        break;
      }

      if (uploadTriggered) {
        // Already pushed bytes into Drive Picker; wait for Drive upload to finish and attach back to the form.
        continue;
      }

      const frameResults = await chrome.scripting
        .executeScript({
          target: { tabId, allFrames: true },
          args: [safeName, mimeType, target.file.fileBase64, mark],
          func: (fileName: string, fileMime: string, b64: string, uploadMark: string) => {
            const href = (window.location.href || '').toLowerCase();
            const isTop = window === window.top;
            const looksLikePicker =
              href.includes('docs.google.com/picker') ||
              href.includes('drive.google.com') ||
              href.includes('picker.google.com') ||
              (!isTop && Boolean(document.querySelector('input[type="file"], [role="dialog"], [role="tablist"]')));

            // On top frame, only act if Google rendered a native file input inside a modal dialog.
            if (isTop && !document.querySelector('[role="dialog"] input[type="file"], .picker-dialog input[type="file"]')) {
              return { status: 'skip' as const };
            }
            if (!isTop && !looksLikePicker) {
              return { status: 'skip' as const };
            }

            // Collect file inputs including shadow roots.
            const collect = (root: Document | ShadowRoot, sel: string): Element[] => {
              const out: Element[] = Array.from(root.querySelectorAll(sel));
              for (const node of Array.from(root.querySelectorAll('*'))) {
                if ((node as HTMLElement).shadowRoot) {
                  out.push(...collect((node as HTMLElement).shadowRoot!, sel));
                }
              }
              return out;
            };

            const bodyText = (document.body?.innerText || '').toLowerCase();
            if (/sign in to continue|sign in with google/i.test(bodyText) && collect(document, 'input[type="file"]').length === 0) {
              return { status: 'needs_auth' as const };
            }

            const fileInputs = collect(document, 'input[type="file"]') as HTMLInputElement[];
            if (fileInputs.length === 0) {
              // Switch to the "Upload" tab so Google mounts `<input type="file">`.
              const tabs = collect(document, '[role="tab"], button, [role="button"]') as HTMLElement[];
              const uploadTab = tabs.find((el) => {
                const label = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim();
                return /^upload$/i.test(label) && el.getAttribute('aria-selected') !== 'true';
              });
              if (uploadTab && uploadTab.getAttribute('data-js-clicked-upload') !== '1') {
                uploadTab.setAttribute('data-js-clicked-upload', '1');
                uploadTab.click();
                return { status: 'switched_tab' as const };
              }
              return { status: 'waiting' as const };
            }

            const input = fileInputs[0];
            if (input.getAttribute('data-js-upload-mark') === uploadMark) {
              return { status: 'already_triggered' as const };
            }

            try {
              const bin = atob(b64);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              const file = new File([bytes], fileName, { type: fileMime });
              const dt = new DataTransfer();
              dt.items.add(file);

              let assigned = false;
              try {
                input.files = dt.files;
                assigned = Boolean(input.files && input.files.length > 0);
              } catch {
                // fallback below
              }
              if (!assigned) {
                const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files');
                desc?.set?.call(input, dt.files);
                assigned = Boolean(input.files && input.files.length > 0);
              }

              input.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
              input.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));

              // Also dispatch drag-and-drop on any Google Picker dropzone if present (many Picker builds listen to drop).
              const dropzone =
                (collect(
                  document,
                  '[data-drop-target], [aria-label*="drag" i], [aria-label*="drop" i], [class*="drop-zone" i], [class*="dropzone" i], .picker-dialog-content',
                )[0] as HTMLElement | undefined) ?? input.parentElement;

              if (!assigned || dropzone) {
                try {
                  const targetEl = dropzone || input;
                  targetEl.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
                  targetEl.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
                  targetEl.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
                } catch {
                  // Ignore if DragEvent constructor is restricted in this frame
                }
              }

              input.setAttribute('data-js-upload-mark', uploadMark);
              return { status: 'uploaded' as const, assigned, href };
            } catch (e) {
              return { status: 'error' as const, message: String(e) };
            }
          },
        })
        .catch(() => []);

      for (const fr of frameResults || []) {
        const res = fr?.result as { status?: string } | undefined;
        if (res?.status === 'needs_auth') {
          needsAuth = true;
          break;
        }
        if (res?.status === 'uploaded' || res?.status === 'already_triggered') {
          uploadTriggered = true;
          opts.onStatus?.(`Uploading "${safeName}" into Google Drive…`);
          break;
        }
      }
      if (needsAuth) break;
    }

    if (idx >= 0) {
      if (confirmedOnForm) {
        updatedDetails[idx] = { ...updatedDetails[idx], status: 'FILLED', value: safeName, reason: undefined };
        filledDelta += 1;
      } else if (uploadTriggered) {
        anyRemainingDrivePicker = true;
        updatedDetails[idx] = {
          ...updatedDetails[idx],
          status: 'NEEDS_REVIEW',
          value: safeName,
          reason: `Upload started in Google Drive Picker — wait a moment and confirm "${safeName}" appears in the form before submitting.`,
        };
      } else if (needsAuth) {
        anyRemainingDrivePicker = true;
        updatedDetails[idx] = {
          ...updatedDetails[idx],
          status: 'NEEDS_REVIEW',
          value: safeName,
          reason: `Sign in to Google Drive in the Picker dialog, or download "${safeName}" below and click "Add File".`,
        };
      } else {
        anyRemainingDrivePicker = true;
        updatedDetails[idx] = {
          ...updatedDetails[idx],
          status: 'NEEDS_REVIEW',
          value: safeName,
          reason: `Google Drive Picker did not accept scripted upload — click "Download" below and drop "${safeName}" into the open Upload tab.`,
        };
      }
    }
  }

  const nextWarnings = anyRemainingDrivePicker
    ? fillResult.warnings
    : fillResult.warnings.filter((w) => !/Google Drive Picker/i.test(w));

  return {
    ...fillResult,
    filledCount: fillResult.filledCount + filledDelta,
    details: updatedDetails,
    warnings: nextWarnings,
  };
}
