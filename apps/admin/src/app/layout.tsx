import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'JobSpirit Admin — God View Console',
  description: 'Isolated JobSpirit Administrator God View telemetry, user access, and revenue portal.',
};

export default function AdminRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased bg-slate-950 text-slate-100">{children}</body>
    </html>
  );
}
