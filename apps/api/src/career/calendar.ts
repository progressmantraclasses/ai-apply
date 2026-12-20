export interface CalendarEvent {
  date: string;
  kind: 'DEADLINE' | 'FOLLOW_UP' | 'INTERVIEW' | 'SEASON';
  title: string;
  detail?: string;
  jobId?: string;
  applicationId?: string;
}

/** Typical Indian fresher / intern hiring windows. Guidance only: real dates vary by company. */
export function hiringSeasons(now = new Date()): CalendarEvent[] {
  const y = now.getFullYear();
  const windows: Array<{ month: number; title: string; detail: string }> = [
    { month: 7, title: 'On-campus placement season opens', detail: 'Final-year batch drives from Aug to Dec. Register with your college placement cell.' },
    { month: 0, title: 'Off-campus fresher hiring peaks', detail: 'Many MNCs open off-campus drives for the graduating batch from Jan to Mar.' },
    { month: 2, title: 'Summer internship applications', detail: 'Mar to May is when most summer internships are posted.' },
    { month: 9, title: 'Winter internship and pre-placement offers', detail: 'Oct to Dec: winter internships and PPO conversions.' },
  ];
  const out: CalendarEvent[] = [];
  for (const w of windows) {
    for (const year of [y, y + 1]) {
      const d = new Date(Date.UTC(year, w.month, 1));
      if (d.getTime() >= now.getTime() - 30 * 86_400_000) out.push({ date: d.toISOString().slice(0, 10), kind: 'SEASON', title: w.title, detail: w.detail });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);
}
