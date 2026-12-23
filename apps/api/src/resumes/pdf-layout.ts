/**
 * Page text from a PDF, using where each piece sits on the page. The library default joins pieces of one line without
 * a space ("Pvt LtdNov 2025") and reads a two-column resume straight across, mixing the sidebar into the jobs.
 */

interface TextItem {
  str: string;
  /** [a, b, c, d, x, y] */
  transform: number[];
  width: number;
}
interface Piece {
  str: string;
  x: number;
  end: number;
  y: number;
  size: number;
}
interface PageData {
  getTextContent(opts: { normalizeWhitespace: boolean; disableCombineTextItems: boolean }): Promise<{ items: TextItem[] }>;
}

const MIN_GAP = 14;

/** Pieces that share a baseline, left to right, top to bottom. */
function rowsOf(pieces: Piece[]): Piece[][] {
  const rows: Piece[][] = [];
  for (const p of [...pieces].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].y - p.y) <= 2) row.push(p);
    else rows.push([p]);
  }
  return rows.map((r) => r.sort((a, b) => a.x - b.x));
}

/**
 * The x position of an empty strip between two columns, or null. Right-aligned dates also leave a gap, but there most
 * other lines run across it, while a real column gutter is crossed by almost nothing except the page header.
 */
function findGutter(rows: Piece[][]): number | null {
  if (rows.length < 10) return null;
  const candidates = new Set<number>();
  for (const row of rows) for (let i = 1; i < row.length; i += 1) if (row[i].x - row[i - 1].end >= MIN_GAP) candidates.add(Math.round(row[i].x) - 4);
  let best: { x: number; both: number } | null = null;
  for (const x of candidates) {
    let both = 0;
    let crossing = 0;
    let left = 0;
    let right = 0;
    for (const row of rows) {
      const l = row.some((p) => p.end <= x);
      const r = row.some((p) => p.x >= x);
      if (row.some((p) => p.x < x && p.end > x)) crossing += 1;
      else if (l && r) both += 1;
      if (l) left += 1;
      if (r) right += 1;
    }
    if (both >= 6 && crossing <= rows.length * 0.2 && left >= rows.length * 0.3 && right >= rows.length * 0.3 && (!best || both > best.both)) best = { x, both };
  }
  return best?.x ?? null;
}

function joinRow(row: Piece[]): string {
  let out = '';
  let end = 0;
  for (const p of row) {
    const gap = p.x - end;
    if (out && gap > p.size * 0.15 && !/\s$/.test(out) && !/^\s/.test(p.str)) out += gap > p.size * 2.5 ? '   ' : ' ';
    out += p.str;
    end = p.end;
  }
  return out.trimEnd();
}

export async function pageToText(page: PageData): Promise<string> {
  const { items } = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
  const pieces = items
    .filter((i) => i.str)
    .map((i): Piece => ({ str: i.str, x: i.transform[4], y: i.transform[5], end: i.transform[4] + (i.width || 0), size: Math.abs(i.transform[3]) || Math.abs(i.transform[0]) || 10 }));
  const rows = rowsOf(pieces.filter((p) => p.str.trim()));
  const gutter = findGutter(rows);
  if (gutter !== null) {
    // Page header lines that span both columns stay on top, then the left column, then the right one.
    const firstSplit = rows.findIndex((r) => !r.some((p) => p.x < gutter && p.end > gutter));
    const head = rows.slice(0, firstSplit).map(joinRow);
    const body = rows.slice(firstSplit);
    const side = (keep: (p: Piece) => boolean) => body.map((r) => joinRow(r.filter(keep))).filter(Boolean);
    return [...head, ...side((p) => p.x < gutter), '', ...side((p) => p.x >= gutter)].join('\n');
  }
  // One column: keep the order the file was written in and only add the missing spaces.
  const lines: Piece[][] = [];
  for (const p of pieces) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line[line.length - 1].y - p.y) <= 0.5) line.push(p);
    else lines.push([p]);
  }
  return lines.map(joinRow).join('\n');
}
