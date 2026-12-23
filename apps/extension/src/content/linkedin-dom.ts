/** Fast lookups and condition waits for LinkedIn, whose pages have thousands of nodes and some open shadow roots. */

/** The document plus every open shadow root. Collected in one pass and reused for all selectors of a lookup. */
export function searchRoots(root: ParentNode): ParentNode[] {
  const out: ParentNode[] = [root];
  for (let i = 0; i < out.length; i += 1) {
    for (const el of out[i].querySelectorAll('*')) if (el.shadowRoot) out.push(el.shadowRoot);
  }
  return out;
}

export function queryIn<T extends Element = HTMLElement>(roots: ParentNode[], selector: string): T[] {
  return roots.flatMap((r) => Array.from(r.querySelectorAll<T>(selector)));
}

/**
 * Resolves as soon as `check` returns something. It looks again whenever the page changes (at most every 40 ms) and
 * on a slow timer, because changes inside shadow roots and layout-only changes are not reported to the observer.
 */
export function waitForDom<T>(doc: Document, check: () => T | null | undefined, timeoutMs: number): Promise<T | null> {
  const now = check();
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    let queued = 0;
    let finished = false;
    const finish = (value: T | null) => {
      if (finished) return;
      finished = true;
      observer.disconnect();
      clearInterval(poll);
      clearTimeout(deadline);
      clearTimeout(queued);
      resolve(value);
    };
    const look = () => {
      queued = 0;
      if (finished) return;
      const v = check();
      if (v) finish(v);
    };
    const observer = new MutationObserver(() => {
      if (!queued) queued = window.setTimeout(look, 40);
    });
    const poll = window.setInterval(look, 120);
    const deadline = window.setTimeout(() => finish(check() ?? null), timeoutMs);
    observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'aria-disabled', 'class', 'style', 'hidden'] });
  });
}
