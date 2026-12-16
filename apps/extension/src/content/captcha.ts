/**
 * Simple text-image CAPTCHA helpers (an <img> showing characters + an <input> to type them).
 * reCAPTCHA / hCaptcha / Turnstile live in cross-origin iframes and are deliberately NOT handled here.
 */

export interface CapturedCaptcha {
  found: boolean;
  imageBase64?: string;
  mimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
  hint?: string;
  reason?: string;
}

const IMG_SELECTORS = [
  'img[src*="captcha" i]',
  'img[id*="captcha" i]',
  'img[class*="captcha" i]',
  'img[alt*="captcha" i]',
  'canvas[id*="captcha" i]',
].join(',');

const INPUT_SELECTORS = [
  'input[name*="captcha" i]',
  'input[id*="captcha" i]',
  'input[placeholder*="captcha" i]',
  'input[aria-label*="captcha" i]',
  'input[autocomplete="off"][name*="code" i]',
].join(',');

const MAX_BYTES = 900_000;

function isVisible(el: Element): boolean {
  const r = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  return r.width > 20 && r.height > 10 && style.visibility !== 'hidden' && style.display !== 'none';
}

function findCaptchaImage(doc: Document): HTMLImageElement | HTMLCanvasElement | null {
  const candidates = Array.from(doc.querySelectorAll<HTMLImageElement | HTMLCanvasElement>(IMG_SELECTORS));
  return candidates.find(isVisible) ?? null;
}

function findCaptchaInput(doc: Document): HTMLInputElement | null {
  const candidates = Array.from(doc.querySelectorAll<HTMLInputElement>(INPUT_SELECTORS));
  return candidates.find((i) => i.type !== 'hidden' && !i.disabled && isVisible(i)) ?? null;
}

function stripDataUrl(dataUrl: string): { base64: string; mime: CapturedCaptcha['mimeType'] } | null {
  const m = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return null;
  return { base64: m[2], mime: m[1] as CapturedCaptcha['mimeType'] };
}

async function blobToBase64(blob: Blob): Promise<{ base64: string; mime: CapturedCaptcha['mimeType'] } | null> {
  const mime = (['image/png', 'image/jpeg', 'image/webp'] as const).find((m) => m === blob.type);
  if (!mime || blob.size > MAX_BYTES) return null;
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { base64: btoa(bin), mime };
}

export async function captureTextCaptcha(doc: Document): Promise<CapturedCaptcha> {
  const img = findCaptchaImage(doc);
  const input = findCaptchaInput(doc);
  if (!img || !input) return { found: false, reason: 'No simple image captcha found' };

  let packed: { base64: string; mime: CapturedCaptcha['mimeType'] } | null = null;

  // 1) Draw to a canvas (works for same-origin / CORS-enabled images, and for <canvas> captchas).
  try {
    const w = img instanceof HTMLImageElement ? img.naturalWidth : img.width;
    const h = img instanceof HTMLImageElement ? img.naturalHeight : img.height;
    if (w && h) {
      const c = doc.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d')?.drawImage(img, 0, 0);
      packed = stripDataUrl(c.toDataURL('image/png'));
    }
  } catch {
    // tainted canvas — fall through to fetch
  }

  // 2) Re-fetch with the page's cookies (captcha is tied to the session, so we must not request a new one
  //    unless the server serves the same image for the same URL; if it rotates we simply fail safe).
  if (!packed && img instanceof HTMLImageElement && img.currentSrc) {
    try {
      const res = await fetch(img.currentSrc, { credentials: 'include', cache: 'force-cache' });
      if (res.ok) packed = await blobToBase64(await res.blob());
    } catch {
      // cross-origin without CORS
    }
  }

  if (!packed || packed.base64.length > MAX_BYTES * 1.4) {
    return { found: true, reason: 'Could not read captcha image pixels' };
  }
  const hint = (input.placeholder || input.getAttribute('aria-label') || '').slice(0, 120);
  return { found: true, imageBase64: packed.base64, mimeType: packed.mime, hint };
}

export function fillTextCaptcha(doc: Document, text: string): { filled: boolean } {
  const input = findCaptchaInput(doc);
  if (!input || !/^[A-Za-z0-9]{1,32}$/.test(text)) return { filled: false };
  // Use the native setter so React/Vue controlled inputs notice the change.
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  input.focus();
  if (setter) setter.call(input, text);
  else input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return { filled: input.value === text };
}
