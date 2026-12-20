# Non-ATS Engineering Jobs Scraping Instructions (Internships & Freshers)

This guide defines the exact workflow for scraping **custom (non-ATS) company career pages** one by one from:

1. [TOP_1000_GROWING_STARTUP_CAREER_PAGES.md](./TOP_1000_GROWING_STARTUP_CAREER_PAGES.md) (`1,000` startups)
2. [INDIA_MNC_FRESHER_INTERN_CAREER_PAGES.md](./INDIA_MNC_FRESHER_INTERN_CAREER_PAGES.md) (`860` MNCs & enterprises)

Outputs produced by the workflow:
- **CSV export:** [NON_ATS_ENGINEERING_FRESHER_INTERN_JOBS.csv](./NON_ATS_ENGINEERING_FRESHER_INTERN_JOBS.csv)
- **ApplyJobs Job Board (PostgreSQL `jobs` table):** inserted under `JobSource` **`Non-ATS Engineering Career Pages`** (`sourceType: MANUAL`, `atsPlatform: CUSTOM_CAREER_URL`, `approvalStatus: APPROVED`, `isBoardActive: true`, `applicationMode: EXTERNAL_PORTAL`) with canonical deduplication.

---

## 1. Mandatory Rules

### A. Ignore Every Company Using a Known ATS
Do **not** scrape any company whose career page (either listed in the `.md` file **or** discovered at runtime via redirect / iframe / embedded script / outbound job links) runs on a known ATS platform — those are synced separately via ApplyJobs' ATS sync engine:

- Greenhouse (`greenhouse.io`)
- Lever (`lever.co`)
- Ashby (`ashbyhq.com`)
- Workable (`workable.com`)
- SmartRecruiters (`smartrecruiters.com`)
- Workday (`myworkdayjobs.com`, `myworkdaysite.com`)
- Rippling (`ats.rippling.com`, `rippling.com/careers`)
- Gem (`jobs.gem.com`), Pinpoint (`pinpointhq.com`), Breezy (`breezy.hr`), Recruitee (`recruitee.com`)
- Darwinbox, Keka (`keka.com`), Freshteam (`freshteam.com`), Zoho Recruit (`zohorecruit.*`)
- iCIMS (`icims.com`), Taleo (`taleo.net`), SAP SuccessFactors (`successfactors.*`), Eightfold (`eightfold.ai`), Oracle Recruiting (`oraclecloud.com/hcmUI`), Jobvite (`jobvite.com`), BambooHR (`bamboohr.com`)
- Dover (`dover.com`), Wellfound (`wellfound.com`), YC Jobs (`ycombinator.com/companies/`), PyjamaHR (`pyjamahr.com`), Kula (`kula.ai`), Teamtailor (`teamtailor.com`), JazzHR (`applytojob.com`), TurboHire, Skillate, Zimyo, Phenom People, Avature, BrassRing, UltiPro/UKG, ADP, Paylocity, Paycom
- **Internshala (`internshala.com`)** — always excluded per repository policy

When a non-ATS page redirects to or embeds one of these at runtime, **skip it** and log it as `ATS_DETECTED_SKIPPED` with the detected ATS name/URL so it can be added to ATS Sync instead.

### B. Scrape One by One Safely & Respectfully
- Process websites sequentially (or with low per-host concurrency, never hammering one domain).
- Check `<origin>/robots.txt` before fetching; skip disallowed paths.
- Never bypass CAPTCHAs, Cloudflare challenges, HTTP `403` blocks, or login walls — log them honestly as `BLOCKED_SKIPPED`.
- Never fabricate, guess, or invent job postings, salaries, deadlines, or descriptions. Only store real job listings extracted directly from the company's live HTML / JSON-LD / embedded structured data.

### C. Engineering Jobs Only
Keep a posting **only** if its title clearly represents an **engineering / technical builder** role:
- **Include:** Software Engineer / Developer, SDE, SWE, Backend, Frontend, Full-Stack, Web Developer, Mobile / Android / iOS / Flutter / React Native, AI / ML / Machine Learning / Deep Learning / LLM / GenAI / NLP / Computer Vision, Data Engineer / Data Scientist / Analytics Engineer, DevOps / SRE / Cloud / Infrastructure / Platform, Cybersecurity / Security Engineer, QA / SDET / Test Automation, Embedded / Firmware / Hardware / VLSI / ASIC / RTL / FPGA / Robotics / Controls, Mechanical / Electrical / Electronics / Mechatronics / Aerospace / Systems / Network / Graduate Engineer Trainee (GET), Research Engineer, Tech / Engineering Intern.
- **Exclude:** Sales, BDE, BDR, SDR, Account Executive, Account Manager, Marketing, SEO, Growth Marketing, Social Media, Content Writer, Copywriter, HR, Recruiter, Talent Acquisition, Finance, Accounting, Audit, Tax, CA, Legal, Counsel, Procurement, Logistics, Supply Chain, Warehouse, Delivery, Driver, Store Manager, Receptionist, Admin, Customer Support, Customer Success, Nurse, Doctor, Pharmacist, Teacher, Counselor, Graphic/Brand Designer (non-engineering).

### D. Internship OR Fresher Full-Time Only
Using the same classification rules as [`packages/config/src/job-level.ts`](../packages/config/src/job-level.ts):
- **Accept `INTERNSHIP`:** `intern`, `internship`, `apprentice`, `apprenticeship`, `co-op`, `summer analyst`, `working student`, `werkstudent`.
- **Accept `FRESHER` (full-time entry-level):** `fresher`, `new grad`, `graduate`, `graduate engineer trainee (GET)`, `entry-level`, `campus hire`, `0–1 years` experience (with no senior/lead cue).
- **Reject:** `Senior`, `Sr.`, `Staff`, `Principal`, `Lead`, `Manager`, `Director`, `VP`, `Head`, `Architect`, `Distinguished`, `SDE-2/3`, `SWE-2/3`, `L4–L9`, `II/III/IV`, any role requiring `2+` years of experience, and non-intern `Contract`/`Part-time` listings.

### E. Output & Deduplication
1. **CSV file** (`docs/NON_ATS_ENGINEERING_FRESHER_INTERN_JOBS.csv`) with columns:
   `company_name,source_list,category,location,title,job_type,career_level,min_experience,max_experience,sync_group,application_url,career_page_url,employment_type,work_mode,posted_at,expires_at,extraction_method,description_excerpt`
2. **Database (`jobs` table via Prisma):**
   - Canonical key: `url:<normalizedCanonicalUrl>` (strips `utm_*`, `ref`, `gh_src`, hash, trailing slash, `www.`).
   - Also deduplicates against existing `companyName + title` (case-insensitive) so existing ATS-synced or manual jobs are never duplicated.
   - `approvalStatus: 'APPROVED'`, `isBoardActive: true`, `atsPlatform: 'CUSTOM_CAREER_URL'`, `applicationMode: 'EXTERNAL_PORTAL'`, `companyType: 'STARTUP' | 'MNC'`, `linkStatus: 'OK'`.
   - `expiresAt`: parsed from JSON-LD `validThrough` when present, otherwise `null` (re-checked later by the career link checker).

---

## 2. How to Run / Re-Run

The automated script implementing every rule above lives at [`scripts/scrape-non-ats-engineering-jobs.mjs`](../scripts/scrape-non-ats-engineering-jobs.mjs).

```powershell
# Preview only (writes CSV + audit report, does NOT touch PostgreSQL)
node scripts/scrape-non-ats-engineering-jobs.mjs --dry-run

# Full run: scrape non-ATS career pages, write CSV, and upsert into Job Board DB
node scripts/scrape-non-ats-engineering-jobs.mjs

# Optional: limit companies while testing
node scripts/scrape-non-ats-engineering-jobs.mjs --limit=50 --dry-run
```

Ensure PostgreSQL is running (Docker `applypilot-postgres` on `127.0.0.1:5433`) and root `.env` contains `DATABASE_URL` when running without `--dry-run`.

---

## 3. Extraction Priority Per Non-ATS Career Page

For each non-ATS company URL:
1. Check `robots.txt` for permission.
2. Fetch the career page (`HTTP 200` only; skip `403`/`404`/`5xx`/timeout/CAPTCHA).
3. Run **runtime ATS detection** on the final URL, `<iframe src>`, `<script src>`, canonical URL, and dominant outbound job links. If ATS detected → **skip & log `ATS_DETECTED_SKIPPED`**.
4. Extract jobs in priority order:
   - **JSON-LD `schema.org/JobPosting`** (highest accuracy — full title, description, location, `employmentType`, `datePosted`, `validThrough`, apply URL).
   - **Structured embedded JSON** (`__NEXT_DATA__`, `__NUXT__`, script JSON arrays containing job objects with `title` + detail URL/slug).
   - **Direct `<a>` job-detail links** matching real posting paths (`/job/`, `/jobs/<id>`, `/career/<id>`, `/careers/<id>`, `/position/`, `/opening/`, `/role/`, `/vacancy/`, `/requisition/`) with clean job-title anchor text (generic buttons like `"View Jobs"`, `"Apply Now"`, `"Learn More"` are rejected).
5. If zero jobs are found on the landing page, follow **at most 1** safe same-origin subpage link matching `/openings`, `/positions`, `/jobs`, `/opportunities`, or `/students`/`/university`/`/early-careers` (respecting `robots.txt`), repeat steps 3–4.
6. Apply **Engineering-Only** + **Internship/Fresher-Only** filters, canonicalize & deduplicate, verify job URLs are not ATS or Internshala, export CSV, and upsert into PostgreSQL.

---

## 4. Latest Verified Run Summary

Last run: **2026-12-19** (live DB import)

| Metric | Count |
| --- | ---: |
| Startups loaded | 1000 |
| MNCs loaded | 860 |
| Unique company career URLs | 1808 |
| Skipped upfront (known ATS) | 338 |
| Non-ATS websites scraped | 1470 |
| Skipped at runtime (ATS detected in redirect/HTML) | 517 |
| Verified engineering jobs saved to CSV | **12** |
| — Internships | 3 |
| — Fresher / Entry-Level Full-Time | 9 |
| Inserted into Job Board DB | 12 |
| Skipped as DB duplicates | 0 |
| Total active approved jobs on Job Board | 16 |

Status breakdown across scraped non-ATS sites:
- `ATS_DETECTED_SKIPPED`: 517
- `NO_STATIC_JOBS_DETECTED`: 512
- `NO_MATCHING_ENG_ENTRY_JOBS`: 219
- `BLOCKED_HTTP_403`: 144
- `NETWORK_OR_TIMEOUT`: 30
- `ROBOTS_DISALLOWED`: 17
- `BLOCKED_HTTP_429`: 13
- `MATCHED`: 9
- `HTTP_404`: 4
- `CHALLENGE_BLOCKED`: 2
- `HTTP_405`: 1
- `HTTP_307`: 1
- `HTTP_400`: 1

> Note: Many modern corporate/startup career pages are client-side JS SPAs or behind WAF/403 blocks — those are honestly skipped as `NO_STATIC_JOBS_DETECTED` or `BLOCKED_HTTP_403` without fabricating listings or bypassing bot protections.
