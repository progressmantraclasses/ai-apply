# ApplyPilot – AI Writing Quality Plan (target: 10/10 per feature)

Scope: resume writing and ATS score, resume context for form filling, outreach emails, cover letters, and question answers.
Goal: everything the product writes for the user reads like the user wrote it, is relevant to the job and company, and never states anything untrue.

Status of this document: plan only. Nothing below is implemented yet. All "today" statements come from a code audit of the repo.

---

## 1. Where we are today (audit summary)

| Area | Today | Score now (honest) |
|---|---|---|
| Resume tailoring | Rewords existing bullets and reorders skills. Grounding = digits + 35 tech words. Profile data unused. PDF is Latin-1 only. | 4/10 |
| ATS score | "Score" is a resume-hygiene checklist. Match score uses a 35-word skill list. No keyword coverage, no before/after. | 3/10 |
| Form-fill context | Full unslimmed profile (incl. salary, notice) sent every call. Job description ignored by `mapFullForm`. Resume blindly cut at 4500 chars. Gemini has no temperature or token limits. | 4/10 |
| Outreach email / DM | Best part. Good grounding rules, tone, length. But fixed few-shot examples, no humanizer, no user template, uses default (not tailored) resume, weak fallback template. | 6/10 |
| Cover letter | Does not exist. | 0/10 |
| Question answers | One prompt for "full name" and "Why this company?". No long-form guidance. Job-description fence broken by truncation. No answer bank. | 4/10 |
| Quality control | Regex checks only. No LLM judge, no eval set, no telemetry for tailoring/outreach. | 2/10 |

Key facts that shape the plan:
- Only 5 LLM text paths exist: tailor, suggestions, outreach, answers/form-fill, resume parse.
- Grounding is regex-based (numbers of 2+ digits and a 35-term tech vocabulary). Plain-word inventions ("led a team of 8") pass.
- No user template, tone/voice profile, signature, or answer bank exists.
- Providers: Gemini, Groq, NVIDIA, OpenAI-compatible with fallback to a mock template. Settings differ per call.

---

## 2. Principles (apply to every feature)

1. **Truth first.** Every claim must trace to a profile or resume fact. We would rather leave a field for the user than invent.
2. **Specific beats generic.** Each output must reference the job title, company and at least one real, relevant achievement of the user.
3. **Sound human.** Varied sentence length, concrete nouns, no cliché phrases, first person, user's own voice.
4. **User stays in control.** Show what changed and why, allow edit, never auto-send/auto-submit text the user has not been able to review (existing automation modes stay).
5. **Measurable.** Each feature has a rubric, an automated check, and an eval set. "10/10" means it passes the rubric on the eval set, not a feeling.

---

## 3. Shared foundation (build first, used by everything)

### 3.1 Writing Profile (new)
A small structured object per candidate profile, stored on `CandidateProfile` (new JSON column `writingProfile`) and editable in Profile page:
- `voice`: `professional | friendly | direct | warm-concise` (default from existing tone options)
- `headline` and `aboutMe` (2-3 sentences in the user's own words)
- `careerGoal` ("why I am looking") and `industriesOfInterest`
- `signature` (name, phone, links to include)
- `sampleWriting`: up to 3 short past messages/answers the user is proud of (used as style reference)
- `bannedPhrases` (user-specific)
- Structured screening answers: `workAuthorization`, `requiresSponsorship` (yes/no), `willingToRelocate`, `remotePreference`, `salaryCurrency + range`, `earliestStartDate`

Why: today the model has no voice, no goal, and sponsorship/authorization is free text, which causes wrong yes/no answers.

### 3.2 Fact Bank (new, `ai/fact-bank.ts`)
One function builds a clean list of atomic, citable facts from profile + parsed resume + tailored resume:
- Each fact: `{id, type: experience|project|achievement|skill|cert|education|metric, text, source, numbers[], skills[]}`.
- Prompts receive a ranked subset (top-N facts by relevance to the job) instead of a raw JSON dump or a blind `slice(0, N)`.
- Relevance = skill/keyword overlap + embedding or TF-IDF similarity with the job description, with recency boost.
- Sensitive fields (salary, notice, DOB, ids) are removed by default and added only for questions that explicitly need them.

Why: fixes blind truncation, token waste, and the leak of salary/notice into free-text answers.

### 3.3 Skill & keyword engine (replace the 35-word list)
- Large normalized taxonomy (tech, tools, soft/functional skills for non-tech roles) with aliases (`node` = `node.js`, `k8s` = `kubernetes`, `postgres` = `postgresql`).
- Extract JD keywords with the taxonomy first, then an LLM pass for unknown terms (cached per job).
- Used by: tailoring, ATS score, match score, grounding check, answers.

### 3.4 Grounding Checker v2 (replace regex-only check)
Layered, cheap first:
1. Numbers: exact token match against fact bank (not substring), including units and percentages.
2. Entities: any company, tool, title, degree, certificate mentioned must exist in the fact bank (alias aware).
3. Claim verbs: flag unsupported claims ("led", "managed team", "owned", "scaled to N users") unless a fact has the same verb class.
4. LLM verifier (optional, one cheap call): "List every claim in this text that is not supported by these facts." Output must be empty.
Result: pass / auto-repair (remove or soften the sentence) / regenerate once / fall back to user's original.

### 3.5 Humanizer pass (new, `ai/humanizer.ts`)
Deterministic + prompt based:
- Banned phrase and AI-tell list ("I hope this finds you well", "I am passionate", "leverage", "delve", "spearheaded", "in today's fast-paced world", em-dash overuse, triplet lists, "Furthermore/Moreover").
- Burstiness check: sentence length variance, no more than 2 consecutive sentences starting with "I".
- Repetition check against the user's last N generated messages (avoid the same opener every time).
- Prompt-level style: "write like a capable person typing this themselves", contractions allowed in friendly/direct voice, concrete detail over adjectives.
- Style anchoring from `sampleWriting` when the user provided it (few-shot from the user's own text, replacing fixed fictional examples).

### 3.6 Generate -> Check -> Repair loop (new, `ai/pipeline.ts`)
For each generation:
1. Draft (temp 0.4-0.7 for prose, 0-0.2 for extraction/mapping).
2. Run grounding v2 + humanizer checks + length/format checks.
3. If any hard check fails: one targeted repair call ("fix only these issues: ...").
4. Optional LLM judge scores the rubric (1-10 per criterion). If below threshold, regenerate once with the critique.
5. Fall back to the user's original/template (clearly flagged) if still failing.
Budgeted: max 3 LLM calls per output, with caching by (profile version, job id, task).

### 3.7 Provider layer consistency
- One config per task type: temperature, max tokens, timeout, JSON mode. Remove the "no temperature" Gemini calls.
- Use `systemInstruction` for Gemini everywhere.
- Structured output: Gemini `responseSchema`, OpenAI JSON schema where supported; keep tolerant JSON parsing (strip code fences) everywhere.
- Retry with backoff on 429/5xx before falling to the next provider. Log provider failures to the user in a non-scary way ("used backup model").
- Never silently fall to mock templates for prose: show "AI unavailable, here is a basic draft".
- Log every generation (tailor, outreach, cover letter, answers) to `AiGeneration`, plus user feedback signal: `accepted | edited | rejected`, edit distance. This gives real quality telemetry.

### 3.8 Eval harness (new, `apps/api/test/eval/`)
- 30-50 fixed cases: 10 candidate profiles (fresher, mid, senior, career switcher, non-tech) x 5 jobs.
- Automatic metrics: groundedness (0 unsupported claims), keyword coverage, length compliance, banned-phrase count, repetition, readability.
- Judge-model rubric scoring (run manually / in CI nightly, not on every PR).
- Golden outputs reviewed by a human; target: every feature >= 9/10 average, 0 groundedness failures.

---

## 4. Feature plans

### 4.1 Resume writing + ATS score

**Goal:** a resume that is truthful, tailored to each job, and scores high on real ATS criteria.

**What changes**
1. **Richer parsed structure.** Extend `ParsedResumeData` with `certifications`, `achievements`, `languages`, per-experience `location`, and structured `bullets[]` (instead of one text blob). Parser extracts them; old resumes migrate lazily.
2. **Tailoring v2** (`resume-tailor.ts`):
   - Inputs: fact bank (resume + profile achievements/projects/certs), JD keywords from the new engine, target title, seniority.
   - Output sections: summary (2-3 lines, role-specific), skills (grouped, JD-relevant first, aliases normalized to the JD's wording only if the user truly has the skill), experience bullets, projects, certifications.
   - Bullet rules: action verb + what + how/tool + measurable result when a metric exists (no invented numbers), 1-2 lines, 3-5 bullets per recent role, fewer for old roles. Use the JD's exact keyword where truthful.
   - Can *select* which projects/achievements from the profile to include (not just reword), within a page budget.
   - Never invents; uses grounding v2; rejected rewrite triggers one repair, not silent fallback.
   - Fix the 9000-char JSON cut: send structured facts ranked by relevance instead.
3. **ATS score v2** (replaces checklist-only score; keep checklist as "resume quality"):
   - Keyword coverage: % of JD must-have and nice-to-have keywords present (with aliases), weighted by frequency/position in JD.
   - Title alignment: target title vs. most recent title.
   - Section completeness: standard headings (Summary, Experience, Education, Skills, Projects), parseable dates, contact info.
   - Format safety: single column, no tables/images in text layer, standard fonts, selectable text, 1-2 pages.
   - Content strength: bullets with action verbs, metric density, no buzzword stuffing, no keyword stuffing penalty.
   - Output: score 0-100 with a breakdown, "missing keywords you may truly have" (user confirms), and **before vs after** score for each tailored resume.
4. **Rendering.**
   - Unicode-safe fonts (embed a TTF so names with accents and non-Latin text do not become `?`).
   - 2-3 ATS-safe templates (classic, compact, modern single-column) + DOCX export (docx library) in addition to PDF.
   - Page fit control: auto-trim lowest-relevance bullets to hit 1 page (junior) or 2 pages (senior).
   - Embedded PDF text order verified (extract text back and assert reading order).
5. **UI:** side-by-side original vs tailored, per-bullet "why this change" and accept/reject, keyword gap panel, ATS score gauge with before/after.

**10/10 rubric**
- Zero unsupported claims (grounding v2 on eval set).
- JD must-have keyword coverage >= 85% where the user truly has the skill.
- ATS score after tailoring >= 85 on eval set, and always >= original score.
- Bullets: >= 90% start with an action verb, <= 2 lines, metrics preserved.
- PDF text-extract round-trip matches expected order; non-ASCII names render correctly.
- Human review: reads as written by the candidate, not generic.

**Tests:** extend `resume-tailor.spec.ts` (end to end with fake provider, alias matching, grounded repair), new `ats-score.spec.ts`, render round-trip tests, eval cases.

---

### 4.2 Resume context for form filling (LLM)

**Goal:** the LLM sees the *right* facts, in a compact, structured way, so answers are accurate and tailored, without leaking sensitive data.

**What changes**
1. Build a **Form Context Pack** per call from the Fact Bank:
   - `identity` (name, links, location), `roleSummary`, ranked experiences/projects/skills/certs/education, derived metrics (total years, internship count).
   - Job context: title, company, JD key requirements (compact summary, not 8000 raw chars), company blurb when available.
   - Sensitive items (expected salary, notice period, work authorization, sponsorship, relocation, EEO) are included **only** for fields classified as needing them, using the structured profile fields.
2. **Field classifier** before the LLM: rule-based type per field (`identity | contact | numeric | yes_no | dropdown | short_text | long_text | file | eeo`). Each class gets its own instruction and length cap:
   - yes/no and dropdown: must return one of the options verbatim; validate against `options` and re-ask or leave empty if not valid.
   - numeric (years, salary): number only, from derived metrics or the profile.
   - short_text: <= 1 sentence / 200 chars.
   - long_text: delegated to the Answer Engine (section 4.5) with JD + company context.
3. **Add missing semantic keys** in `packages/ats-adapters`: work authorization, sponsorship, relocation, remote preference, start date, referral source, gender/veteran/disability (answer "decline" by default unless the user sets it).
4. **Per-field output validation:** options membership, numeric range, max length, grounding. Failures are reported as `missingFields` instead of guessed.
5. **Provider settings:** temperature 0-0.1, JSON schema output, token caps, split large forms into batches of ~25 fields to improve accuracy.
6. Pass `jobDescription` (compact) to `mapFullForm` (today it is ignored).
7. Prefer **tailored resume text** for that job when it exists.

**10/10 rubric**
- 0 hallucinated values on eval forms; unknown data goes to `missingFields`.
- >= 98% of dropdown/yes-no answers are valid options.
- Sponsorship/authorization/relocation answered correctly from structured fields.
- No salary/notice leakage into free text unless the question asks.
- Token usage per form down >= 40% vs today.

**Tests:** `fill-form.spec.ts` (context pack content, classifier, option validation, truncation), extend `ats-adapters.spec.ts` for new keys.

---

### 4.3 Email generation (humanized, personalized, template-aware)

**Goal:** a recruiter email that sounds like the candidate, references the specific role/company and the single most relevant achievement, and respects the user's own template when given.

**What changes**
1. **Context upgrade:** use the *tailored* resume for the target job when available, plus fact bank top facts, recruiter name/role, company info from the JD/post, and the Writing Profile (voice, signature, sample writing).
2. **Variants and intents:** cold outreach, referral request, follow-up (3-5 days), thank-you after interview, reply to recruiter message. Each has its own structure and length.
3. **Subject line engine:** 3 candidates (role + concrete strength, referral hook, short question), user picks; best one is default.
4. **User template mode (new):**
   - User saves one or more templates (subject + body with optional variables like `{{recruiter_first_name}}`, `{{company}}`, `{{role}}`).
   - Two modes: **Use as-is** (only fill variables) and **Improve** (default): the model keeps the user's structure, voice and signature phrases, and improves clarity, specificity and tightness.
   - Improve rules: keep the user's greeting/closing style, keep facts the user wrote, add at most 1-2 grounded specifics (role/company/one achievement), shorten filler, fix grammar, never change meaning, show a **diff** (what changed and why) so the user can accept per change.
   - If the user's template contains claims not in the profile, keep them (the user wrote them) but flag them.
5. **Humanizer** (3.5) on every draft; **repetition guard** so two emails sent in a week do not share the same opener.
6. **Replace fixed fictional few-shot** with: user's sample writing if provided, else 3 rotating neutral examples randomly selected.
7. **Length discipline:** email 90-150 words (enforce the same range in prompt and validation; today prompt says 90-170 but validation allows 45-260).
8. **Fallback quality:** if AI fails, use a better rewritten template (fewer boilerplate lines) and a clear banner, not a silent downgrade.
9. **Store results:** keep generated + user-edited final text to learn voice over time (feeds `sampleWriting` suggestions).

**10/10 rubric**
- Mentions role + company + one verifiable relevant achievement; 0 unsupported claims.
- 0 banned phrases; opener differs from the user's last 5 emails.
- 90-150 words, clear single ask, correct signature.
- In Improve mode: user's structure preserved >= 90% (similarity check), and every change explained.
- Human blind test: >= 8/10 reviewers rate it "sounds like a real person".

**Tests:** extend `outreach.spec.ts` with template variables, improve-mode diff, repetition guard, LLM retry through `FallbackAIProvider`, `OutreachService.generate` end to end.

---

### 4.4 Cover letter (new)

**Goal:** a letter a hiring manager would believe a thoughtful human wrote for *this* job at *this* company.

**What changes**
1. **New module** `cover-letters`: endpoint `POST /cover-letters/generate`, Prisma model `CoverLetter` (userId, profileId, jobId, resumeId, text, tone, version, edited flag), list/get/update.
2. **Inputs:** job title, company, JD key requirements, company context (from JD/company page text the extension already captures), tailored resume facts, Writing Profile, optional user note ("mention my move from X to Y"), optional user template.
3. **Structure (3-4 short paragraphs, 220-330 words):**
   - Hook: why this role/company specifically (one concrete reason from JD/company context, not flattery).
   - Proof: the 1-2 most relevant achievements, mapped to the JD's top requirements.
   - Fit / growth: how the candidate adds value in the first 90 days (grounded, not promises of results).
   - Close: simple, confident ask, no clichés.
4. **Tone control:** voice from the Writing Profile; career-switcher, fresher and senior variants (freshers lean on projects/education; seniors on scope and outcomes).
5. **Pipeline:** draft -> grounding v2 -> humanizer -> judge (relevance, specificity, voice, no clichés) -> one repair.
6. **Outputs:** editable text, PDF/DOCX export matching the resume template, and auto-fill into cover-letter text areas in forms. File upload fields get the generated PDF (today they are left manual).
7. **Short version** (80-120 words) for "cover note" text boxes and LinkedIn Easy Apply.
8. **UI:** generate from a job card or the apply queue, regenerate with a different angle, edit inline, version history.

**10/10 rubric**
- Names the company and role, includes >= 2 JD-linked requirements answered with real facts.
- 0 unsupported claims; 0 banned phrases; no letter is a reusable generic template (similarity check against letters for other jobs < threshold).
- 220-330 words, readable, no repeated sentence openers.
- Judge score >= 9 on all rubric criteria across the eval set.

**Tests:** new `cover-letter.spec.ts`, eval cases for fresher/senior/switcher.

---

### 4.5 Question and answer generation (Answer Engine)

**Goal:** every application question gets an answer of the right type, length and quality, grounded in the user's real data.

**What changes**
1. **Question classifier:** `identity | screening_yes_no | numeric | logistics (salary/notice/start date) | motivation (why us/role) | behavioral (STAR) | technical_experience | strengths/weaknesses | open_ended | eeo`.
2. **Per-type prompts and length rules:**
   - Screening yes/no: return exactly Yes/No (or option) from structured profile fields; never free text.
   - Logistics: salary as a range/number with currency from profile; notice period/start date from profile; if missing -> `requiresUserInput`.
   - Motivation ("Why this company?"): uses company context + JD + the user's career goal; 80-150 words; one specific reason + one matching achievement.
   - Behavioral: STAR in 120-200 words using a real project/experience chosen by relevance; no invented outcomes.
   - Technical experience: lists real skills with years/projects, no inflation.
   - Weakness/strength: honest, grounded, with an improvement angle.
   - Respect site limits (maxlength / "in 500 characters") and truncate at sentence boundaries.
3. **Answer Bank (new):** user-level store of approved answers (`question`, normalized embedding/keywords, `answer`, `questionType`, `approved`, `lastUsed`). New questions first look for a close match; the model *adapts* a past approved answer to the new company rather than writing from scratch. User edits and approvals feed the bank.
4. **Fix the JD fence bug:** pass the raw JD to the prompt builder and wrap it once, after truncation, with a summarized JD (key requirements + company description) instead of a 1500-char head cut.
5. **Verify instead of trust:** `confidence` and `groundedFacts` are recomputed by our grounding checker, not self-reported.
6. **Smarter fallback:** the mock template is only used for identity-type fields; essay questions return "needs your input" with a suggested outline rather than a generic blurb.
7. **UI:** show answer, source facts used, confidence, and "save to answer bank"; quick regenerate (shorter / more formal / more specific).

**10/10 rubric**
- Correct type detection >= 95% on eval questions.
- Yes/no and numeric answers are always valid and from structured data.
- Long-form answers within the requested length +-10%, with a specific company/role hook and real evidence.
- 0 unsupported claims; judge score >= 9; zero salary/notice leakage.
- >= 30% of repeat questions answered from the bank with user-approved wording.

**Tests:** new `answer-engine.spec.ts` (classifier, per-type validation, bank matching, JD fence), extend `security.spec.ts` for the corrected wrapper.

---

## 5. One-by-one quality review process ("make every item 10/10")

For each feature in order (Foundation -> Resume/ATS -> Form context -> Answers -> Email -> Cover letter), run this loop until the rubric passes:

1. **Baseline:** run the eval set on current behavior, record score per rubric criterion.
2. **Implement** the planned change behind a feature flag (`AI_QUALITY_V2_<FEATURE>`).
3. **Automated checks:** unit tests + eval metrics (groundedness, keywords, length, banned phrases, repetition).
4. **Judge review:** judge-model rubric score per sample; list the lowest-scoring 10% and read them manually.
5. **Human review:** the product owner reviews 10 real outputs per feature (using real resumes), marks anything that feels generic, wrong or unnatural.
6. **Fix and re-run** until: average >= 9/10, no sample < 8/10, 0 groundedness failures.
7. **Ship** behind the flag to the owner's account, then everyone; watch telemetry (accept / edit / reject rates, edit distance).
8. **Lock in:** add the failing real examples to the eval set as regression cases.

Checklist table to maintain during the work:

| Feature | Baseline | After v2 | Rubric passed | Human reviewed | Shipped |
|---|---|---|---|---|---|
| Foundation (3.1-3.8) | - | | | | |
| Resume + ATS | | | | | |
| Form-fill context | | | | | |
| Answer engine | | | | | |
| Email | | | | | |
| Cover letter | | | | | |

---

## 6. Phased delivery

| Phase | Work | Why this order |
|---|---|---|
| 0 | Eval harness + baseline numbers, provider settings fix, structured output, logging to `AiGeneration` | Cannot improve what we cannot measure; cheap wins |
| 1 | Writing Profile, Fact Bank, skill taxonomy, grounding v2, humanizer, pipeline | Everything else depends on these |
| 2 | Form-fill context pack, field classifier, new semantic keys, sensitive-field handling | Highest daily impact for auto-apply |
| 3 | Answer Engine + Answer Bank, JD fence fix | Builds on 1 and 2 |
| 4 | Resume tailoring v2, ATS score v2, Unicode PDF, DOCX, templates | Largest piece of work |
| 5 | Email v2 with user-template Improve mode, variants, subject lines | Builds on humanizer and fact bank |
| 6 | Cover letter module + UI + form integration | Reuses everything above |
| 7 | Telemetry-driven tuning, A/B on prompts, regression eval in CI | Continuous |

---

## 7. Risks and decisions needed

- **Cost and latency:** repair/judge calls add LLM usage. Mitigation: cheap judge model, cache by job, cap 3 calls per output, run judge only on prose features.
- **Provider variance:** quality differs between Gemini/Groq/NVIDIA/OpenAI. Mitigation: per-task config, eval per provider, minimum-model warning for prose tasks.
- **Over-claiming vs. under-selling:** strict grounding can make text bland. Mitigation: fact bank richness (profile achievements, structured bullets) and the "ask the user to confirm a possible skill" flow.
- **ATS reality:** no one knows each ATS's exact scoring. Our score is a transparent proxy (keywords, structure, format). We must label it as an estimate.
- **Privacy:** sample writing and answer bank are user data. Keep per-user, deletable, never sent to providers unless used in that generation; keep slimming sensitive fields.
- **Scraping/ToS and user-visible AI disclosure:** unchanged from existing product policy.

Decisions to confirm before Phase 1:
1. Embeddings for relevance (Gemini/OpenAI embedding API) vs. TF-IDF only to start.
2. Use a separate cheaper model as judge, or the same provider as the user.
3. DOCX in scope for phase 4 or later.
4. Where the Writing Profile is edited (Profile page vs. onboarding wizard step).
5. Answer Bank scope: per-user only (recommended) vs. sharing anonymized common answers.

---

## 8. Definition of done ("10/10")

For every feature:
- Rubric thresholds in its section pass on the eval set.
- 0 unsupported claims across the eval set and a manual review of real outputs.
- Sounds human: 0 banned phrases, no repeated openers, passes the blind read test.
- Relevant: names the job/company and uses the best-matching real evidence.
- Telemetry live (accept/edit/reject), regression cases added, docs updated.

---

## 9. Implementation status (updated 2026-12-16)

Decisions taken (recommended defaults): TF-IDF relevance (no embeddings), judge uses the user's own provider, DOCX included, Writing Profile on the Profile page, Answer Bank per user.

| Phase | Status | Where |
|---|---|---|
| 0 Provider settings, tolerant JSON, eval harness | Done | `ai-provider.ts` (Gemini temperature/token caps), `quality/pipeline.ts` (`TASK_CONFIG`, `parseJsonLoose`), `scripts/ai-eval.ts` (`npm run eval:ai`) |
| 1 Foundation | Done | `ai/quality/`: `skills.ts` (alias taxonomy), `fact-bank.ts`, `grounding.ts` (v2), `humanizer.ts`, `pipeline.ts` (generate-check-repair), `judge.ts`; Writing Profile + screening answers in `preferences` JSON, editor on Profile page |
| 2 Form-fill context | Done | `quality/form-fill.ts`, `AIService.fillForm`; salary/notice no longer sent unless asked; options validated |
| 3 Answer engine + bank | Done | `quality/answer-engine.ts`, `answer-bank.ts`; `/ai/answer-bank`, `/ai/feedback`; migration `0016_writing_quality` |
| 4 Resume + ATS | Done | `resumes/resume-tailor.ts` (v2), `ats-score.ts`, `resume-render.ts` (accents, 3 templates, page-fit, DOCX); `/resumes/:id/ats`, `/resumes/:id/export` |
| 5 Email | Done | `quality/email-engine.ts` (intents, subject options, template as-is / improve with diff); `/outreach/templates` |
| 6 Cover letter | Done | `quality/cover-letter-engine.ts`, `cover-letters/` module + page; cover-letter text fields in forms use it |

Not done / known limits:
- Cover-letter FILE upload fields are still left for manual attachment (the PDF export exists; wiring it into the extension upload is not built).
- PDF output supports Latin scripts only; use DOCX for non-Latin names.
- Real-model eval must be run by the owner with a working key (`npm run eval:ai`); it exits non-zero when any case produces no output.
- Telemetry: answers/forms/cover letters log to `AiGeneration`; accept/edit/reject via `/ai/feedback` (cover letter edits record it automatically). Outreach feedback is not wired in the UI yet.
