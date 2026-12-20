'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { I18nProvider } from '@/lib/i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { UserSettingsDto, UserSummary } from '@applypilot/shared-types';
import { apiFetch, clearStoredTokens, getStoredTokens, setStoredTokens } from '@/lib/api';

interface AuthContextValue {
  user: UserSummary | null;
  settings: UserSettingsDto | null;
  isLoading: boolean;
  setSession: (accessToken: string, refreshToken: string, user: UserSummary, settings?: UserSettingsDto) => void;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface ThemeContextValue {
  theme: 'light' | 'dark';
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'light',
  toggleTheme: () => undefined,
});

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  const [user, setUser] = useState<UserSummary | null>(null);
  const [settings, setSettings] = useState<UserSettingsDto | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const savedTheme = localStorage.getItem('applypilot_theme');
    if (savedTheme === 'dark') {
      setTheme('dark');
      document.documentElement.classList.add('dark');
    }
  }, []);

  const toggleTheme = () => {
    setTheme((prev) => {
      const next = prev === 'light' ? 'dark' : 'light';
      localStorage.setItem('applypilot_theme', next);
      document.documentElement.classList.toggle('dark', next === 'dark');
      return next;
    });
  };

  const refreshUser = async () => {
    const { accessToken } = getStoredTokens();
    if (!accessToken) {
      setUser(null);
      setIsLoading(false);
      return;
    }
    try {
      const me = await apiFetch<UserSummary & { settings?: UserSettingsDto }>('/auth/me');
      setUser(me);
      if (me.settings) setSettings(me.settings);
    } catch {
      clearStoredTokens();
      setUser(null);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void refreshUser();
  }, []);

  const setSession = (
    accessToken: string,
    refreshToken: string,
    nextUser: UserSummary,
    nextSettings?: UserSettingsDto,
  ) => {
    setStoredTokens(accessToken, refreshToken);
    setUser(nextUser);
    if (nextSettings) setSettings(nextSettings);
    setIsLoading(false);
  };

  const logout = async () => {
    const { refreshToken } = getStoredTokens();
    await apiFetch('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }).catch(() => undefined);
    clearStoredTokens();
    setUser(null);
    setSettings(null);
    queryClient.clear();
  };

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeContext.Provider value={{ theme, toggleTheme }}>
        <AuthContext.Provider value={{ user, settings, isLoading, setSession, logout, refreshUser }}>
          <I18nProvider>{children}</I18nProvider>
        </AuthContext.Provider>
      </ThemeContext.Provider>
    </QueryClientProvider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within Providers');
  return ctx;
}

export function useTheme() {
  return useContext(ThemeContext);
}
