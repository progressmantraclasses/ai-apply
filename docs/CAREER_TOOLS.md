# Career tools: what was added and how to run it

## Matching (rewritten)
`apps/api/src/matching/scoring.ts` is a pure scorer. Weights (`MATCH_WEIGHTS`): skills 35, role 20, experience 15, location 12, freshness 8, employment type 5, pay 5.

- Must-have skills count 3x nice-to-have; missing most must-haves caps the score at 55.
- Role fit uses role families (SDE = Software Engineer = Developer, etc.). A different field caps the score at 45.
- Level fit reads the stored `minExperience / careerLevel / fresherFriendly` columns, not the first number in the text.
- City aliases (Bengaluru = Bangalore, Gurgaon = Gurugram, NCR cluster). "Only preferred cities" is a hard filter.
- Dealbreakers (excluded keywords/companies, unpaid internships), scam signals, dead links, applied and dismissed jobs are removed.
- `recommendations()` scores a pool of up to ~400 jobs (newest 250 + title matches for target roles), de-duplicates the same posting, returns the top 50, and never calls the AI. The AI summary is only used when a job card is analysed (`POST /matching/analyze/:jobId`).
- Thumbs up / down / hide: `POST /matching/feedback/:jobId` (`RELEVANT | NOT_RELEVANT | DISMISSED`).

## New endpoints (`/career`)
| Endpoint | Purpose |
|---|---|
| `GET completeness` | Profile strength % and next steps |
| `GET top-picks` | Best 10 jobs now (in-app; no email is sent) |
| `POST jobs/:id/apply-pack` | Best resume, cover letter, standard answers, eligibility, duplicate check, warnings; `queue: true` adds to the auto-apply queue |
| `GET jobs/:id/eligibility` | CGPA, marks, batch, backlog and branch check against the posting |
| `GET jobs/:id/duplicate-check` | Same role listed twice, or too many applications to one company |
| `GET jobs/:id/resume` | Multi-resume routing |
| `GET jobs/:id/interview-prep`, `GET jobs/:id/referral` | Questions and LinkedIn search links |
| `GET/POST/PATCH/DELETE alerts`, `POST alerts/:id/run` | Saved searches; matches arrive as in-app notifications |
| `GET/POST/PATCH/DELETE rules`, `POST rules/run`, `GET rules/pacing` | Auto-apply rules, daily cap, pacing. Rules only queue jobs; the user still reviews and submits |
| `GET roadmap`, `GET insights`, `GET follow-ups`, `GET calendar` | Skill gaps with free resources, weekly stats, follow-up drafts, deadlines |
| `GET queue/:id/diagnosis`, `POST queue/:id/retry` | Why an auto-apply item failed and a retry |
| `POST quick-match` | Score a page the browser extension is looking at (nothing stored) |
| `POST admin/link-check`, `POST admin/watch-career-pages` | Admin: run the link checker / career page watcher now |

## Background jobs
Set `ENABLE_CAREER_SCHEDULER=1` on one API deployment (see `.env.example`). A Redis lock keeps replicas from running the same tick twice.

## Database
Run `npx prisma migrate deploy` for `0018_matching_feedback_alerts_rules` (job feedback, saved searches, auto-apply rules, job link health and company type columns).

## Not done on purpose
- Daily Top-10 **email** digest (asked to hold). Top picks are in-app only.
- Auto-updating the tracker from Gmail replies.
