import type { Metadata } from 'next';
import Link from 'next/link';
import { BrandMark } from '@/components/brand-logo';
import '@/components/landing/landing.css';

export const metadata: Metadata = {
  title: 'Terms & Conditions — ApplyJobs Web App, API & Chrome Extension',
  description:
    'Comprehensive Terms & Conditions governing use of ApplyJobs, neutral intermediary safe-harbor terms, acceptable use, human review requirements, intellectual property, 30-day account deletion, liability caps, indemnification, and dispute resolution.',
  alternates: { canonical: '/terms' },
};

const TOC = [
  { id: 'acceptance', label: '1. Binding Agreement & Eligibility' },
  { id: 'role', label: '2. Platform Nature, Neutral Intermediary Role & Safe Harbor' },
  { id: 'accounts', label: '3. Accounts, Security & Deletion with 30-Day Recovery' },
  { id: 'candidate', label: '4. Candidate Workflows, AI Output & Mandatory Human Review' },
  { id: 'outreach', label: '5. Email Validator, Outreach & Anti-Spam Rules' },
  { id: 'extension', label: '6. Chrome Extension Usage & Third-Party Site Compliance' },
  { id: 'recruiters', label: '7. Verified Recruiters, Job Boards & Employer Obligations' },
  { id: 'prohibited', label: '8. Acceptable Use & Strictly Prohibited Conduct' },
  { id: 'takedown', label: '9. Content Moderation, Notice-and-Takedown & Cooperation' },
  { id: 'ip', label: '10. Intellectual Property & User Content License' },
  { id: 'plans', label: '11. Plans, Quotas, Payments, Refunds & Suspension' },
  { id: 'thirdparty', label: '12. BYOK AI Keys & Third-Party Service Disclaimers' },
  { id: 'warranties', label: '13. Disclaimers & No Guarantee of Employment' },
  { id: 'liability', label: '14. Limitation of Liability' },
  { id: 'indemnity', label: '15. User Indemnification' },
  { id: 'termination', label: '16. Suspension, Termination & Survival' },
  { id: 'law', label: '17. Force Majeure, Governing Law & Dispute Resolution' },
  { id: 'grievance', label: '18. Grievance Redressal & Legal Notices' },
];

export default function TermsOfServicePage() {
  return (
    <div className="lp" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <header className="lp-header">
        <div className="lp-wrap lp-header-in">
          <Link href="/" className="lp-brand lp-display">
            <BrandMark size={30} />
            ApplyJobs
          </Link>
          <div className="lp-actions">
            <Link href="/privacy" className="lp-btn lp-btn-ghost lp-btn-sm">
              Privacy Policy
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
            Terms &amp; Conditions
          </h1>
          <p className="lp-lead" style={{ marginTop: 14 }}>
            Please read these Terms &amp; Conditions (&quot;Terms&quot;) carefully before accessing or using the ApplyJobs website, APIs, software utilities, recruiter boards, or Chrome Extension (collectively, the &quot;Platform&quot; or &quot;Services&quot;). By creating an account, clicking sign in, installing our extension, submitting a form, or otherwise using the Services, you agree to be legally bound by these Terms and our{' '}
            <Link href="/privacy" style={{ textDecoration: 'underline', color: 'var(--lp-ink)' }}>
              Privacy Policy
            </Link>
            .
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
              Table of Contents
            </h2>
            <nav
              aria-label="Terms sections"
              style={{
                marginTop: 12,
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))',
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
            <section id="acceptance">
              <h2 className="lp-h3 lp-display">1. Binding Electronic Agreement &amp; Eligibility</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                These Terms constitute a binding electronic contract between you (&quot;User&quot;, &quot;you&quot;, or &quot;your&quot;) and ApplyJobs (&quot;ApplyJobs&quot;, &quot;Operator&quot;, &quot;we&quot;, &quot;our&quot;, or &quot;us&quot;). If you are accessing the Services on behalf of an employer, company, university, or legal entity, you represent and warrant that you are duly authorized to bind that entity to these Terms.
              </p>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                You must be at least 18 years old and legally competent to enter into a contract under Indian contract principles to use the Services. If you do not agree to any provision of these Terms, you must immediately cease all use of the Services and uninstall the Chrome Extension.
              </p>
            </section>

            <section id="role">
              <h2 className="lp-h3 lp-display">2. Platform Nature, Neutral Intermediary Role &amp; Safe Harbor</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                ApplyJobs operates exclusively as a self-service productivity software tool and neutral digital intermediary hosting technical workflows, user-supplied profiles, user-generated documents, and third-party recruiter listings.
              </p>
              <ul style={{ marginTop: 12, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 10 }}>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>No Selection, Alteration, or Pre-Approval of User Submissions:</strong> ApplyJobs does not initiate transmissions on your behalf without your trigger, does not select receivers for your outreach, and does not verify, endorse, certify, or modify the underlying truth of user resumes, screening responses, or third-party employer job postings.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Conduit Function Only:</strong> All AI formatting, ATS scoring, form-field mapping, and board aggregation occur via automated algorithms strictly upon user-initiated commands.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>No Duty to Proactively Monitor:</strong> Except as required to preserve platform integrity or respond to valid complaints, ApplyJobs assumes no general obligation to monitor external company career sites, user emails, or third-party job listings, and is not a recruitment agency, staffing firm, legal advisor, or employer.
                </li>
              </ul>
            </section>

            <section id="accounts">
              <h2 className="lp-h3 lp-display">3. Account Security &amp; 30-Day Deletion with Recovery</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                You are solely responsible for maintaining the confidentiality of your login credentials, OTP codes, session tokens, extension access, and optional API keys. Every action executed under your authenticated session or Chrome Extension instance is deemed authorized by you.
              </p>
              <ul style={{ marginTop: 12, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 10 }}>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Accurate Registration Information:</strong> You agree to provide accurate registration details and refrain from creating fake, duplicate quota-evading, or impersonating accounts.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Unauthorized Access Alert:</strong> You must notify ApplyJobs immediately if you suspect credential compromise or unauthorized access.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Self-Service Account Deletion &amp; 30-Day Recovery Window:</strong> You may schedule permanent account deletion anytime from Settings (typing <code>DELETE</code> to confirm). Upon request, active sessions are revoked immediately, recurring renewals are disabled, and your account enters a <strong style={{ color: 'var(--lp-ink)' }}>30-day recovery window</strong>. Signing back in before the 30th day lets you cancel deletion and restore everything. If you do not recover your account within 30 calendar days, your profile, resumes, uploaded/tailored files, applications, logs, queues, and API keys are permanently purged and cannot be recovered thereafter. Administrator accounts cannot self-delete via standard user settings to protect platform operations.
                </li>
              </ul>
            </section>

            <section id="candidate">
              <h2 className="lp-h3 lp-display">4. Candidate Workflows, Truthfulness &amp; Mandatory Human Review</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                ApplyJobs is built around factual resume tailoring and human-in-the-loop autofill. By using resume tailoring, cover letters, screening-answer helpers, or auto-apply queues, you expressly agree that:
              </p>
              <ul style={{ marginTop: 12, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 10 }}>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Sole Responsibility for Truthfulness:</strong> You warrant that every employer name, role, degree, certification, metric, work-authorization status, and answer saved in your profile or submitted to an employer is completely true, accurate, and non-misleading.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Mandatory Pre-Submission Review:</strong> Automated language models and DOM field selectors can misinterpret ambiguous form questions. You MUST personally review every tailored resume, cover letter, email draft, and autofilled form field before clicking final Submit or Send. Clicking Submit or Send constitutes your own independent human representation to the recipient.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>No Circumvention of Verification Gates:</strong> ApplyJobs pauses whenever a third-party website presents a CAPTCHA, human verification check, or login wall. You agree never to alter, patch, or use our Services to unlawfully bypass access controls or security barriers.
                </li>
              </ul>
            </section>

            <section id="outreach">
              <h2 className="lp-h3 lp-display">5. Email Validator, Outreach &amp; Anti-Spam Undertakings</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                The Email Validator &amp; Finder runs syntax, DNS/MX/SPF/DMARC checks, public-page discovery, and non-intrusive SMTP server checks, while Gmail Outreach and LinkedIn draft helpers assist you in writing professional job inquiries.
              </p>
              <ul style={{ marginTop: 12, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 10 }}>
                <li>
                  Verification badges (such as &quot;Deliverable&quot; or &quot;Cannot be sure / Catch-all&quot;) are probabilistic technical indicators and not guarantees of inbox delivery or consent to receive messages.
                </li>
                <li>
                  You agree NOT to use the Platform or Extension to transmit bulk unsolicited commercial spam, phishing messages, harassment, deceptive inducements, or automated flooding exceeding recipient server limits.
                </li>
                <li>
                  You remain 100% responsible for the content, recipient selection, timing, and legal compliance of every message you send from your Gmail or social accounts.
                </li>
              </ul>
            </section>

            <section id="extension">
              <h2 className="lp-h3 lp-display">6. Chrome Extension &amp; Third-Party Platform Compliance</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                The ApplyJobs Chrome Extension operates locally inside your browser session across career portals, job boards, Gmail, and LinkedIn strictly upon your manual activation. You acknowledge that third-party websites maintain their own Terms of Service and rate controls. You are solely responsible for ensuring your browser usage complies with the terms of every third-party site you visit. ApplyJobs disclaims all liability for any account restriction, suspension, block, or flag placed on your third-party accounts (including LinkedIn, Gmail, Google, or ATS portals) resulting from your usage patterns, outreach volume, or automated tab operations.
              </p>
            </section>

            <section id="recruiters">
              <h2 className="lp-h3 lp-display">7. Verified Recruiters, Job Boards &amp; Employer Obligations</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                Users who register or post as recruiters represent and warrant that: (a) they hold lawful authority to hire or source candidates on behalf of the named organization and verify legitimate company domain ownership; (b) every published role represents a real, non-fraudulent opportunity with accurate compensation, location, and requirements; (c) no job listing demands unlawful upfront deposits, registration fees, illegal schemes, misleading pyramid schemes, or discriminatory exclusions prohibited by law; and (d) candidate data received will be handled respectfully, confidentially, and strictly for lawful recruitment evaluation. ApplyJobs may immediately deactivate or remove any recruiter board or listing upon suspicion of fraud or complaint without refund or prior notice.
              </p>
            </section>

            <section id="prohibited">
              <h2 className="lp-h3 lp-display">8. Acceptable Use &amp; Strictly Prohibited Content / Conduct</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                As a strict condition of access, you agree NOT to host, display, upload, modify, publish, transmit, store, update, or share any information or execute any conduct through ApplyJobs that:
              </p>
              <ul style={{ marginTop: 12, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 8 }}>
                <li>Belongs to another person and over which you have no lawful right, license, or authorization;</li>
                <li>Is defamatory, obscene, pornographic, invasive of another&apos;s privacy, harassing, discriminatory on caste/religion/gender/disability/race, hateful, fraudulent, or inciting illegal activity;</li>
                <li>Promotes fake employment scams, forged experience letters, falsified academic credentials, money laundering, or illegal commercial schemes;</li>
                <li>Infringes any copyright, trademark, patent, trade secret, or proprietary right of any person or third party;</li>
                <li>Impersonates any individual, recruiter, government official, or company executive, or spoofs technical headers/identities;</li>
                <li>Contains software viruses, worms, trojans, credential-stealing scripts, exploits, or harmful code designed to interrupt, destroy, or limit functionality of any computer resource;</li>
                <li>Involves unauthorized scraping, reverse-engineering, decompiling, credential stuffing, bypassing daily plan quotas, abusing SMTP probe endpoints, probing internal infrastructure, or attempting unauthorized access to other users&apos; tenants;</li>
                <li>Threatens public order, national security, integrity, sovereignty, friendly relations, or violates any applicable law in force in India or your local jurisdiction.</li>
              </ul>
            </section>

            <section id="takedown">
              <h2 className="lp-h3 lp-display">9. Notice-and-Takedown &amp; Lawful Cooperation</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                Upon receiving actual knowledge—through an authenticated court/government directive or a credible grievance/takedown notice from an affected party via our Grievance Officer or{' '}
                <Link href="/#feedback" style={{ textDecoration: 'underline', color: 'var(--lp-ink)' }}>
                  Support Portal
                </Link>
                —that specific user content, a recruiter job board, or an account violates these Terms or applicable legal requirements, ApplyJobs reserves the right to promptly remove or disable access to that content, preserve relevant technical evidence in accordance with retention requirements, and cooperate with lawful authorities without liability to the uploading user.
              </p>
            </section>

            <section id="ip">
              <h2 className="lp-h3 lp-display">10. Intellectual Property &amp; Limited User License</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                All software code, UI design, trademarks, brand marks (&quot;ApplyJobs&quot;), compiled Chrome Extension packages, ATS field-mapping engines, prompt pipelines, and aggregated directory metadata remain the exclusive intellectual property of ApplyJobs and its licensors. We grant you a limited, revocable, non-exclusive, non-transferable license solely for personal career management or authorized direct recruiting in accordance with your active plan. You retain full ownership of your original resumes and profile data, granting ApplyJobs a temporary, strictly operational license solely to host, format, process via requested AI/storage services, and display such content back to you or recipients you designate.
              </p>
            </section>

            <section id="plans">
              <h2 className="lp-h3 lp-display">11. Plans, Usage Quotas, Payments &amp; Cancellation</h2>
              <ul style={{ marginTop: 10, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 10 }}>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Free &amp; Paid Plans:</strong> Free accounts are subject to fair-use limits (currently 5 free application autofills without a personal API key, 1 AI-tailored resume job per day with up to 3 regenerations for that job, and 2 AI emails and 2 LinkedIn messages per day; email validator checks are part of paid plans, adjustable from time to time) so infrastructure remains accessible for students and candidates. Paid plans unlock higher or expanded limits as displayed on our{' '}
                  <Link href="/pricing" style={{ textDecoration: 'underline', color: 'var(--lp-ink)' }}>
                    Pricing page
                  </Link>
                  .
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Payments &amp; Taxes:</strong> Paid checkout is processed via authorized payment gateways (such as Razorpay). Prices are stated inclusive or exclusive of applicable taxes as specified at checkout.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Renewals &amp; Refunds:</strong> You may cancel automatic renewal prior to the next billing date or via account deletion. Because digital AI compute and quota allocations are provisioned immediately upon activation, completed billing cycles are generally non-refundable except in verified cases of duplicate payment charges, material technical failure solely attributable to ApplyJobs that remains unresolved after grievance review, or where required by applicable consumer rules.
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Anti-Abuse Throttling:</strong> We reserve the right to enforce rate limits, CAPTCHAs, or account throttling on abnormal traffic patterns to protect shared API stability.
                </li>
              </ul>
            </section>

            <section id="thirdparty">
              <h2 className="lp-h3 lp-display">12. BYOK API Keys &amp; Third-Party Services</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                If you enter your own AI provider API keys (Gemini, Groq, NVIDIA, OpenAI, etc.), any usage charges billed by those external providers, quota limits, or API outages remain strictly between you and your chosen provider. Similarly, ApplyJobs is not responsible for uptime, API changes, DOM redesigns on external ATS platforms (Workday, Greenhouse, Lever, Ashby, LinkedIn, etc.), email delivery policies of Zoho/Google/Microsoft, or external web pages linked in job discovery boards.
              </p>
            </section>

            <section id="warranties">
              <h2 className="lp-h3 lp-display">13. Disclaimers &amp; No Guarantee of Employment</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, THE SERVICES ARE PROVIDED STRICTLY ON AN &quot;AS IS&quot; AND &quot;AS AVAILABLE&quot; BASIS WITHOUT WARRANTIES OF ANY KIND, EXPRESS, IMPLIED, OR STATUTORY, INCLUDING IMPLIED WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, CONTINUOUS AVAILABILITY, ZERO BUGS, OR NON-INFRINGEMENT.
              </p>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                <strong style={{ color: 'var(--lp-ink)' }}>No Job Guarantee:</strong> ApplyJobs does NOT warrant or guarantee interview invitations, ATS pass-through rates, email reply rates, visa sponsorship, salary outcomes, or job offers. AI outputs can occasionally contain formatting quirks or imperfect phrasing and require careful human verification prior to submission.
              </p>
            </section>

            <section id="liability">
              <h2 className="lp-h3 lp-display">14. Limitation of Liability</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                TO THE FULLEST EXTENT PERMITTED BY LAW, IN NO EVENT SHALL APPLYJOBS, ITS FOUNDER, DEVELOPERS, EMPLOYEES, CONTRACTORS, OR AFFILIATES BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, EXEMPLARY, OR PUNITIVE DAMAGES—INCLUDING LOSS OF EMPLOYMENT OPPORTUNITY, REJECTED JOB APPLICATIONS, SUSPENDED THIRD-PARTY SOCIAL/EMAIL ACCOUNTS, LOST DATA, LOSS OF PROFITS, OR BUSINESS INTERRUPTION—ARISING OUT OF OR RELATING TO YOUR USE OR INABILITY TO USE THE SERVICES, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGES.
              </p>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                IN ALL CASES, THE AGGREGATE CUMULATIVE LIABILITY OF APPLYJOBS FOR ALL CLAIMS COMBINED ARISING OUT OF OR RELATED TO THESE TERMS OR THE SERVICES SHALL NOT EXCEED THE GREATER OF: (A) THE TOTAL SUBSCRIPTION FEES ACTUALLY PAID BY YOU TO APPLYJOBS IN THE THREE (3) MONTHS IMMEDIATELY PRECEDING THE EVENT GIVING RISE TO LIABILITY, OR (B) ONE THOUSAND INDIAN RUPEES (INR 1,000).
              </p>
            </section>

            <section id="indemnity">
              <h2 className="lp-h3 lp-display">15. User Indemnification</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                You agree to defend, indemnify, and hold harmless ApplyJobs, its founder/operator, officers, developers, service providers, and affiliates from and against any and all claims, demands, regulatory notices, fines, damages, losses, liabilities, and legal costs (including reasonable attorney fees) arising directly or indirectly out of: (a) your resumes, profile claims, cover letters, outreach emails, or recruiter job listings; (b) your breach of these Terms or our Privacy Policy; (c) your violation of any third-party platform&apos;s terms of service, intellectual property, privacy, or anti-spam obligations; or (d) any inaccurate or unauthorized job application or communication submitted under your account.
              </p>
            </section>

            <section id="termination">
              <h2 className="lp-h3 lp-display">16. Suspension, Termination &amp; Survival</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                ApplyJobs may suspend, restrict, or terminate access to any account immediately and without liability if we reasonably determine that the user breached Section 8 (Prohibited Conduct), bypassed technical rate limits/quotas, posted fraudulent jobs, or created security/legal risk for the Platform or other users. Clauses relating to Platform Role, Prohibited Conduct, Intellectual Property, Third-Party Disclaimers, Warranty Disclaimers, Limitation of Liability, Indemnification, Governing Law, and Dispute Resolution shall survive any account deletion or termination of these Terms.
              </p>
            </section>

            <section id="law">
              <h2 className="lp-h3 lp-display">17. Force Majeure, Governing Law &amp; Exclusive Jurisdiction</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                ApplyJobs shall not be liable for any delay or failure caused by events beyond its reasonable control, including cloud/database/telecommunications outages, internet backbone failures, third-party API downtime, strikes, pandemics, cyberattacks, or government/regulatory orders.
              </p>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                These Terms and any dispute or claim arising out of or in connection with them shall be governed by and construed strictly in accordance with the <strong style={{ color: 'var(--lp-ink)' }}>laws of India</strong>, without regard to conflict-of-law principles. Before initiating formal litigation, the parties agree to attempt good-faith amicable resolution via written notice to our Grievance channel for at least 15 days. Subject to applicable law, the competent courts in India shall have exclusive jurisdiction over all disputes. If any clause is held unenforceable, the remaining provisions remain valid in full force.
              </p>
            </section>

            <section id="grievance">
              <h2 className="lp-h3 lp-display">18. Grievance Officer, Takedown &amp; Periodic Updates</h2>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                Questions, legal notices, copyright/impersonation takedown requests, and formal grievances may be sent to:
              </p>
              <ul style={{ marginTop: 10, paddingLeft: 20, color: 'var(--lp-muted)', display: 'grid', gap: 6 }}>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Grievance &amp; Compliance Officer:</strong> ApplyJobs (India) —{' '}
                  <a href="mailto:contact@codespirit.in" style={{ textDecoration: 'underline', color: 'var(--lp-ink)' }}>
                    contact@codespirit.in
                  </a>
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Support Email &amp; Form:</strong>{' '}
                  <a href="mailto:contact@codespirit.in" style={{ textDecoration: 'underline', color: 'var(--lp-ink)' }}>
                    contact@codespirit.in
                  </a>{' '}
                  |{' '}
                  <Link href="/#feedback" style={{ textDecoration: 'underline', color: 'var(--lp-ink)' }}>
                    Submit Support / Grievance Report
                  </Link>
                </li>
                <li>
                  <strong style={{ color: 'var(--lp-ink)' }}>Response SLA:</strong> Acknowledgement within 24 hours; resolution effort within 15 days of receipt.
                </li>
              </ul>
              <p style={{ marginTop: 10, color: 'var(--lp-muted)' }}>
                We may update these Terms periodically to stay aligned with Platform features and Indian legal compliance standards, and we encourage periodic review of this page and our{' '}
                <Link href="/privacy" style={{ textDecoration: 'underline', color: 'var(--lp-ink)' }}>
                  Privacy Policy
                </Link>
                . Continued use after updated Terms take effect constitutes binding acceptance.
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
