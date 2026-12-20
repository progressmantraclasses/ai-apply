export type LinkStatus = 'OK' | 'DEAD' | 'UNKNOWN';

const DEAD_TEXT = [
  /no longer (?:accepting|available|open|active|hiring)/i,
  /(?:position|job|role|vacancy|posting|requisition) (?:has been|is|was) (?:filled|closed|removed|cancel+ed|expired|taken down)/i,
  /this (?:job|position|posting|opening|role) (?:is )?(?:no longer|has expired|has closed|is closed|isn'?t available)/i,
  /(?:job|page|position|posting) (?:was )?not found/i,
  /we (?:couldn'?t|could not|can'?t) find (?:that|this|the) (?:job|page|position)/i,
  /applications? (?:are |is )?(?:now )?closed/i,
  /(?:opening|vacancy) (?:has )?expired/i,
  /sorry,? (?:this|that) (?:job|position) (?:is )?(?:no longer|not)/i,
];

/** Decides from an HTTP status and page text whether a job link still points at an open posting. */
export function classifyLink(status: number, bodyText: string): LinkStatus {
  if (status === 404 || status === 410) return 'DEAD';
  if (status >= 500 || status === 0) return 'UNKNOWN';
  if (status === 401 || status === 403 || status === 429) return 'UNKNOWN';
  if (status >= 200 && status < 400) {
    const text = (bodyText || '').slice(0, 60_000);
    if (DEAD_TEXT.some((re) => re.test(text))) return 'DEAD';
    return 'OK';
  }
  return 'UNKNOWN';
}
