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
        <svg width="180" height="180" viewBox="0 0 128 128" fill="none">
          <path
            d="M46 43H59V76C59 89 51 96 37.5 96C32.4 96 27.9 94.9 24.4 92.9L28.8 81.8C31 83.1 33.4 83.8 36.1 83.8C42.6 83.8 46 80.6 46 74V43Z"
            fill="#ffffff"
          />
          <path
            d="M98.8 53.2C94.9 50.6 90.5 49.3 85.8 49.3C79.8 49.3 76.4 51.5 76.4 55.1C76.4 58.7 79.4 60.3 86.4 62.1C96.7 64.7 103.5 69.2 103.5 79.6C103.5 90.5 94.7 96 80.7 96C72.6 96 65.7 94.1 60.5 90.6L65.8 80.2C70.3 83.3 75.5 85 81.1 85C87.4 85 90.8 82.6 90.8 79.2C90.8 75.5 87.9 73.7 80.3 71.8C70.4 69.3 63.8 64.6 63.8 55.3C63.8 45.2 72.2 38.5 86 38.5C92.8 38.5 98.5 40.2 103.2 43.1L98.8 53.2Z"
            fill="#ffffff"
          />
          <path
            d="M96 13L98.8 20.2L106 23L98.8 25.8L96 33L93.2 25.8L86 23L93.2 20.2Z"
            fill="#f59e0b"
          />
        </svg>
      </div>
    ),
    { ...size },
  );
}
