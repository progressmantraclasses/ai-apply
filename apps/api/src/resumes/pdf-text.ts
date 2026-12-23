/**
 * Text for the PDF writer. The built-in PDF fonts only have Western European letters, so everything else is written
 * in Latin letters instead of "?": other Latin alphabets lose their accent, and Indian scripts, Cyrillic and Greek are
 * romanised. The DOCX export keeps the original script.
 */

// Letters that Unicode does not decompose into base + accent, and symbols that are common in resumes.
const SPECIAL: Record<string, string> = {
  '‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"', '„': '"', '–': '-', '—': '-', '‐': '-', '‑': '-', '−': '-', '•': '-', '●': '-', '▪': '-', '◦': '-', '\u0095': '-', '…': '...',
  '₹': 'Rs ', '€': 'EUR ', '→': '->', '←': '<-', '⇒': '=>', '≥': '>=', '≤': '<=', '≈': '~', '✓': '-', '✔': '-', '★': '*', '™': '(TM)', '\r': ' ', '\t': ' ',
  ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ı: 'i', ħ: 'h', Ħ: 'H', œ: 'oe', Œ: 'OE', ŋ: 'n', ƒ: 'f', ə: 'e', Ə: 'E', ẞ: 'SS',
};

const CYR = 'а:a б:b в:v г:g д:d е:e ё:yo ж:zh з:z и:i й:y к:k л:l м:m н:n о:o п:p р:r с:s т:t у:u ф:f х:kh ц:ts ч:ch ш:sh щ:shch ъ: ы:y ь: э:e ю:yu я:ya і:i ї:yi є:ye ґ:g ў:u ј:j љ:lj њ:nj ћ:c ђ:dj џ:dz ѓ:gj ќ:kj ѕ:dz';
const GREEK = 'α:a β:v γ:g δ:d ε:e ζ:z η:i θ:th ι:i κ:k λ:l μ:m ν:n ξ:x ο:o π:p ρ:r σ:s ς:s τ:t υ:y φ:f χ:ch ψ:ps ω:o';
const LETTERS = new Map([...CYR.split(' '), ...GREEK.split(' ')].map((x) => x.split(':') as [string, string]));

// Indian scripts share one layout, 0x80 apart, so the Devanagari table serves all of them.
const INDIC_CONSONANT: Record<number, string> = {
  0x15: 'k', 0x16: 'kh', 0x17: 'g', 0x18: 'gh', 0x19: 'ng', 0x1a: 'ch', 0x1b: 'chh', 0x1c: 'j', 0x1d: 'jh', 0x1e: 'n', 0x1f: 't', 0x20: 'th', 0x21: 'd', 0x22: 'dh', 0x23: 'n', 0x24: 't', 0x25: 'th', 0x26: 'd', 0x27: 'dh',
  0x28: 'n', 0x29: 'n', 0x2a: 'p', 0x2b: 'ph', 0x2c: 'b', 0x2d: 'bh', 0x2e: 'm', 0x2f: 'y', 0x30: 'r', 0x31: 'r', 0x32: 'l', 0x33: 'l', 0x34: 'zh', 0x35: 'v', 0x36: 'sh', 0x37: 'sh', 0x38: 's', 0x39: 'h',
  0x58: 'q', 0x59: 'kh', 0x5a: 'g', 0x5b: 'z', 0x5c: 'r', 0x5d: 'rh', 0x5e: 'f', 0x5f: 'y',
};
const INDIC_VOWEL: Record<number, string> = { 0x05: 'a', 0x06: 'aa', 0x07: 'i', 0x08: 'ee', 0x09: 'u', 0x0a: 'oo', 0x0b: 'ri', 0x0e: 'e', 0x0f: 'e', 0x10: 'ai', 0x12: 'o', 0x13: 'o', 0x14: 'au' };
const INDIC_SIGN: Record<number, string> = { 0x3e: 'a', 0x3f: 'i', 0x40: 'i', 0x41: 'u', 0x42: 'u', 0x43: 'ri', 0x46: 'e', 0x47: 'e', 0x48: 'ai', 0x4a: 'o', 0x4b: 'o', 0x4c: 'au' };

function indicWord(word: string): string {
  const cps = [...word].map((c) => c.codePointAt(0) as number);
  const base = cps[0] - ((cps[0] - 0x900) % 0x80);
  // Hindi, Punjabi and Gujarati drop the last inherent vowel ("राम" is Ram); southern scripts and Bengali keep it closer.
  const dropsFinal = base === 0x900 || base === 0xa00 || base === 0xa80;
  let out = '';
  for (let i = 0; i < cps.length; i += 1) {
    const o = (cps[i] - 0x900) % 0x80;
    const next = i + 1 < cps.length ? (cps[i + 1] - 0x900) % 0x80 : -1;
    if (INDIC_CONSONANT[o]) {
      out += INDIC_CONSONANT[o];
      if (next in INDIC_SIGN || next === 0x4d || next === 0x3c) continue;
      if (next === -1 && dropsFinal && i > 0) continue;
      out += 'a';
    } else if (INDIC_VOWEL[o]) out += INDIC_VOWEL[o];
    else if (INDIC_SIGN[o]) out += INDIC_SIGN[o];
    else if (o === 0x01 || o === 0x02) out += 'n';
    else if (o === 0x03) out += 'h';
    else if (o === 0x3c && !(next in INDIC_SIGN) && next !== 0x4d) out += next === -1 && dropsFinal ? '' : 'a';
    else if (o >= 0x66 && o <= 0x6f) out += String(o - 0x66);
  }
  return out ? out[0].toUpperCase() + out.slice(1) : '';
}

/** Map text to what the standard PDF fonts can show. Latin-1 letters pass through unchanged. */
export function toLatin(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const romanised = text.normalize('NFC').replace(/[\u0900-\u0d7f]+/g, indicWord);
  let out = '';
  for (const ch of romanised) {
    const c = ch.codePointAt(0) as number;
    if ((c >= 0x20 && c <= 0x7e) || (c >= 0xa1 && c <= 0xff)) out += ch;
    else if (SPECIAL[ch] !== undefined) out += SPECIAL[ch];
    else if (/\s/.test(ch) || c === 0xa0) out += ' ';
    else if (/[\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufe00-\ufe0f\ufeff\u00ad\p{M}]/u.test(ch) || c < 0x20) continue;
    else {
      const low = LETTERS.get(ch.toLowerCase());
      if (low !== undefined) {
        out += ch === ch.toLowerCase() ? low : low.charAt(0).toUpperCase() + low.slice(1);
        continue;
      }
      const base = ch.normalize('NFKD').replace(/\p{M}/gu, '');
      out += /^[\x20-\x7e]+$/.test(base) ? base : LETTERS.get(base.toLowerCase()) ?? '?';
    }
  }
  return out;
}
