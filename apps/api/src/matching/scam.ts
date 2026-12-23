export interface ScamAssessment {
  risk: 'NONE' | 'LOW' | 'HIGH';
  signals: string[];
}

const SIGNALS: Array<{ re: RegExp; label: string; weight: number }> = [
  { re: /\b(registration|security|training|processing|joining|refundable)\s+(?:fee|deposit|charges?|amount)\b/i, label: 'Asks for a fee or deposit', weight: 3 },
  { re: /\bpay\b[^.\n]{0,40}\b(?:to (?:get|secure|confirm)|before (?:joining|interview))\b/i, label: 'Asks you to pay before joining', weight: 3 },
  { re: /\b(apply|contact|send (?:cv|resume)|reply)\b[^.\n]{0,60}\b(?:only on |via |through )?whats\s?app\b/i, label: 'Applications only through WhatsApp', weight: 2 },
  { re: /\b(?:telegram)\b[^.\n]{0,40}\b(?:apply|contact|join)\b/i, label: 'Applications through Telegram', weight: 2 },
  { re: /\b(?:no interview|direct (?:joining|selection)|100% (?:placement|job) guarantee|guaranteed (?:job|placement))\b/i, label: 'Guaranteed job without interview', weight: 3 },
  { re: /\b(?:earn|income)\s+(?:up to\s+)?(?:rs\.?|inr|₹)?\s*\d{2,3}[,\d]*\s*(?:\/|per)\s*(?:day|week)\b/i, label: 'Unrealistic daily earnings', weight: 2 },
  { re: /\bwork from home\b[^.\n]{0,60}\b(?:typing|data entry|form filling|copy paste|like and share)\b/i, label: 'Typing / copy-paste work-from-home offer', weight: 2 },
  { re: /@(?:gmail|yahoo|outlook|hotmail|rediffmail)\.com\b[^.\n]{0,60}\b(?:hr|recruit|career|hiring)\b|\b(?:hr|recruit|career|hiring)[^.\n]{0,60}@(?:gmail|yahoo|outlook|hotmail|rediffmail)\.com\b/i, label: 'HR contact uses a free email address', weight: 1 },
  { re: /\b(?:aadhaar|aadhar|pan card|bank (?:account|details)|otp|cvv)\b[^.\n]{0,60}\b(?:send|share|submit|upload)\b/i, label: 'Asks for bank or ID details up front', weight: 3 },
];

// "We never ask for a registration fee" is an honest employer warning people about scams, not a scam.
const DENIAL = /\b(?:never|not|no|don'?t|doesn'?t|without|beware|free of)\b[^.\n!?]{0,60}$/i;

/** Cheap text check for fake-job patterns that hit fresher and intern applicants the hardest. */
export function assessScamRisk(text: string): ScamAssessment {
  const t = text || '';
  let score = 0;
  const signals: string[] = [];
  for (const s of SIGNALS) {
    const m = s.re.exec(t);
    if (m && !(s.weight === 3 && DENIAL.test(t.slice(Math.max(0, m.index - 80), m.index)))) {
      score += s.weight;
      signals.push(s.label);
    }
  }
  return { risk: score >= 3 ? 'HIGH' : score >= 1 ? 'LOW' : 'NONE', signals };
}
