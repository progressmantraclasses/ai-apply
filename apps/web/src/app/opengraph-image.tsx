import { ImageResponse } from 'next/og';

export const runtime = 'nodejs';
export const alt = 'ApplyPilot — AI Job Application Autofill & Truthful Resume Tailor';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#000000',
          color: '#ffffff',
          padding: '64px',
          fontFamily: 'system-ui, sans-serif',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: 12,
              backgroundColor: '#ffffff',
              color: '#000000',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 22,
              fontWeight: 800,
            }}
          >
            AP
          </div>
          <span style={{ fontSize: 30, fontWeight: 700, letterSpacing: '-0.03em' }}>ApplyPilot</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 960 }}>
          <div style={{ fontSize: 60, fontWeight: 700, lineHeight: 1.08, letterSpacing: '-0.04em' }}>
            Stop retyping yourself into every job application.
          </div>
          <div style={{ fontSize: 26, color: '#d4d4d8', lineHeight: 1.4 }}>
            Tailors your resume truthfully, fills 55+ career sites in your Chrome, writes recruiter outreach &amp; checks emails.
          </div>
        </div>

        <div style={{ display: 'flex', gap: 16, fontSize: 20, color: '#d4d4d8' }}>
          <span style={{ border: '1px solid #3f3f46', borderRadius: 999, padding: '8px 18px' }}>
            Free Daily INR 0 (5 resumes/day)
          </span>
          <span style={{ border: '1px solid #3f3f46', borderRadius: 999, padding: '8px 18px' }}>
            Student Plan INR 49/mo
          </span>
          <span style={{ border: '1px solid #3f3f46', borderRadius: 999, padding: '8px 18px' }}>
            Greenhouse · Lever · Workday · LinkedIn · Naukri
          </span>
        </div>
      </div>
    ),
    { ...size },
  );
}
