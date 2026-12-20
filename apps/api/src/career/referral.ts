export interface ReferralHints {
  searches: Array<{ label: string; url: string }>;
  messageTemplate: string;
}

const enc = encodeURIComponent;

/** LinkedIn people-search links and an honest referral request. No scraping: the user opens the links themselves. */
export function buildReferralHints(params: {
  company: string;
  jobTitle: string;
  candidateName: string;
  college?: string | null;
  topSkill?: string | null;
}): ReferralHints {
  const base = 'https://www.linkedin.com/search/results/people/?keywords=';
  const searches = [
    { label: `People at ${params.company}`, url: `${base}${enc(params.company)}` },
    { label: `Recruiters at ${params.company}`, url: `${base}${enc(`${params.company} recruiter talent acquisition`)}` },
    { label: `${params.jobTitle} at ${params.company}`, url: `${base}${enc(`${params.company} ${params.jobTitle}`)}` },
  ];
  if (params.college) searches.unshift({ label: `${params.college} alumni at ${params.company}`, url: `${base}${enc(`${params.company} ${params.college}`)}` });
  const intro = params.college ? `I am a student/graduate from ${params.college}` : 'I am an early-career candidate';
  return {
    searches,
    messageTemplate: `Hi [Name],\n\n${intro} and I am applying for the ${params.jobTitle} role at ${params.company}${params.topSkill ? `, where my ${params.topSkill} work is a good fit` : ''}. Would you be open to a 5 minute chat or to referring me if you think I am a fit? I have attached my resume and can share more details.\n\nThank you for your time,\n${params.candidateName}`,
  };
}
