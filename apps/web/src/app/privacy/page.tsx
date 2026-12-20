import type { Metadata } from 'next';
import Link from 'next/link';
import { BrandMark } from '@/components/brand-logo';
import '@/components/landing/landing.css';

export const metadata: Metadata = {
  title: 'Privacy Policy — ApplyJobs Web App, API & Chrome Extension',
  description:
    'Comprehensive Privacy Policy for ApplyJobs: personal data collection, consent and withdrawal, Chrome extension Limited Use, BYOK AES-256-GCM encryption, security controls, grievance redressal, and 30-day account deletion with recovery.',
  alternates: { canonical: '/privacy' },
};

const TOC = [
  { id: 'scope', label: '1. Scope & Role of ApplyJobs' },
  { id: 'collection', label: '2. Information We Collect & Purpose' },
  { id: 'consent', label: '3. Consent, Withdrawal & User Control' },
  { id: 'extension', label: '4. Chrome Extension & Browser Permissions' },
  { id: 'google-api', label: '5. Google User Data & Limited Use Compliance' },
  { id: 'byok-ai', label: '6. AI Processing, BYOK Keys & Model Training Policy' },
  { id: 'sharing', label: '7. Third-Party Processors & Zero Data Selling' },
  { id: 'security', label: '8. Security Practices & Data Safeguards' },
  { id: 'retention', label: '9. Retention, 30-Day Deletion & Recovery Window' },
  { id: 'rights', label: '10. Your Privacy Rights & Data Requests' },
  { id: 'children', label: '11. Eligibility & Age Requirements' },
  { id: 'grievance', label: '12. Grievance Officer & Contact Channel' },
  { id: 'updates', label: '13. Policy Changes & Governing Principles' },
];

export default function PrivacyPolicyPage() {
  return (
    <div className="lp" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <header className="lp-header">
        <div className="lp-wrap lp-header-in">
          <Link href="/" className="lp-brand lp-display">
            <BrandMark size={30} />
            ApplyJobs
          </Link>
          <div className="lp-actions">
            <Link href="/terms" className="lp-btn lp-btn-ghost lp-btn-sm">
              Terms
            </Link>
            <Link href="/" className="lp-btn lp-btn-ghost lp-btn-sm">
              Home
            </Link>
            <Link href="/login" className="lp-btn lp-btn-primary lp-btn-sm">
              Sign in
            </Link>
          </div>
        </div>
      </header>

      <main className="lp-section" style={{ borderBottom: 0, flex: 1 }}>
        <div className="lp-wrap" style={{ maxWidth: 880 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <span className="lp-pill">
              <i aria-hidden /> Effective Date: 20 December 2026
            </span>
            <span className="lp-pill">Last Updated: 20 December 2026</span>
          </div>

          <h1 className="lp-h1 lp-display" style={{ marginTop: 18 }}>
            Privacy Policy
          </h1>
          <p className="lp-lead" style={{ marginTop: 14 }}>
            ApplyJobs (&quot;ApplyJobs&quot;, &quot;Platform&quot;, &quot;we&quot;, &quot;us&quot;, or &quot;our&quot;) provides a technology platform comprising our web application, application programming interfaces (API), candidate automation utilities, recruiter boards, and Chrome Extension (&quot;Services&quot;). We are committed to clear, consent-based processing of personal data, strong technical security controls, zero sale of personal data, and full user control including self-service account deletion with a 30-day recovery window.
          </p>

          <div
            style={{
              marginTop: 28,
              padding: 20,
              borderRadius: 14,
              border: '1px solid var(--lp-line)',
              background: 'var(--lp-bg-2, rgba(0,0,0,0.02))',
            }}
          >
            <h2 className="lp-h3 lp-display" style={{ fontSize: 16 }}>
              Quick Navigation
            </h2>
            <nav
              aria-label="Privacy policy sections"
              style={{
                marginTop: 12,
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
                gap: 8,
              }}
            >
              {TOC.map((item) => (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  style={{ fontSize: 14, color: 'var(--lp-muted)', textDecoration: 'underline' }}
                >
                  {item.label}
                </a>
              ))}
            </nav>
          </div>

          <div style={{ display: 'grid', gap: 32, marginTop: 36, lineHeight: 1.75 }}>
            <section id="scope">
              <h2 className="lp-h3 lp-display">1. Scope &amp; Role of ApplyJobs</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                This Privacy Policy explains how personal data is collected, used, stored, encrypted, disclosed, and erased when you visit our website, create an account, upload resumes or profile details, use our Chrome Extension, submit feedback, or publish verified employer roles through ApplyJobs.
              </p>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                ApplyJobs operates purely as a user-directed software tool and neutral technical intermediary. You retain ownership of every resume, profile entry, prompt, cover letter, and job posting you supply. We process your information strictly on your instructions to deliver the features you actively invoke, prevent abuse, keep sessions secure, and satisfy applicable legal obligations.
              </p>
            </section>

            <section id="collection">
              <h2 className="lp-h3 lp-display">2. Information We Collect &amp; Specific Purpose</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                We follow data minimization: we collect only the categories of personal data necessary to provide our Services safely and reliably:
              </p>
              <ul style={{ marginTop: 12, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 10 }}>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Identity &amp; Authentication Data:</strong> Full name, email address, user role (candidate, recruiter, or administrator), password hashes (salted cryptographic scrypt hashes — we never store plaintext passwords), email one-time verification tokens, Google OAuth subject identifiers (if you use Google Sign-In), session tokens, and basic browser user-agent / IP metadata for security auditing and brute-force defense.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Candidate Profile &amp; Resume Content:</strong> Contact phone/links you voluntarily enter (LinkedIn, GitHub, portfolio URLs), work history, education, skills, projects, certifications, achievements, location/salary/work-authorization screening answers, writing-tone preferences, and uploaded or tailored PDF/DOCX resume documents.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Application, Outreach &amp; Workflow Logs:</strong> Saved jobs, job-to-resume match evaluations, queued auto-fill statuses, application status history, cover-letter drafts, email-validation check logs, and recruiter outreach records that you initiate.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Encrypted External AI Keys (BYOK):</strong> If you choose to supply your own API keys (for example Gemini, Groq, NVIDIA, or OpenAI), those keys are encrypted on the server before storage using AES-256-GCM authenticated encryption and decrypted only in memory when executing your requested AI action.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Recruiter Verification &amp; Job Post Data:</strong> Work email, company name, domain ownership TXT verification records, and job descriptions submitted by verified recruiters.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Billing &amp; Plan Metadata:</strong> Plan tier, billing cycle, renewal toggle, transaction reference IDs from payment checkout partners (such as Razorpay), and daily quota counters. ApplyJobs does not store full credit/debit card numbers or banking PINs on its own servers.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Feedback &amp; Support Submissions:</strong> Details voluntarily sent through our waitlist/feedback form or grievance channel to respond to your inquiry or troubleshoot issues.
                </li>
              </ul>
            </section>

            <section id="consent">
              <h2 className="lp-h3 lp-display">3. Consent, Purpose Limitation &amp; Withdrawal</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                Personal data is processed on the basis of your clear, affirmative, and informed consent provided when creating an account, connecting optional integrations, submitting a form, or explicitly clicking action buttons inside the web app or extension.
              </p>
              <ul style={{ marginTop: 12, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 10 }}>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Notice &amp; Transparency:</strong> Before collecting data, we describe clearly what data is needed and why it is requested. We do not bundle unrelated marketing consent or dark patterns into core workflows.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Right to Withdraw Consent:</strong> You may withdraw consent at any time by removing optional API keys, disconnecting integrations, deleting individual resumes/profiles, disabling alerts, signing out of the Chrome Extension, or requesting permanent account deletion inside Settings. Withdrawing consent does not affect the lawfulness of actions already performed before withdrawal, though it may limit features that depend on the removed data.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Mandatory Review Before Submission:</strong> ApplyJobs assists you in drafting text and filling form fields, but you remain the decision-maker who reviews every field, checks factual accuracy, resolves any human verification challenge directly, and clicks Submit.
                </li>
              </ul>
            </section>

            <section id="extension">
              <h2 className="lp-h3 lp-display">4. Chrome Extension &amp; Browser Permissions</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                Our Chrome Extension operates under strict least-privilege rules and runs only as directed by your explicit interaction:
              </p>
              <ul style={{ marginTop: 12, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 10 }}>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Zero Silent Exfiltration When Signed Out:</strong> When you are signed out of the ApplyJobs extension, page-detection and quick-match content overlays do not transmit page text or URLs to ApplyJobs servers.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Active Tab &amp; Form Autofill:</strong> Only when you click detect, autofill, or start a queued auto-fill batch does the extension inspect form labels and inputs on the active tab to populate your saved profile facts and attach your selected resume file. Whenever a site presents a CAPTCHA, anti-bot challenge, or multi-factor login check, the extension pauses and leaves verification entirely to you.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Local Job Board Discovery Storage:</strong> Discovery scans executed across your own signed-in Chrome tabs keep matched job cards locally in isolated extension storage (<code>chrome.storage.local</code>) until you choose to save, queue, or export specific roles.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>LinkedIn Chat &amp; Gmail Compose Safeguards:</strong> Extension helpers inspect visible LinkedIn conversation threads only when you tick the explicit opt-in consent box and click Write; no raw LinkedIn chat archive is saved on ApplyJobs databases. Gmail helpers open and populate a local draft inside Gmail and never transmit emails without your own click.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>No Remote Executable Code:</strong> All extension JavaScript is compiled and bundled locally within the signed Chrome Web Store package; no external script payloads are fetched or executed.
                </li>
              </ul>
            </section>

            <section id="google-api">
              <h2 className="lp-h3 lp-display">5. Google User Data &amp; Limited Use Compliance</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                Where you choose to authenticate with Google Sign-In or connect optional Gmail outreach permissions:
              </p>
              <ul style={{ marginTop: 12, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 10 }}>
                <li>
                  ApplyJobs requests the minimum OAuth scopes required solely to verify your identity or prepare/send outreach messages explicitly triggered by you.
                </li>
                <li>
                  ApplyJobs&apos; use and transfer to any other app of information received from Google APIs strictly adheres to the{' '}
                  <strong style={{ color: 'var(--lp-ink)' }}>Google API Services User Data Policy</strong> and{' '}
                  <strong style={{ color: 'var(--lp-ink)' }}>Chrome Web Store User Data Policy</strong>, including the Limited Use requirements.
                </li>
                <li>
                  We never use Google Workspace data for generalized AI/ML model training, credit scoring, behavioral advertising, or brokered profiling.
                </li>
              </ul>
            </section>

            <section id="byok-ai">
              <h2 className="lp-h3 lp-display">6. AI Processing, BYOK Keys &amp; No Model Training</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                When you run AI resume tailoring, ATS analysis, cover-letter generation, or screening-question drafting, relevant job description excerpts and your selected profile fields are sent over HTTPS to the configured LLM provider (either your encrypted BYOK provider key or platform runtime provider if enabled).
              </p>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                ApplyJobs does <strong style={{ color: 'var(--lp-ink)' }}>not</strong> sell or pool candidate resumes to train proprietary foundation models. Prompts instruct providers to write strictly from verifiable profile facts without fabricating degrees, companies, dates, or metrics. Output remains subject to your mandatory review before use.
              </p>
            </section>

            <section id="sharing">
              <h2 className="lp-h3 lp-display">7. Third-Party Infrastructure &amp; Zero Data Selling</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                We do <strong style={{ color: 'var(--lp-ink)' }}>not</strong> sell, rent, lease, or trade your personal information, email lists, resume files, or browsing records to third-party marketers or data brokers. Data is shared only in these narrow circumstances:
              </p>
              <ul style={{ marginTop: 12, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 10 }}>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Service &amp; Cloud Sub-processors:</strong> Hosting, PostgreSQL database infrastructure, Redis cache/rate-limiting services, private object storage (ImageKit/S3-compatible storage), transactional SMTP/email delivery, payment gateway (Razorpay), and Formspree feedback forms — each bound to process data strictly to deliver the Services.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>User-Directed Disclosures:</strong> Submitting an application to an employer ATS site, sending outreach emails, or saving jobs initiated by you.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Lawful Orders &amp; Rights Protection:</strong> When reasonably required to comply with a valid legal process, court/regulatory direction, fraud investigation, or enforcement of our Terms &amp; Conditions.
                </li>
              </ul>
            </section>

            <section id="security">
              <h2 className="lp-h3 lp-display">8. Security Practices &amp; Safeguards</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                We maintain technical and organizational safeguards designed to protect personal data against unauthorized access, alteration, disclosure, or destruction:
              </p>
              <ul style={{ marginTop: 12, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 10 }}>
                <li>HTTPS/TLS transport encryption between your browser, Chrome Extension, API, database, and external storage providers.</li>
                <li>Salted cryptographic password hashing and short-lived signed access tokens paired with revocable refresh sessions stored cleanly per user.</li>
                <li>AES-256-GCM authenticated server-side encryption for optional BYOK AI API keys and strict exclusion of secrets from public UI responses and error payloads.</li>
                <li>Tenant-isolated queries ensuring every profile, resume, application, and queue item is scoped strictly to the authenticated owner&apos;s user ID.</li>
                <li>Rate limiting, request throttling, XSS output sanitization, CSRF token protections, and SSRF URL guards.</li>
              </ul>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                While we enforce strong safeguards, no internet system can guarantee absolute invulnerability. If you suspect unauthorized account activity, immediately change your password, revoke sessions or keys in Settings, and notify our Grievance contact below.
              </p>
            </section>

            <section id="retention">
              <h2 className="lp-h3 lp-display">9. Retention, 30-Day Deletion &amp; Recovery Window</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                We retain your personal data only as long as your account remains active or as necessary to deliver Services you requested, resolve disputes, prevent abuse, and satisfy statutory obligations.
              </p>
              <div
                style={{
                  marginTop: 14,
                  padding: 18,
                  borderRadius: 12,
                  border: '1px solid var(--lp-line)',
                  background: 'var(--lp-bg-2, rgba(0,0,0,0.02))',
                }}
              >
                <h3 style={{ fontSize: 16, fontWeight: 600, color: 'var(--lp-ink)' }}>
                  How Self-Service Account Deletion &amp; 30-Day Recovery Works
                </h3>
                <ol style={{ marginTop: 10, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 8 }}>
                  <li>
                    <strong style={{ color: 'var(--lp-ink)' }}>Initiate Deletion:</strong> Go to{' '}
                    <Link href="/settings#account-deletion" style={{ textDecoration: 'underline', color: 'var(--lp-ink)' }}>
                      Settings → Danger Zone
                    </Link>{' '}
                    (also linked from your Profile page) and type <code>DELETE</code> to schedule permanent account erasure.
                  </li>
                  <li>
                    <strong style={{ color: 'var(--lp-ink)' }}>Immediate Deactivation:</strong> As soon as you confirm, all active refresh sessions are revoked immediately, recurring plan auto-renewal flags are switched off, and your deletion timer starts for exactly <strong style={{ color: 'var(--lp-ink)' }}>30 calendar days</strong>.
                  </li>
                  <li>
                    <strong style={{ color: 'var(--lp-ink)' }}>30-Day Recovery Window:</strong> Changed your mind within 30 days? Sign back in at{' '}
                    <Link href="/login" style={{ textDecoration: 'underline', color: 'var(--lp-ink)' }}>
                      /login
                    </Link>{' '}
                    to open the recovery screen and click <strong style={{ color: 'var(--lp-ink)' }}>&quot;Cancel Deletion &amp; Recover Account&quot;</strong>. Your profile, resumes, applications, and settings are immediately restored intact.
                  </li>
                  <li>
                    <strong style={{ color: 'var(--lp-ink)' }}>Permanent Erasure After Day 30:</strong> Once 30 days pass without recovery, ApplyJobs permanently and irreversibly deletes your user account, candidate profiles, uploaded and tailored resume files (across server storage/ImageKit), applications, cover letters, outreach logs, alerts, saved jobs, queue entries, and encrypted BYOK keys, and deactivates any active recruiter boards linked to that account.
                  </li>
                </ol>
              </div>
              <p style={{ marginTop: 12, color: 'var(--lp-muted)' }}>
                Inactive technical cache entries expire automatically, and minimal security or financial accounting records (such as invoice transaction IDs or abuse-prevention blocks) may be retained solely to satisfy legal, tax, fraud-prevention, or regulatory compliance requirements.
              </p>
            </section>

            <section id="rights">
              <h2 className="lp-h3 lp-display">10. Your Privacy Rights &amp; Data Requests</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                Subject to reasonable identity verification, you have the right to: (a) access a summary of the personal data held in your workspace; (b) update, correct, or complete inaccurate career/profile information directly inside Candidate Profile and Settings; (c) withdraw optional consent or remove stored resumes and BYOK keys; (d) initiate self-service permanent deletion with the 30-day recovery safety window; and (e) nominate an authorized representative or escalate unresolved privacy complaints to our Grievance Officer.
              </p>
            </section>

            <section id="children">
              <h2 className="lp-h3 lp-display">11. Eligibility &amp; Age Requirements</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                ApplyJobs is intended for college students, graduates, working professionals, and authorized recruiters who are at least 18 years of age (or have verifiable parental/lawful guardian consent where applicable). We do not knowingly collect personal data from minors below permissible digital consent age. If you believe a minor has submitted personal data without lawful authorization, contact us promptly for removal.
              </p>
            </section>

            <section id="grievance">
              <h2 className="lp-h3 lp-display">12. Grievance Redressal Officer &amp; Support Channel</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                In accordance with digital governance and intermediary redressal standards, if you have questions about this Privacy Policy, wish to exercise a data right, request content takedown, or lodge any privacy or security grievance, please contact our designated Grievance Officer:
              </p>
              <ul style={{ marginTop: 10, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 6 }}>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Designation:</strong> Grievance &amp; Compliance Officer, ApplyJobs (India)
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Email:</strong>{' '}
                  <a href="mailto:grievance@applyjobs.in" style={{ textDecoration: 'underline', color: 'var(--lp-ink)' }}>
                    grievance@applyjobs.in
                  </a>{' '}
                  (General support:{' '}
                  <a href="mailto:support@applyjobs.in" style={{ textDecoration: 'underline', color: 'var(--lp-ink)' }}>
                    support@applyjobs.in
                  </a>
                  )
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Web Submission Form:</strong>{' '}
                  <Link href="/#feedback" style={{ textDecoration: 'underline', color: 'var(--lp-ink)' }}>
                    ApplyJobs Feedback &amp; Support Portal
                  </Link>
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Response Commitments:</strong> Grievances are acknowledged within <strong style={{ color: 'var(--lp-ink)' }}>24 hours</strong> and resolved expeditiously within <strong style={{ color: 'var(--lp-ink)' }}>15 days</strong> from receipt, with priority handling for urgent safety, unauthorized disclosure, or impersonation reports.
                </li>
              </ul>
            </section>

            <section id="updates">
              <h2 className="lp-h3 lp-display">13. Policy Updates</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                We may revise this Privacy Policy periodically to reflect product updates, infrastructure enhancements, or legal compliance requirements. Whenever material changes occur, we update the &quot;Last Updated&quot; date above and provide prominent notice inside the Platform. Continued use of the Services after the effective date signifies acknowledgment of the revised Policy.
              </p>
            </section>
          </div>
        </div>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-in">
          <span>ApplyJobs. Candidate-directed career assistant.</span>
          <nav aria-label="Footer">
            <Link href="/">Home</Link>
            <Link href="/pricing">Pricing</Link>
            <Link href="/terms">Terms &amp; Conditions</Link>
            <Link href="/privacy">Privacy Policy</Link>
            <Link href="/login">Sign in</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
