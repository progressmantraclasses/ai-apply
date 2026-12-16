import type { Metadata } from 'next';
import Script from 'next/script';
import { Providers } from '@/components/providers';
import './globals.css';

export const metadata: Metadata = {
  title: 'ApplyPilot: tailored resumes, autofilled applications, one job search',
  description:
    'ApplyPilot finds jobs, tailors your resume to each one, and fills application forms in your own Chrome. It writes only what is true about you, and you press submit.',
  openGraph: {
    title: 'ApplyPilot: stop retyping yourself into every application',
    description: 'Find jobs, tailor your resume, fill applications and write recruiter messages from your real experience.',
    type: 'website',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased">
        <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive" />
        <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="afterInteractive" />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
