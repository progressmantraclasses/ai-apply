import { ImageResponse } from 'next/og';

export const runtime = 'nodejs';
export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

export default function AdminAppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          borderRadius: 38,
          backgroundColor: '#0a0a0a',
          color: '#ffffff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
          fontFamily: 'system-ui, sans-serif',
          fontWeight: 800,
          fontSize: 82,
          letterSpacing: '-0.06em',
        }}
      >
        <span>AJ</span>
        <div
          style={{
            position: 'absolute',
            top: 26,
            right: 26,
            width: 18,
            height: 18,
            borderRadius: 9,
            backgroundColor: '#f59e0b',
          }}
        />
      </div>
    ),
    { ...size },
  );
}
