# JobSpirit – Response Quality & Feature Roadmap

> Goal: user ko **relevant jobs bina dhundhe mile**, aur **apply karna 1-2 click ka kaam** ho jaye.
> Yeh analysis aapke actual code (`matching.module.ts`, `job-filter.ts`, `ai/quality/*`, `auto-apply`, `extension`) padh kar likha hai, generic advice nahi.

---

## 1. Abhi kya hai (short audit)

| Area | Abhi ki state | Honest score |
|---|---|---|
| Job board + filters (Fresher / Intern / Experience) | SQL filter ready, `jobType`, `careerLevel`, `minExperience` stored | 7/10 |
| Job matching / recommendations | Keyword-overlap score, fixed weights, sirf 30 latest jobs | 4/10 |
| Resume tailor, ATS score, cover letter, outreach email | Fact bank + grounding + humanizer + judge bana hua hai | 7/10 |
| Auto-apply queue + Chrome extension | Queue, ATS adapters, form-fill, captcha solver | 7/10 |
| Career pages directory (860 India MNC) | Data hai, par jobs se connected nahi | 5/10 |
| Feedback loop (user ke action se seekhna) | Sirf writing ke liye `AiFeedback`, matching ke liye nahi | 1/10 |
| Application tracking / follow-up | Status events hain, reminders / insights nahi | 4/10 |

Sabse bada gap: **matching quality**. User ko jab "Recommended" tab me galat job upar dikhti hai, to baaki saari automation bekaar ho jati hai. Isliye pehle yahin fix karna hai.

---

## 2. Matching ki quality – code me kya problems hain (exact)

### 2.1 Sirf 30 newest jobs score hoti hain
`recommendations()` me `orderBy: createdAt desc, take: 30`. Matlab best job agar 31st position par hai to **kabhi dikhegi hi nahi**. Ranking sirf in 30 ke andar hoti hai.
**Fix:** pehle SQL se candidate pool (200-500) nikalo (filter + skills/title overlap + location), phir score karo, phir top 30-50 do.

### 2.2 Har job par ek-ek karke DB query + AI call (N+1 + slow)
Loop ke andar `findUnique` aur `analyzeJobForUser` -> har naye job par `provider.summarizeMatch` (LLM call). 30 jobs = 30 sequential LLM calls = slow + costly + rate-limit risk.
**Fix:**
- Score **bina LLM** ke compute karo (pure function, already `computeTransparentScore` hai).
- `jobMatch` ek hi query me `findMany` se lo.
- LLM explanation **lazy** do: sirf tab jab user job card kholta hai, ya sirf top 10 ke liye.

### 2.3 Skills ka matching "sab barabar" hai
`matchedSkills.length / requiredSkills.length`. Lekin `skills.ts` me `extractJdKeywords()` (must-have vs nice-to-have) already hai, matching use hi nahi karti.
**Fix:** must-have ko 2x-3x weight, nice-to-have ko 1x. Must-have me se 60% se kam match ho to score cap (e.g. max 55).

### 2.4 Job title / role ka match hi nahi hai
Score me kahin check nahi ki job "Frontend Developer" hai aur user "Data Analyst" target kar raha hai. Skills overlap (e.g. SQL, Python) se galat roles upar aa jate hain.
**Fix:** `targetRoles` (profile preference) vs job title ka similarity (alias map: SDE = Software Engineer = Developer; "Graduate Engineer Trainee" = fresher). Title mismatch par heavy penalty.

### 2.5 Experience regex bugdi hai
`extractMinimumExperienceYears` pehla number utha leti hai: `"10 years of company history"` ya `"2-4 years"` (range me 2 theek, par "up to 3 years" galat). Aur jab JD me experience nahi likha to default 80 de deta hai, fresher job ko bhi.
**Fix:** `Job.minExperience / maxExperience / careerLevel` columns **already DB me hain** (migration 0017). Unhe use karo, regex nahi. Fresher user + `fresherFriendly=true` job = 100, over-qualified user (5 yrs) + intern job = bahut kam.

### 2.6 Location "neutral = 70" ka default
Agar job location unknown ya match nahi, tab bhi 70 milta hai. Bangalore-only user ko Noida ki job 70 pe dikhti hai.
**Fix:** city alias (Bengaluru = Bangalore, Gurgaon = Gurugram, NCR cluster), relocation willingness (`willingToRelocate`), aur **hard filter** option: "sirf meri cities + remote".

### 2.7 Missing signals (jo real me user ka decision decide karte hain)
- Salary / CTC / stipend (columns hain: `salaryMin/Max` – use nahi ho rahe)
- Company type preference (MNC / startup / product / service)
- Job **freshness** (posted_at) – 45 din purani job ko upar nahi dikhana
- Already applied / dismissed jobs ko recommendations se hatana
- Duplicate jobs (same role multiple sources) – `canonicalKey` hai, ranking me use karo
- Competition signal (kitne log apply kar chuke)

### 2.8 Koi dealbreaker control nahi
User bole "service company nahi", "night shift nahi", "bond nahi", "unpaid intern nahi" – system me iska koi hard-exclude nahi.

### 2.9 Feedback se seekhna zero
User ne job save ki, skip ki, apply ki, reject hua, interview mila – yeh sab signal hai, par weights fixed hain (`MATCH_WEIGHTS` constant).

---

## 3. Matching ko better karne ka plan (priority order)

### P0 – 1 hafte (sabse zyada impact, kam risk)
1. **Candidate pool badhao** (30 -> 300 SQL se, score karke top 50).
2. **LLM hatao scoring path se**; explanation lazy + cached.
3. **`minExperience / careerLevel / fresherFriendly` columns se experience score**.
4. **Must-have vs nice-to-have weighted skills** (`extractJdKeywords` use karo).
5. **Title/role match score** + alias map.
6. **Applied / dismissed / expired jobs exclude**, freshness boost.
7. Score ke saath **"Kyun match hui"** chips: `✔ React, Node  ✖ Missing: Docker  ✔ Fresher-friendly  ✔ Bangalore`.

Naya weight suggestion (tune baad me data se):

```
skills (must 70% / nice 30%)   35%
role/title match               20%
experience/level fit           15%
location + work mode           12%
freshness                       8%
salary/stipend fit              5%
company preference              5%
```

### P1 – 2-3 hafte
8. **Semantic matching (embeddings)**: resume + profile ka vector vs job ka vector (pgvector). Isse "ReactJS" vs "React.js", "ML engineer" vs "Data scientist" jaise cases solve hote hain. Keyword score + embedding score ka blend.
9. **Skills vocabulary badhao**: abhi tech-skill list limited hai. Non-tech roles (HR, Sales, Finance, Design, Customer support) ke liye category add karo, warna in users ko 0% skill-score milega.
10. **Dealbreakers + must-have preferences** profile page par.
11. **Feedback loop**: har job card par 👍 / 👎 / "Not relevant because..." -> user-specific weights adjust.
12. **Match score ke saath confidence**: JD chhota ya skills na mile to "Low confidence" dikhao, fake 80% nahi.

### P2 – 1-2 mahine
13. Learn-to-rank (applications + interview outcomes se).
14. Cross-user signals (jis type ke profile ko yeh job me interview mila).
15. Evaluation set: 50 real user profiles x 200 jobs ka "golden" ranking, har change par NDCG@10 measure (jaise `scripts/ai-eval.ts` writing ke liye hai).

---

## 4. AI writing (resume / cover letter / answers) – quality kaise aur better ho

Aapke paas `AI_QUALITY_PLAN.md` me achha base hai (fact bank, grounding, humanizer, judge). Ab yeh gaps bache hain:

1. **Grounding regex-based hai** – "led a team of 8" jaisi plain-word inventions pass ho sakti hain. Fix: LLM-judge ko default me on rakho high-stakes outputs (cover letter, "why us" answer) par, aur claim-by-claim check (har sentence ko fact id se map karo).
2. **Per-job tailoring depth**: JD ke top 5 requirements nikalo, har ek ke liye user ka sabse relevant fact dikhao, bullet usi ke around likho.
3. **Before / after diff**: user ko dikhao kya badla aur kyun (trust badhta hai).
4. **Voice learning**: user ki 2-3 purani writing samples se tone copy karo (`writingProfile.sampleWriting`).
5. **Answer bank reuse**: ek baar approved answer -> agle forms me auto-reuse (company-specific part regenerate).
6. **Regression tests**: har prompt change par `ai-eval` chale, score gir jaye to CI fail.
7. **Edit-distance telemetry**: user ne AI ka draft kitna badla? Jis feature me zyada edit, wahi weak hai.
8. **Hindi/Hinglish input support**: user Hinglish me likhe to bhi English professional output mile.

---

## 5. Naye features jo apply karna "bohot easy" bana denge

### Tier 1 – Must-have (sabse zyada user value)

| # | Feature | Kya karta hai | Kyun zaroori |
|---|---|---|---|
| 1 | **One-click Apply Pack** | Job par click -> tailored resume + cover letter + form answers ready, user sirf "Review & Submit" dabaye | Apply ka time 10 min -> 30 sec |
| 2 | **Daily Top-10 digest** (Email / WhatsApp / Push) | Subah user ko uske liye best 10 fresh jobs, direct apply link ke saath | User app khole bina jobs paye; retention |
| 3 | **Smart Job Alerts** | "Fresher + Bangalore + React" save karo, naya job aate hi alert | Early applicants ko 3x response |
| 4 | **Match explanation + "Resume gap" fix** | Job card par "Docker missing – resume me add karne ka suggestion" | Match score badhane ka rasta |
| 5 | **Apply status tracker (Kanban)** | Saved -> Applied -> OA -> Interview -> Offer, auto-update Gmail se | Sab ek jagah |
| 6 | **Profile completeness meter** | "Profile 70% – skills, projects, preferences bharo" | Matching quality direct profile par depend karti hai |
| 7 | **Ghost/expired job detection** | Link dead / "position filled" detect, board se hatao | User ka time bachta hai |
| 8 | **Duplicate-apply guard** | Same company ka same role dobara apply na ho | Spam flag se bachav |

### Tier 2 – India fresher/intern focus (aapka niche, yahin jeet hai)

| # | Feature | Detail |
|---|---|---|
| 9 | **Career-page watcher** | 860 MNC pages (aapka directory) ko daily check karke naye fresher/intern openings board par push karo (abhi sirf directory hai) |
| 10 | **Campus / off-campus drive calendar** | Batch year (2025/2026/2027) ke hisaab se hiring windows aur deadlines |
| 11 | **Eligibility checker** | CGPA cutoff, 10th/12th %, backlog, batch year, degree/branch vs job requirement -> "Eligible / Not eligible" pehle hi |
| 12 | **Stipend / CTC visibility + filter** | Min stipend, "paid internship only", LPA range |
| 13 | **Referral finder** | LinkedIn/alumni se company me kaun hai (aapka outreach module already base hai) |
| 14 | **Service vs Product vs Startup tag** | TCS/Infosys vs Google/Razorpay vs early-stage; filter + preference |
| 15 | **Skill-gap roadmap** | Target role ke liye top 5 missing skills + free resources + "ready ho jao to alert" |
| 16 | **Hinglish / regional UI** | Hindi toggle, tier-2/3 college users ke liye |

### Tier 3 – Automation depth

| # | Feature | Detail |
|---|---|---|
| 17 | **Auto-apply rules** | "Match >= 80%, fresher-friendly, meri city, stipend >= 15k -> auto queue karo" (review mode default, full-auto opt-in) |
| 18 | **Daily apply cap + human-like pacing** | Account ban / spam flag se bachne ke liye |
| 19 | **Application failure recovery** | Form fail ho to reason dikhao ("Resume upload field nahi mila") + 1-click retry / manual open |
| 20 | **Multi-resume routing** | Frontend job -> Frontend resume, Data job -> Data resume auto-select |
| 21 | **Mock interview / OA prep** | Applied job ke JD se likely questions + company-specific prep |
| 22 | **Follow-up reminders** | 7 din baad "Recruiter ko follow-up bhejein?" + draft ready |
| 23 | **Weekly insights** | "Is hafte 24 apply, 3 response; Python roles par response rate 2x" |
| 24 | **Browser extension "Apply here" overlay** | LinkedIn/Naukri/Indeed job page par hi match % + 1-click autofill |
| 25 | **Resume import (LinkedIn PDF / Naukri)** | Onboarding 2 min me complete |

---

## 6. Trust & safety (quality ka hissa)

- **Kabhi jhooth nahi**: fact bank me jo nahi hai wo resume/answer me nahi likhna (already principle hai, enforce karte raho).
- **Sensitive fields** (salary, DOB, ID) sirf tab bharo jab form explicitly maange.
- **Auto-submit se pehle preview** default; full-auto opt-in + daily cap.
- **Scam job filter**: "registration fee", "WhatsApp only", free-mail HR domain wali jobs flag karo – fresher users ke liye bahut important.
- **Data privacy**: resume/profile user ko delete/export karne ka option.

---

## 7. Measure kaise karein (bina measurement ke "better" ka matlab nahi)

| Metric | Target |
|---|---|
| Recommended -> Apply conversion | > 15% |
| Top-10 me "relevant" mark % (user 👍) | > 80% |
| Time to apply (job open -> submitted) | < 60 sec |
| Auto-fill accuracy (fields bina edit) | > 90% |
| AI draft edit distance | < 20% |
| Application -> Response rate | baseline + 30% |
| 7-day retention | > 40% |
| Match score vs actual outcome correlation | har mahine track |

Offline: golden dataset par **NDCG@10**, **Precision@10** har matching change par.

---

## 8. Suggested roadmap

**Sprint 1 (week 1-2)** – Matching fix: sections 3 P0 (pool 300, no-LLM scoring, level columns, must-have weights, title match, exclude applied, explanation chips) + profile completeness meter.

**Sprint 2 (week 3-4)** – Daily digest + smart alerts + eligibility checker + stipend filter + scam filter.

**Sprint 3 (week 5-6)** – One-click Apply Pack + Kanban tracker + career-page watcher (860 pages -> jobs).

**Sprint 4 (week 7-8)** – Embeddings (pgvector) + feedback 👍/👎 + auto-apply rules + multi-resume routing.

**Sprint 5+** – Learn-to-rank, referral finder, interview prep, regional language.

---

## 9. Sabse zyada ROI wali 5 cheezein (agar sirf 5 karni ho)

1. Matching pool 30 -> 300 + LLM-free scoring (speed + quality dono)
2. Role/title match + must-have weighting (galat jobs upar aana band)
3. Daily Top-10 digest (user wapas aata hai)
4. One-click Apply Pack with review (core promise)
5. Career-page watcher se fresh fresher/intern jobs (aapka unique data advantage)

---

*Is file ko implement karna ho to kisi bhi item ka number batao (e.g. "P0 matching fix shuru karo") – main code me kar dunga.*
