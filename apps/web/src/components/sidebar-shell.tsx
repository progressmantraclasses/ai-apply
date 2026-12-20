'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Compass,
  Rocket,
  PenLine,
  Flame,
  Building2,
  Sparkles,
  Briefcase,
  FileText,
  UserCircle,
  ShieldCheck,
  Plug,
  Send,
  MailCheck,
  Settings,
  BarChart3,
  Bell,
  Languages,
  CreditCard,
  Zap,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { useAuth, useTheme } from './providers';
import { useI18n } from '@/lib/i18n';
import { BrandMark } from './brand-logo';
import { Button, cn } from './ui';

const CANDIDATE_NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/job-board', label: 'Job Board', icon: Flame },
  { href: '/discover', label: 'Discover Jobs', icon: Compass },
  { href: '/startup-boards', label: 'Startup & VC Boards', icon: Rocket },
  { href: '/recommended', label: 'Recommended Jobs', icon: Sparkles },
  { href: '/auto-apply', label: 'Auto-Apply Queue', icon: Zap },
  { href: '/applications', label: 'Applications', icon: Briefcase },
  { href: '/insights', label: 'Insights', icon: BarChart3 },
  { href: '/alerts', label: 'Alerts & Rules', icon: Bell },
  { href: '/outreach', label: 'Recruiter Outreach', icon: Send },
  { href: '/email-finder', label: 'Email Validator & Finder', icon: MailCheck },
  { href: '/resumes', label: 'Resumes', icon: FileText },
  { href: '/cover-letters', label: 'Cover Letters', icon: PenLine },
  { href: '/profile', label: 'Candidate Profile', icon: UserCircle },
  { href: '/automation', label: 'Automation Settings', icon: ShieldCheck },
  { href: '/integrations', label: 'Integrations', icon: Plug },
  { href: '/pricing', label: 'Pricing & Plans', icon: CreditCard },
  { href: '/settings', label: 'AI Keys & Settings', icon: Settings },
];

const RECRUITER_NAV_ITEMS = [
  { href: '/recruiter', label: 'Recruiter Portal', icon: Building2 },
  { href: '/job-board', label: 'Live Job Board', icon: Flame },
];

export function SidebarShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { lang, setLang, t } = useI18n();

  return (
    <div className="flex min-h-screen bg-background">
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-border bg-card transition-transform lg:static lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-border px-5">
          <Link href={user?.role === 'RECRUITER' ? '/recruiter' : '/dashboard'} className="flex items-center gap-2 font-semibold tracking-tight">
            <BrandMark size={32} />
            <span>ApplyJobs</span>
          </Link>
          <button className="lg:hidden" onClick={() => setMobileOpen(false)} aria-label="Close navigation">
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 p-3 overflow-y-auto">
          {(user?.role === 'RECRUITER' ? RECRUITER_NAV_ITEMS : CANDIDATE_NAV_ITEMS).map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={cn(
                  'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition',
                  active
                    ? 'bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon className="h-4 w-4" />
                {t(item.label)}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-border p-3 space-y-2">
          <div className="flex items-center justify-between px-2 py-1 text-xs text-muted-foreground">
            <span className="truncate">{user?.email}</span>
            <button
              onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
              className="rounded-md p-1.5 hover:bg-muted text-foreground"
              aria-label={lang === 'en' ? 'Switch to Hinglish' : 'Switch to English'}
              title={lang === 'en' ? 'Hinglish' : 'English'}
            >
              <Languages className="h-4 w-4" />
            </button>
            <button
              onClick={toggleTheme}
              className="rounded-md p-1.5 hover:bg-muted text-foreground"
              aria-label="Toggle color theme"
            >
              {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>
          </div>
          <Button variant="outline" size="sm" className="w-full justify-start" onClick={() => void logout().then(() => router.push('/'))}>
            <LogOut className="h-4 w-4" />
            Sign out
          </Button>
        </div>
      </aside>

      <div className="flex flex-1 flex-col min-w-0">
        <header className="flex h-14 items-center justify-between border-b border-border bg-card px-4 lg:hidden">
          <button onClick={() => setMobileOpen(true)} aria-label="Open navigation">
            <Menu className="h-5 w-5" />
          </button>
          <span className="font-semibold text-sm">ApplyJobs</span>
          <button onClick={toggleTheme} aria-label="Toggle color theme">
            {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          </button>
        </header>
        <main className="flex-1 p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
