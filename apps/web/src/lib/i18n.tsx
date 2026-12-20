'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export type Lang = 'en' | 'hi';

/** Hinglish labels (Hindi in Roman script) for navigation and the main actions. Missing keys fall back to English. */
const HI: Record<string, string> = {
  Dashboard: 'Dashboard',
  'Job Board': 'Job Board',
  'Discover Jobs': 'Jobs Khojo',
  'Startup & VC Boards': 'Startup aur VC Boards',
  'Recommended Jobs': 'Aapke Liye Jobs',
  'Auto-Apply Queue': 'Auto-Apply Queue',
  Applications: 'Applications',
  Insights: 'Insights aur Progress',
  'Alerts & Rules': 'Alerts aur Rules',
  'Recruiter Outreach': 'Recruiter Outreach',
  'Email Validator & Finder': 'Email Checker aur Finder',
  Resumes: 'Resume',
  'Cover Letters': 'Cover Letter',
  'Candidate Profile': 'Meri Profile',
  'Automation Settings': 'Automation Settings',
  Integrations: 'Integrations',
  'Pricing & Plans': 'Plans aur Price',
  'AI Keys & Settings': 'AI Keys aur Settings',
  'Sign out': 'Sign out',
  'Profile strength': 'Profile ki taakat',
  'Next steps': 'Aage kya karein',
};

interface I18n {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (text: string) => string;
}

const Ctx = createContext<I18n>({ lang: 'en', setLang: () => undefined, t: (s) => s });

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>('en');
  useEffect(() => {
    try {
      if (localStorage.getItem('applyjobs_lang') === 'hi') setLangState('hi');
    } catch {
      /* storage may be unavailable */
    }
  }, []);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem('applyjobs_lang', l);
    } catch {
      /* ignore */
    }
  }, []);
  const t = useCallback((text: string) => (lang === 'hi' ? (HI[text] ?? text) : text), [lang]);
  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>;
}

export const useI18n = () => useContext(Ctx);
