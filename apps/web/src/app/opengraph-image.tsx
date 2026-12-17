import { ImageResponse } from 'next/og';

export const runtime = 'nodejs';
export const alt = 'ApplyJobs — Free Auto Apply & AI Job Application Assistant';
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
              width: 52,
              height: 52,
              borderRadius: 14,
              backgroundColor: '#ffffff',
              color: '#000000',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 22,
              fontWeight: 800,
              position: 'relative',
            }}
          >
            AJ
          </div>
          <span style={{ fontSize: 32, fontWeight: 700, letterSpacing: '-0.03em' }}>ApplyJobs</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 960 }}>
          <div style={{ fontSize: 58, fontWeight: 700, lineHeight: 1.08, letterSpacing: '-0.04em' }}>
            Free auto apply &amp; tailored resumes in your own Chrome.
          </div>
          <div style={{ fontSize: 25, color: '#d4d4d8', lineHeight: 1.4 }}>
            Free apply jobs daily across 1000+ company career sites (Greenhouse, Workday, LinkedIn, Naukri, Internshala) with truthful ATS resumes.
          </div>
        </div>

        <div style={{ display: 'flex', gap: 14, fontSize: 19, color: '#d4d4d8' }}>
          <span style={{ border: '1px solid #3f3f46', borderRadius: 999, padding: '8px 18px' }}>
            Free Auto Apply Daily (INR 0)
          </span>
          <span style={{ border: '1px solid #3f3f46', borderRadius: 999, padding: '8px 18px' }}>
            Student Plan INR 49/mo
          </span>
          <span style={{ border: '1px solid #3f3f46', borderRadius: 999, padding: '8px 18px' }}>
            1000+ Companies &amp; 12+ Startup Boards
          </span>
        </div>
      </div>
    ),
    { ...size },
  );
}
