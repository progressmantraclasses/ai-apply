/** DOM helpers that also see inside open shadow roots (LinkedIn renders parts of messaging there). */

export function deepQueryAll<T extends Element = HTMLElement>(root: ParentNode, selector: string): T[] {
  const out: T[] = [];
  const seen = new Set<ParentNode>();
  const walk = (node: ParentNode) => {
    if (seen.has(node)) return;
    seen.add(node);
    node.querySelectorAll<T>(selector).forEach((el) => out.push(el));
    const all = node.querySelectorAll<HTMLElement>('*');
    for (const el of Array.from(all)) {
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(root);
  return out;
}

export function parentOf(node: Node): Element | null {
  if (node.parentElement) return node.parentElement;
  const root = node.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

export function ancestors(node: Node, max = 14): Element[] {
  const out: Element[] = [];
  let cur: Element | null = parentOf(node);
  while (cur && out.length < max) {
    out.push(cur);
    cur = parentOf(cur);
  }
  return out;
}

export function isVisibleEl(el: Element | null | undefined): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return false;
  const st = getComputedStyle(el);
  return st.visibility !== 'hidden' && st.display !== 'none';
}
