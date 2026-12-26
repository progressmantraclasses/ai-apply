# Chrome Web Store (CWS) Submission & Production Guide — JobSpirit Extension

## 1. Build the Clean Production ZIP Package

Make sure `apps/extension/.env.production` has your live production HTTPS domains (`VITE_API_URL`, `VITE_WEB_URL`, `VITE_WEB_URLS`), then run:

```powershell
npm run package:cws --workspace=@applypilot/extension
```

This creates:
- Clean unpacked production build: `apps/extension/dist/` *(zero `.map` files, zero `localhost`, zero `"http://*/*"`, zero `"tabs"` permission)*
- Ready-to-upload CWS zip archive: `apps/extension/release/jobspirit-extension-v0.1.1.zip` *(with `manifest.json` at the exact root of the zip)*

---

## 2. Chrome Web Store Listing & Metadata (Copy-Paste Ready)

- **Name:** `JobSpirit — AI Job Application Assistant` *(40 chars)*
- **Short Summary (Manifest description, 118 chars):**
  `Detect job applications on ATS sites, check match scores, draft grounded answers, and autofill forms with your review.`
- **Category:** Productivity *(or Workflow & Planning)*
- **Language:** English
- **Privacy Policy URL:**
  `https://jobspirit.shivamtiwari.me/privacy`
- **Visual Assets required on CWS Dashboard:**
  - Store icon: `128x128` PNG (`apps/extension/public/icon-128.png`)
  - Screenshots: At least 1–3 clean `1280x800` screenshots (Popup / Side Panel showing Job Detected, Autofill Review, Ask AI)

---

## 3. Privacy Tab — Single Purpose & Permission Justifications

### Single Purpose Statement
> Help job applicants inspect job application forms, evaluate resume match scores, draft truthful application answers from their profile, and autofill application fields under their review before submission.

### Permission Justifications
- **`storage`**: Stores the signed-in user's JobSpirit access/refresh tokens locally in `chrome.storage.local`, along with locally discovered job search results and user consent state (such as opting in to read open LinkedIn chat context when drafting an outreach reply).
- **`activeTab`**: Accesses the currently active browser tab only when the user opens the JobSpirit popup or side panel and triggers job detection, Q&A assistance, or autofill on that tab.
- **`scripting`**: Programmatically injects bundled content scripts into active job application forms (including the Google Drive Picker iframe when uploading a resume on Google Forms), background-opened queued application tabs, user-selected job board discovery tabs, or the user's open LinkedIn/Gmail compose tab when explicitly initiated by the user.
- **`sidePanel`**: Opens the JobSpirit assistant in Chrome's native side panel by default (`openPanelOnActionClick: true`) when the user clicks the extension icon so they can review matched details and edit drafted responses beside the application form.
- **`host_permissions` (`https://*/*`)**: Required because corporate ATS career pages and startup application portals live across thousands of independent company subdomains (e.g., `careers.company.com`, `jobs.company.io`, `*.myworkdayjobs.com`, custom VC portfolio boards) rather than a fixed static domain list. Arbitrary pages are never modified automatically; content scripts only auto-run on the specific ATS/job/JobSpirit domains listed in `manifest.json`, and signed-out users send zero page data to JobSpirit servers.
- **No Remote Code**: All JavaScript executed by the extension is bundled locally inside the zip archive. No remote scripts, `eval()`, or dynamic code execution are used.

---

## 4. Privacy Tab — Data Usage & Reviewer Notes

### Data Usage Disclosures
Check the categories used strictly for user-initiated functionality:
- **Authentication information:** Account email/session tokens synced to `chrome.storage.local` to call the user's JobSpirit account.
- **Personally identifiable information / User activity (only when signed in & triggered):** Candidate profile fields, uploaded resume PDF, and job page text/questions only when the user clicks Detect Job, Match Score, Quick-Match overlay (signed in only), Ask AI, or Autofill.
- **Website content:** Application form field labels/options on job pages when the user initiates detection or autofill, or LinkedIn chat/post context only when the user explicitly clicks and checks consent.
- Confirm: **Data is NOT sold to third parties, NOT used for unrelated purposes, and NOT used for creditworthiness.**

### Instructions / Notes for CWS Reviewers
Provide a reviewer note so the manual reviewer can test every screen smoothly:
1. Create a free test account in the extension popup (Email + Password or 6-digit Email OTP) or via `https://jobspirit.shivamtiwari.me/login`.
2. Open any supported job application form and click **Detect job on this tab & Auto Fill** -> **Review fields** -> **Review before you submit** (the extension pauses on CAPTCHAs and leaves final submit to the user unless the user explicitly enables Auto-submit).
3. All code is bundled locally with standard esbuild minification (no obfuscation, no remote code execution, no `eval`, and strict `script-src 'self'` CSP).

---

## 5. Post-Upload Step: Lock `EXTENSION_IDS` in Production API

1. After uploading the `.zip` as a Draft in Chrome Web Store Developer Dashboard, copy the assigned **32-character Extension ID**.
2. Set `EXTENSION_IDS=<YOUR_32_CHAR_CWS_EXTENSION_ID>` in your production API environment (`apps/api` on Vercel + local `apps/api/.env.production`) and redeploy the API so CORS locks down Chrome extension origins exclusively to your published extension ID.
