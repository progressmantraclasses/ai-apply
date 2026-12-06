'use client';

import React, { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, Eye, EyeOff, KeyRound, ShieldCheck, Trash2, XCircle } from 'lucide-react';
import type { AiKeySummaryDto } from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { useAuth, useTheme } from '@/components/providers';
import { Badge, Button, Card } from '@/components/ui';
import { apiFetch } from '@/lib/api';

type ProviderId = 'gemini' | 'groq' | 'nvidia' | 'openai';

interface ProviderSpec {
  id: ProviderId;
  name: string;
  subtitle: string;
  keyPlaceholder: string;
  defaultModel: string;
  supportsBaseUrl?: boolean;
}

const PROVIDERS: ProviderSpec[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    subtitle: 'Used for form mapping, custom answers & dropdown semantic matching',
    keyPlaceholder: 'AIzaSy...',
    defaultModel: 'gemini-2.5-flash',
  },
  {
    id: 'groq',
    name: 'Groq Cloud',
    subtitle: 'Ultra-fast inference (Llama / GPT-OSS) for answers & fallback',
    keyPlaceholder: 'gsk_...',
    defaultModel: 'llama-3.3-70b-versatile',
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    subtitle: 'Hosted NIM endpoint (integrate.api.nvidia.com)',
    keyPlaceholder: 'nvapi-...',
    defaultModel: 'meta/llama-3.1-70b-instruct',
  },
  {
    id: 'openai',
    name: 'OpenAI / OpenRouter / Custom',
    subtitle: 'Works with OpenAI, OpenRouter, DeepSeek, Together, or Ollama URLs',
    keyPlaceholder: 'sk-...',
    defaultModel: 'gpt-4o-mini',
    supportsBaseUrl: true,
  },
];

export default function SettingsPage() {
  return (
    <AppGate>
      <SettingsContent />
    </AppGate>
  );
}

function SettingsContent() {
  const { user, settings, refreshUser } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const summary: AiKeySummaryDto | undefined = settings?.preferences?.aiKeySummary;

  const [aiProvider, setAiProvider] = useState(settings?.aiProvider ?? 'auto');
  const [usePersonalKeysOnly, setUsePersonalKeysOnly] = useState<boolean>(
    Boolean(summary?.usePersonalKeysOnly),
  );

  const [keyInputs, setKeyInputs] = useState<Record<ProviderId, string>>({
    gemini: '',
    groq: '',
    nvidia: '',
    openai: '',
  });
  const [modelInputs, setModelInputs] = useState<Record<ProviderId, string>>({
    gemini: summary?.geminiModel ?? '',
    groq: summary?.groqModel ?? '',
    nvidia: summary?.nvidiaModel ?? '',
    openai: summary?.openaiModel ?? '',
  });
  const [openaiBaseUrl, setOpenaiBaseUrl] = useState<string>(
    summary?.openaiBaseUrl ?? 'https://api.openai.com/v1',
  );
  const [revealed, setRevealed] = useState<Record<ProviderId, boolean>>({
    gemini: false,
    groq: false,
    nvidia: false,
    openai: false,
  });
  const [testResults, setTestResults] = useState<
    Partial<Record<ProviderId, { ok: boolean; text: string }>>
  >({});
  const [testingId, setTestingId] = useState<ProviderId | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (settings) {
      setAiProvider(settings.aiProvider);
      const nextSummary = settings.preferences?.aiKeySummary;
      if (nextSummary) {
        setUsePersonalKeysOnly(Boolean(nextSummary.usePersonalKeysOnly));
        setModelInputs({
          gemini: nextSummary.geminiModel ?? '',
          groq: nextSummary.groqModel ?? '',
          nvidia: nextSummary.nvidiaModel ?? '',
          openai: nextSummary.openaiModel ?? '',
        });
        setOpenaiBaseUrl(nextSummary.openaiBaseUrl ?? 'https://api.openai.com/v1');
      }
    }
  }, [settings]);

  const mutation = useMutation({
    mutationFn: () => {
      const aiKeys: Record<string, string | boolean | null> = {
        usePersonalKeysOnly,
        geminiModel: modelInputs.gemini.trim() || null,
        groqModel: modelInputs.groq.trim() || null,
        nvidiaModel: modelInputs.nvidia.trim() || null,
        openaiModel: modelInputs.openai.trim() || null,
        openaiBaseUrl: openaiBaseUrl.trim() || null,
      };
      if (keyInputs.gemini.trim()) aiKeys.geminiApiKey = keyInputs.gemini.trim();
      if (keyInputs.groq.trim()) aiKeys.groqApiKey = keyInputs.groq.trim();
      if (keyInputs.nvidia.trim()) aiKeys.nvidiaApiKey = keyInputs.nvidia.trim();
      if (keyInputs.openai.trim()) aiKeys.openaiApiKey = keyInputs.openai.trim();

      return apiFetch('/settings', {
        method: 'PATCH',
        body: JSON.stringify({ aiProvider, aiKeys }),
      });
    },
    onSuccess: async () => {
      setKeyInputs({ gemini: '', groq: '', nvidia: '', openai: '' });
      await refreshUser();
      setStatusMsg('AI keys & preferences saved securely (encrypted per user).');
    },
    onError: (err) => {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to save settings');
    },
  });

  const removeKey = async (providerId: ProviderId) => {
    const fieldMap: Record<ProviderId, string> = {
      gemini: 'geminiApiKey',
      groq: 'groqApiKey',
      nvidia: 'nvidiaApiKey',
      openai: 'openaiApiKey',
    };
    await apiFetch('/settings', {
      method: 'PATCH',
      body: JSON.stringify({ aiKeys: { [fieldMap[providerId]]: null } }),
    });
    setKeyInputs((prev) => ({ ...prev, [providerId]: '' }));
    setTestResults((prev) => ({ ...prev, [providerId]: undefined }));
    await refreshUser();
    setStatusMsg(`Disconnected ${providerId.toUpperCase()} API key.`);
  };

  const testProvider = async (providerId: ProviderId) => {
    setTestingId(providerId);
    setTestResults((prev) => ({ ...prev, [providerId]: undefined }));
    try {
      const res = await apiFetch<{
        ok: boolean;
        provider: string;
        model: string;
        latencyMs?: number;
        error?: string;
      }>('/ai/test-key', {
        method: 'POST',
        body: JSON.stringify({
          provider: providerId,
          apiKey: keyInputs[providerId].trim() || undefined,
          model: modelInputs[providerId].trim() || undefined,
          baseUrl: providerId === 'openai' ? openaiBaseUrl.trim() || undefined : undefined,
        }),
      });
      setTestResults((prev) => ({
        ...prev,
        [providerId]: res.ok
          ? { ok: true, text: `Connected (${res.model} • ${res.latencyMs ?? 0}ms)` }
          : { ok: false, text: res.error || 'Key check failed' },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [providerId]: { ok: false, text: err instanceof Error ? err.message : 'Test failed' },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const connectedStatus = (id: ProviderId): { connected: boolean; masked?: string } => {
    if (!summary) return { connected: false };
    if (id === 'gemini') return { connected: summary.hasGeminiKey, masked: summary.geminiMasked };
    if (id === 'groq') return { connected: summary.hasGroqKey, masked: summary.groqMasked };
    if (id === 'nvidia') return { connected: summary.hasNvidiaKey, masked: summary.nvidiaMasked };
    return { connected: summary.hasOpenaiKey, masked: summary.openaiMasked };
  };

  const connectedCount = PROVIDERS.filter((p) => connectedStatus(p.id).connected).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">AI Keys & Settings</h1>
          <p className="text-sm text-muted-foreground">
            Connect your own AI API keys per account for form filling, dropdown resolution, job matching, and custom answers.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={connectedCount > 0 ? 'green' : 'amber'}>
            <KeyRound className="mr-1 h-3.5 w-3.5 inline" />
            {connectedCount} Personal Key{connectedCount === 1 ? '' : 's'} Connected
          </Badge>
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-lg border border-border bg-card px-4 py-2.5 text-sm">{statusMsg}</div>
      )}

      <Card className="p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
          <div>
            <p className="text-xs font-medium text-muted-foreground">Signed-in Account</p>
            <p className="text-sm font-medium mt-0.5">{user?.email}</p>
          </div>
          <Button variant="outline" size="sm" onClick={toggleTheme}>
            Theme: {theme === 'dark' ? 'Dark' : 'Light'}
          </Button>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground">Primary AI Provider Mode</label>
            <select
              value={aiProvider}
              onChange={(e) => setAiProvider(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
            >
              <option value="auto">Auto Chain (Your Custom Keys First → Fallback)</option>
              <option value="gemini">Google Gemini</option>
              <option value="groq">Groq Cloud</option>
              <option value="nvidia">NVIDIA NIM</option>
              <option value="openai">OpenAI / OpenRouter / Custom</option>
              <option value="mock">Local Offline Heuristic (No API calls)</option>
            </select>
          </div>

          <label className="flex items-start gap-3 rounded-lg border border-border p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={usePersonalKeysOnly}
              onChange={(e) => setUsePersonalKeysOnly(e.target.checked)}
              className="mt-1 h-4 w-4"
            />
            <div>
              <p className="text-sm font-medium flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-primary" />
                Use Personal API Keys Only
              </p>
              <p className="text-xs text-muted-foreground">
                When enabled, ApplyPilot only calls providers where you saved your own API key (never falls back to shared server keys).
              </p>
            </div>
          </label>
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {PROVIDERS.map((spec) => {
          const st = connectedStatus(spec.id);
          const test = testResults[spec.id];
          return (
            <Card key={spec.id} className="p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-semibold text-base">{spec.name}</h2>
                  <p className="text-xs text-muted-foreground">{spec.subtitle}</p>
                </div>
                <Badge tone={st.connected ? 'green' : 'neutral'}>
                  {st.connected ? `Connected (${st.masked})` : 'Not connected'}
                </Badge>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">
                  API Key {st.connected ? '(leave blank to keep saved key)' : ''}
                </label>
                <div className="flex gap-2">
                  <input
                    type={revealed[spec.id] ? 'text' : 'password'}
                    value={keyInputs[spec.id]}
                    onChange={(e) =>
                      setKeyInputs((prev) => ({ ...prev, [spec.id]: e.target.value }))
                    }
                    placeholder={st.connected ? `Saved: ${st.masked} — paste new key to replace` : spec.keyPlaceholder}
                    className="h-9 flex-1 rounded-lg border border-border bg-background px-3 text-xs"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setRevealed((prev) => ({ ...prev, [spec.id]: !prev[spec.id] }))
                    }
                    aria-label="Toggle API key visibility"
                  >
                    {revealed[spec.id] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </Button>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">Model (Optional)</label>
                  <input
                    type="text"
                    value={modelInputs[spec.id]}
                    onChange={(e) =>
                      setModelInputs((prev) => ({ ...prev, [spec.id]: e.target.value }))
                    }
                    placeholder={spec.defaultModel}
                    className="h-9 w-full rounded-lg border border-border bg-background px-3 text-xs"
                  />
                </div>
                {spec.supportsBaseUrl && (
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">Base URL</label>
                    <input
                      type="text"
                      value={openaiBaseUrl}
                      onChange={(e) => setOpenaiBaseUrl(e.target.value)}
                      placeholder="https://api.openai.com/v1"
                      className="h-9 w-full rounded-lg border border-border bg-background px-3 text-xs"
                    />
                  </div>
                )}
              </div>

              {test && (
                <div
                  className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs ${
                    test.ok
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'bg-destructive/10 text-destructive'
                  }`}
                >
                  {test.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <XCircle className="h-3.5 w-3.5 shrink-0" />}
                  <span className="truncate">{test.text}</span>
                </div>
              )}

              <div className="flex items-center justify-between pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={testingId === spec.id || (!keyInputs[spec.id].trim() && !st.connected)}
                  onClick={() => testProvider(spec.id)}
                >
                  {testingId === spec.id ? 'Testing...' : 'Test Connection'}
                </Button>
                {st.connected && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => removeKey(spec.id)}
                  >
                    <Trash2 className="mr-1 h-3.5 w-3.5" />
                    Remove
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <div className="flex items-center gap-3">
        <Button onClick={() => mutation.mutate()} disabled={mutation.isPending}>
          {mutation.isPending ? 'Saving...' : 'Save AI Keys & Settings'}
        </Button>
      </div>
    </div>
  );
}
