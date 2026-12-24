import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'JobSpirit — Free Auto Apply & AI Job Application Assistant',
    short_name: 'JobSpirit',
    description:
      'Discover roles, tailor your resume honestly with ATS score estimates, autofill application forms in Chrome, and craft grounded recruiter outreach.',
    start_url: '/',
    display: 'standalone',
    background_color: '#0a0a0a',
    theme_color: '#0a0a0a',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
    ],
  };
}
