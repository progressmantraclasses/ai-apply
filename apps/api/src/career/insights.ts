export interface InsightApplication {
  status: string;
  createdAt: Date;
  submittedAt?: Date | null;
  title: string;
  companyName: string;
  jobType?: string | null;
  followUpAt?: Date | null;
  updatedAt: Date;
}

export interface WeeklyInsights {
  periodDays: number;
  applied: number;
  responses: number;
  interviews: number;
  offers: number;
  rejected: number;
  responseRate: number | null;
  byJobType: Array<{ jobType: string; applied: number; responses: number; responseRate: number | null }>;
  needsFollowUp: Array<{ title: string; companyName: string; daysSince: number }>;
  headline: string;
  tips: string[];
}

const SENT = new Set(['APPLIED', 'INTERVIEW', 'ASSESSMENT', 'OFFER', 'REJECTED']);
const RESPONDED = new Set(['INTERVIEW', 'ASSESSMENT', 'OFFER', 'REJECTED']);

export function buildInsights(apps: InsightApplication[], now = new Date(), periodDays = 7): WeeklyInsights {
  const since = now.getTime() - periodDays * 86_400_000;
  const when = (a: InsightApplication) => (a.submittedAt ?? a.createdAt).getTime();
  const inPeriod = apps.filter((a) => SENT.has(a.status) && when(a) >= since);
  const sentAll = apps.filter((a) => SENT.has(a.status));
  const responses = sentAll.filter((a) => RESPONDED.has(a.status));

  const groups = new Map<string, { applied: number; responses: number }>();
  for (const a of sentAll) {
    const key = a.jobType || 'UNKNOWN';
    const g = groups.get(key) ?? { applied: 0, responses: 0 };
    g.applied += 1;
    if (RESPONDED.has(a.status) && a.status !== 'REJECTED') g.responses += 1;
    groups.set(key, g);
  }
  const byJobType = [...groups.entries()]
    .map(([jobType, g]) => ({ jobType, ...g, responseRate: g.applied >= 3 ? Math.round((g.responses / g.applied) * 100) : null }))
    .sort((a, b) => b.applied - a.applied);

  const needsFollowUp = apps
    .filter((a) => a.status === 'APPLIED')
    .map((a) => ({ a, days: Math.floor((now.getTime() - when(a)) / 86_400_000) }))
    .filter(({ a, days }) => days >= 7 && (!a.followUpAt || a.followUpAt.getTime() <= now.getTime()))
    .sort((x, y) => y.days - x.days)
    .slice(0, 10)
    .map(({ a, days }) => ({ title: a.title, companyName: a.companyName, daysSince: days }));

  const positive = sentAll.filter((a) => ['INTERVIEW', 'ASSESSMENT', 'OFFER'].includes(a.status)).length;
  const responseRate = sentAll.length >= 5 ? Math.round((responses.length / sentAll.length) * 100) : null;

  const tips: string[] = [];
  if (inPeriod.length === 0) tips.push('You have not applied this week. Open your top picks and apply to 3 today.');
  if (sentAll.length >= 10 && positive === 0) tips.push('10+ applications and no interview yet: tailor your resume for each job and check your ATS score.');
  const best = byJobType.filter((g) => g.responseRate !== null).sort((a, b) => (b.responseRate ?? 0) - (a.responseRate ?? 0))[0];
  if (best && best.responseRate! > 0) tips.push(`${best.jobType.replace('_', ' ').toLowerCase()} roles are getting you the most replies (${best.responseRate}%). Lean into those.`);
  if (needsFollowUp.length) tips.push(`${needsFollowUp.length} application${needsFollowUp.length === 1 ? ' is' : 's are'} a week old with no news. Send a short follow-up.`);

  return {
    periodDays,
    applied: inPeriod.length,
    responses: inPeriod.filter((a) => RESPONDED.has(a.status)).length,
    interviews: sentAll.filter((a) => a.status === 'INTERVIEW' || a.status === 'ASSESSMENT').length,
    offers: sentAll.filter((a) => a.status === 'OFFER').length,
    rejected: sentAll.filter((a) => a.status === 'REJECTED').length,
    responseRate,
    byJobType,
    needsFollowUp,
    headline: inPeriod.length ? `${inPeriod.length} applied in the last ${periodDays} days${responseRate !== null ? `, ${responseRate}% overall reply rate` : ''}.` : `No applications in the last ${periodDays} days.`,
    tips,
  };
}

export function followUpDraft(params: { candidateName: string; title: string; company: string; daysSince: number }): string {
  return `Hi,\n\nI applied for the ${params.title} role at ${params.company} about ${params.daysSince} days ago and wanted to check in on the status of my application. I remain very interested in the role and would be glad to share anything else that would help.\n\nThank you for your time.\n\nRegards,\n${params.candidateName}`;
}
