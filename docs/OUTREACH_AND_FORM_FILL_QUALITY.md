# Cold Email, LinkedIn Messages and Form Answers: Analysis and Improvement Plan

> Kya dekha gaya: `ai/quality/email-engine.ts`, `answer-engine.ts`, `form-fill.ts`, `humanizer.ts`, `grounding.ts`, `judge.ts`, `pipeline.ts`, `ai-provider.ts` (fallback template), aur outreach ka database model.
> Kya **nahi** dekha: live AI model ke real outputs. Is machine par AI key nahi chali, isliye "AI jo likhta hai" ka analysis prompts, rules aur checks par based hai. Jahan real output dikha sakta tha (bina AI key wala fallback template), wahan maine code chalake asli output liya hai.

---

## 1. Cold email aur LinkedIn message: kaise likhta hai

### 1.1 Pipeline (kaam ka order)

```
Recruiter/JD/post ka text  ->  facts chuno (profile + resume se)  ->  prompt banao  ->  AI se JSON lo
        ->  check karo (length, placeholder, jhooth, style)  ->  fail ho to critique ke saath dobara (max 3 baar)
        ->  signature jodo  ->  user ko 3 subject options ke saath do
```

- **Intent 5 tarah ke**: `COLD`, `REFERRAL`, `FOLLOW_UP`, `THANK_YOU`, `REPLY`. Har intent ka apna guide hai (jaise COLD: "ek real experience + ek real project + resume attached + ek halka ask").
- **Facts**: sirf profile/resume ke facts. Top 6 facts chune jate hain (experience 3, project 2, achievement 1, certification 1), job title + company + JD ke hisaab se rank hokar.
- **Voice**: user ka `voice` (professional / friendly / direct / warm-concise), banned phrases, aur 3 tak sample writing se style copy.
- **Template mode**: user apna template de sakta hai. `asis` = sirf `{{company}}`, `{{role}}` bharo (AI nahi chalta). `improve` = AI sirf saaf karta hai, structure same rakhta hai, lambai sirf ~25-40% tak badal sakti hai, aur sirf *naye jode gaye* sentences ka fact-check hota hai.
- **Judge (optional)**: ek alag AI call jo 0-10 score deta hai (specific, human, clear ask, concise). 7 se kam ho to dobara try.

### 1.2 Format jo abhi enforce hota hai

| Cheez | Rule (code me) |
|---|---|
| Email length | COLD 85-160 words, REFERRAL 75-150, FOLLOW_UP 40-100, THANK_YOU 45-110, REPLY 30-130 |
| Subject | Specific, 90 characters se chhota, 3 options milte hain |
| Greeting | "Hi {pehla naam}," (naam na ho to "Hi,") |
| Resume | COLD/REFERRAL email me "resume attached" likhna zaroori |
| LinkedIn note | Chhota connection note (limit tak, bina subject), ant me user ka pehla naam |
| LinkedIn DM | 3-4 chhote paragraphs, lagbhag 450-800 characters, bina subject |
| Sign-off | Email me signature ya "Best regards, Naam + phone | LinkedIn" |
| Placeholders | `[Name]`, `{{x}}` bache hon to draft reject |
| Style | 40 se zyada clichés banned ("I hope this finds you well", "passionate", "leverage", "furthermore"...), 3 sentence lagatar "I" se shuru nahi, em dash aur "teen adjectives ki list" se bachna |
| Repeat opener | Pichhle messages jaisi shuruaat reject |

### 1.3 Quality: kya achha hai

1. **Jhooth pakadne ke 4 layers** (`grounding.ts`): numbers, skills (alias ke saath: Postgres = PostgreSQL), claims ("led a team" ke liye support chahiye), aur company/college ke naam. Fresher ke liye ye sabse zaroori safety hai.
2. **Draft dobara likhwata hai** critique ke saath, sirf ek baar likhke chhod nahi deta.
3. **User ke template ka respect**: "improve" mode user ki awaaz nahi badalta.
4. **Prompt injection se bachav**: JD/post ka text `wrapUntrusted` me jata hai.
5. **Sab kuch user review ke baad hi bheja jata hai**; test-send aur history maujood hai.

### 1.4 Quality: kya kamzor hai (evidence ke saath)

**A. Bina AI key wala fallback template** (jab key nahi ya AI fail ho). Maine ek sample profile (Riya, Software Engineering Intern at Acme) par asli output nikala:

```
EMAIL
Subject: Application for SDE Intern at Razorpay - Riya Sharma
Hi Priya,

I am writing to express my interest in the SDE Intern role at Razorpay. I'm Software Engineering Intern.
Most recently I worked as Software Engineering Intern at Acme. My core strengths: React, Node.js, PostgreSQL, TypeScript. A project I'm proud of: Chat app (Node.js, React): Realtime chat with websockets.

I have attached my resume for your review and would welcome a chance to discuss how I can contribute.

Thank you for your time.
...
LINKEDIN NOTE (203 chars)
Hi Priya, I would love to be considered for the SDE Intern role at Razorpay. I'm Software Engineering Intern. My core strengths: React, Node.js, PostgreSQL, TypeScript. Happy to share my resume - thanks!
```

Problems:
- "I am writing to express my interest" aur "would welcome a chance" wahi clichés hain jo AI path me **banned** hain. Fallback apne hi rules todta hai.
- "I'm Software Engineering Intern." me article nahi ("an"/"a"). Grammar galat.
- Sabse achhi baat (**"built a React dashboard used by 40 support agents, 2 hours se 10 minutes"**) email me aayi hi nahi. Email me sirf designation + company aaya. LinkedIn DM me wo line aati hai, email me nahi. Matlab email fallback LinkedIn DM se kamzor hai.
- "Skills ki list" jaisa lagta hai ("My core strengths: ..."), proof nahi.
- LinkedIn note ka ask ("Happy to share my resume") ant me hai. Limit se lamba hone par `slice(...)+'…'` **vahi ask kaat deta hai** aur sentence beech me tut jata hai.

**B. AI path ke structural gaps (prompt/rules padhkar)**
1. **Recruiter ke baare me kuch nahi pata.** Sirf naam/company/role aur JD ya post. Isliye "kyu aapko likh raha hoon" ka hook weak rehta hai jab post na ho.
2. **Ek hi facts-selection logic** sab ke liye. Fresher ke liye project/hackathon/college facts ka weight kam hai (`education: 0` limit) jabki unke paas wahi sabse zyada hota hai.
3. **Outcome track nahi hota.** `OutreachMessage` me sirf `DRAFT / SENT / FAILED / COPIED / TEST_SENT` hai. Reply aaya ya nahi, interview mila ya nahi, ye kahin save nahi hota. Isliye pata hi nahi chalta kaun sa subject/format kaam karta hai.
4. **Follow-up automatic nahi.** `FOLLOW_UP` intent bana hai par 3-5 din baad yaad dilane wala cadence nahi hai.
5. **Ek hi tone/ask** har baar: "low-pressure ask". Kabhi kabhi "15 min call" ya "referral" zyada kaam karta hai, par ask type choose nahi hota.
6. **LinkedIn limit**: connection note ki limit plan par depend karti hai (free accounts par choti hoti hai). Code ek limit maan ke chalta hai. Safe default 200 characters rakhna chahiye, aur bada version DM me.
7. **Judge optional hai**, isliye default me "AI jaisa lagta hai" ka sirf regex check chalta hai.
8. **Subject options sirf style badalte hain**, alag *angles* nahi (proof-led, question-led, referral-led).
9. **Hinglish/Indian context**: "Hi Priya," theek hai, par kai Indian recruiters "Hello Ma'am/Sir" ya "Dear" pasand karte hain; tone choose karne ka option nahi.

---

## 2. Form me input likhna: kaise karta hai

### 2.1 Pipeline (`form-fill.ts` + `answer-engine.ts`)

```
Har field -> classifyQuestion()  ->  structured jawab (profile se, bina AI)  ->  chhote fields: ek compact AI call (batch 25)
          ->  lambe fields (why us, STAR, strengths): Answer Engine (lambe, grounded, 2 attempts)
          ->  har value validate: options me se hi, numbers/skills facts me hon
```

- **Structured (bina AI, HIGH confidence)**: sponsorship, work authorisation, relocate, remote/onsite, notice period, start date, salary range, years of experience. Sirf wahi jo user ne bhara hai. Nahi bhara to `missing` (kabhi guess nahi).
- **EEO/demographic**: hamesha "Prefer not to say / decline" chunta hai. Kabhi infer nahi karta.
- **Dropdown/radio**: jawab options me se hi hona chahiye (`validateOption`), warna reject.
- **Chhote text fields**: ek line, max 500 characters, aur facts se check.
- **Lambe jawab**, type ke hisaab se length:

| Question type | Length | Style |
|---|---|---|
| motivation ("Why us?") | 70-150 words | ek specific reason (JD se) + ek real achievement |
| behavioral ("Tell me about a time") | 110-210 words | STAR, ek real experience |
| strengths/weakness | 45-120 words | ek real example; weakness honest |
| technical | 45-140 words | real tools + kahan use kiye |
| open ended | 50-160 words | pehle seedha jawab, phir ek detail |
| cover letter field | full ya short letter engine se | |

- Pehle approved jawab (Answer Bank) similar sawalon ke liye adapt hote hain, copy nahi.
- Jab facts se jawab nahi ban sakta, AI `null` deta hai aur user ko **outline** (3 facts) milta hai likhne ke liye.

### 2.2 Quality: kya achha hai
- **Truth first**: "nahi pata" bolna "kuch bhi likh dena" se behtar manaya gaya hai. Ye dhoka-dhadi wale auto-apply tools se bada fark hai.
- Yes/No aur logistics sawal AI se nahi, user ke data se bharte hain, isliye galat "Yes" nahi jata.
- Lambe jawab me length, placeholder, jhooth, style, repeat opener sab check hote hain, aur `needsReview` me MEDIUM/LOW confidence wale jate hain.

### 2.3 Quality: kya kamzor hai
1. **India ke forms ke common sawal cover nahi.** `classifyQuestion` me ye explicit nahi hain: *current CTC vs expected CTC (LPA)*, *10th / 12th / graduation %*, *CGPA*, *backlogs*, *graduation year / batch*, *college name*, *degree/branch*, *DOB*, *gender*, *"How did you hear about us"*, *"Are you currently studying / employed"*, *"Willing to work in shifts / night shift"*, *"Notice period: immediate / 15 / 30 / 60 / 90 days"*. Ye ya to `identity` ban ke AI ko chale jate hain ya `missing` ho jate hain.
2. **Mere naye `academics` (CGPA, batch, backlogs, 10th/12th) form-fill se jude nahi hain.** Profile me ye ab save hote hain aur eligibility checker me use hote hain, par `resolveStructured()` unhe nahi padhta. Isliye form me "CGPA" pe user se dobara input maanga ja sakta hai. **Sabse aasaan, sabse bada fayda.**
3. **Max 6 lambe sawal per page.** 7vein se aage required hon to seedha "missing" me jate hain.
4. **Chhote text fields par AI ko sirf ek line ki ijazat** aur 500 char par kaat (`slice(0, 500)`). Lambe textarea jisme `maxLength` nahi bataya, wo `open_ended` ban jate hain, par chhote text field wale lambe sawal ("Describe your project", maxLength 250) kabhi kabhi galat type pakadte hain.
5. **Numeric jawab**: "years of experience" fresher ke liye `0` hota hai, par kai forms "0-1 years" jaise range options dete hain. Option-matching sirf exact/case-insensitive hai, "0-1" vs "Less than 1 year" jaise equivalents nahi pakadta.
6. **Salary format**: user ne "6 LPA" likha ho aur form "annual CTC in INR" maange to unit conversion nahi hota.
7. **Date format**: start date ko form ke format (DD/MM/YYYY vs "Immediately") me convert karna nahi dikhta.
8. **Ek hi tone har company ke liye.** Startup form aur bank form ko alag tone chahiye.
9. **Quality metric nahi.** Kitne fields bina edit gaye, kitne user ne badle, ye track nahi hota (AiFeedback hai, par form-fill ke liye field-level nahi).

---

## 3. Behtar format: kaisa hona chahiye

### 3.1 Cold email (target format, fresher/intern)

Rule: **60-110 words, 1 proof, 1 ask, subject me proof.** Wahi sample candidate, bina jhooth ke:

```
Subject: React dashboard (40 agents) | SDE Intern at Razorpay

Hi Priya,

I'm applying for the SDE Intern role at Razorpay. At Acme I built a React
dashboard used by 40 support agents; it cut report time from 2 hours to
10 minutes. I also built a realtime chat app with Node.js and websockets.

Resume attached. Could you point me to the right person if you're not
the one hiring for this?

Thanks,
Riya Sharma | linkedin.com/in/riya
```

Kyun behtar: pehla sentence "kyu likh raha hoon", dusra "proof with number", teesra "doosra relevant proof", phir ek chhota ask. Koi cliché nahi, koi skills ki list nahi.

### 3.2 LinkedIn connection note (200 characters ke andar)

```
Hi Priya, I'm applying for the SDE Intern role at Razorpay. I built a React
dashboard used by 40 agents at Acme. Would love to connect.
```

Rule: ask pehle, proof ek, kabhi truncate nahi (limit se pehle hi chhota likho; `…` se kaatna band).

### 3.3 LinkedIn DM (connect hone ke baad, 350-550 chars)

```
Hi Priya, thanks for connecting. I'm applying for the SDE Intern role at
Razorpay. At Acme I built a React dashboard used by 40 support agents (report
time 2 hours -> 10 minutes), and I've built a realtime chat app in Node.js.

If you're open to it, could I send my resume or get a pointer to the right
person?

Riya
```

### 3.4 Follow-up (3-5 din baad, 30-60 words)

```
Hi Priya, following up on my note about the SDE Intern role. I recently added a
[real new thing: shipped feature / project / certificate] if useful. Happy to
share my resume again. Thanks, Riya
```
(Ye sirf tab jab sach me koi naya fact ho; warna sirf "ek line ka reminder" bhejo.)

### 3.5 Form ke jawab: format

| Sawal | Jawab ka format |
|---|---|
| Why us? (100-120 words) | 1 sentence: company/role me kya specific (JD se). 1-2 sentences: aapka matching real project/experience. 1 sentence: kya contribute karoge. |
| Tell me about a time... (150-180 words) | Situation (1 line), aapne kya kiya (2-3 lines), result (1-2 lines, number sirf jab sach me ho). |
| Strengths | 1 strength + 1 chhota real example. |
| Weakness | 1 real, chhoti kamzori + aap kya kar rahe ho. |
| Project describe | Kya banaya -> kaunsi tech -> aapka hissa -> result/link. |
| Short text (<=200 char) | 1 seedhi line, no filler. |

---

## 4. Improvement plan (priority order)

### P0 (1 hafte, zyada asar, kam risk)
1. **Fallback template theek karo** (`buildTemplateOutreach`): clichés hatao, grammar theek karo ("I'm a/an ..."), email me bhi sabse achhi achievement line daalo, aur skills-list ki jagah ek proof. Note ka ask kabhi truncate na ho (pehle chhota karo, phir `…` ke bina sentence boundary par kaato).
2. **Academics ko form-fill se jodo** (`resolveStructured`): CGPA, batch/graduation year, 10th/12th %, backlogs, degree, branch, college. Ye data ab profile me hai.
3. **India-specific question types add karo** `classifyQuestion` me: current CTC / expected CTC (LPA), notice period options, DOB, gender (decline default), "how did you hear about us" (default "Job portal / Company website" ya user ka choice), shift preference, "currently studying".
4. **Option matching smart karo**: "0-1 years" = "Less than 1 year" = "Fresher"; "Immediate" = "0 days" = "Immediately available"; LPA/rupee units normalize.
5. **LinkedIn note safe limit 200 chars** (aur bada version DM me).

### P1 (2-3 hafte)
6. **Outreach outcomes track karo**: `OutreachMessage` me `repliedAt`, `outcome` (NO_REPLY / REPLIED / REFERRED / INTERVIEW), `variant` (subject/angle). "Replied" ek click se mark ho; Gmail connected ho to auto-detect.
7. **Follow-up cadence**: bheje hue COLD email par 4 din baad in-app reminder + FOLLOW_UP draft ready (jaise `follow-ups` endpoint application ke liye hai, waise outreach ke liye).
8. **Alag-alag angles ke subjects**: (a) proof-led, (b) role+company-led, (c) question-led. Reply-rate se seekho kaun jeet raha hai.
9. **Fresher-aware fact selection**: jab experience kam ho, projects/hackathons/certificates/education ka limit badhao.
10. **Judge default ON** email aur "why us" jaise high-stakes sawalon ke liye (pehle se 7+ ka threshold hai).
11. **Per-page long-answer limit** 6 se badhao ya queue banao, 7vein sawal ko "missing" na maano.

### P2 (1-2 mahine)
12. **Recruiter research hook**: recruiter ki LinkedIn headline/recent post (jo user already page par dekh raha hai) se ek line ka hook, bina scraping ke (extension jo page par dikh raha hai wahi padhe).
13. **Company/tone profile**: startup vs bank vs MNC ke hisaab se formal/informal.
14. **Eval set**: 30 real profile x 10 JD par `scripts/ai-eval.ts` chalao. Rubric: specific, human, grounded (0 jhooth), length, ask. Har prompt change par CI me score gire to fail.
15. **Field-level feedback**: form-fill me har field par "user ne badla?" track karo; jo type sabse zyada badla jata hai (CTC? why-us?) wahi pehle sudharo.
16. **Hinglish input -> professional English output** (user "mujhe React aata hai, 6 mahine ka internship kiya" likhe to bhi theek email bane).

---

## 5. Metrics (bina measure kiye "better" ka matlab nahi)

| Metric | Target |
|---|---|
| Cold email reply rate | >= 10-15% (baseline pehle naapo) |
| LinkedIn note accept rate | >= 30% |
| Draft jisme user ne 20% se kam edit kiya | >= 70% |
| Form fields bina edit gaye (structured + short) | >= 90% |
| Ungrounded claim (jhooth) jo user tak pahunche | 0 |
| "Cliché" / AI-jaisa flag per 100 drafts | < 3 |
| Form me "missing" jo profile me data hone ke bawajood aaye | 0 (abhi academics ke case me > 0) |

## 6. Ek line ka nichod

Safety (jhooth na likhna) aur structure ache hain. Sabse kamzor hisse: **(1) bina-AI fallback template jo clichéd hai aur best proof email me daalta hi nahi, (2) India ke form sawal aur academics ka form-fill me use na hona, (3) outreach ke result ka koi tracking nahi, isliye sudhaar andhere me hota hai.** P0 ke 5 kaam inhi teeno ko theek karte hain.
