'use client';

import React, { useState } from 'react';
import type { AuthTokensResponse } from '@applypilot/shared-types';
import { apiFetch, ApiError } from '@/lib/api';
import { useAuth } from './providers';
import { Button, Card, Input } from './ui';

export function AuthScreen() {
  const { setSession } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const endpoint = mode === 'login' ? '/auth/login' : '/auth/register';
      const body = mode === 'login' ? { email, password } : { email, password, fullName: fullName || undefined };
      const res = await apiFetch<AuthTokensResponse>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
        skipAuth: true,
      });
      setSession(res.accessToken, res.refreshToken, res.user, res.settings);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md p-6 space-y-6">
        <div className="space-y-1 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground font-bold">
            AP
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">ApplyPilot</h1>
          <p className="text-sm text-muted-foreground">
            {mode === 'login'
              ? 'Sign in to manage your job discovery and application workflow'
              : 'Create your ApplyPilot account'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Full Name</label>
              <Input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Alex Rivera"
              />
            </div>
          )}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Email</label>
            <Input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="demo@applypilot.local"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Password</label>
            <Input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-400">
              {error}
            </div>
          )}

          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
          </Button>
        </form>

        <div className="text-center text-xs text-muted-foreground space-y-2">
          <button
            type="button"
            className="text-primary hover:underline"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError(null);
            }}
          >
            {mode === 'login' ? "Don't have an account? Register" : 'Already have an account? Sign in'}
          </button>
          <p className="text-[11px]">
            Local seed demo: <code className="rounded bg-muted px-1">demo@applypilot.local</code> /{' '}
            <code className="rounded bg-muted px-1">DemoPass123!</code>
          </p>
        </div>
      </Card>
    </div>
  );
}
