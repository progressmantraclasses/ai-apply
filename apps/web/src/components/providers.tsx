'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { I18nProvider } from '@/lib/i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { UserSettingsDto, UserSummary } from '@applypilot/shared-types';
import { apiFetch, clearStoredTokens, getStoredTokens, setStoredTokens } from '@/lib/api';
import { syncTokensToExtension } from '@/lib/extension-bridge';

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
      void syncTokensToExtension();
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

  useEffect(() => {
    if (!user) return;
    const sync = () => {
      void syncTokensToExtension();
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const msg = event.data as { source?: string; type?: string } | null;
      if (msg?.source === 'APPLYPILOT_EXTENSION' && msg.type === 'BRIDGE_READY') {
        sync();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') sync();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'applypilot_access_token' && event.newValue) sync();
    };
    window.addEventListener('message', onMessage);
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('storage', onStorage);
    sync();
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('storage', onStorage);
    };
  }, [user]);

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
    void syncTokensToExtension();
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
