'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  DownloadCloud,
  Filter,
  Globe,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import { ADMIN_SYNC_ATS_PLATFORMS, CURATED_ATS_BOARD_TOKENS } from '@applypilot/config';
import { adminFetch } from '@/lib/admin-api';
import { ActionButton, Panel, StatusPill } from './ui';

interface BulkSyncResponse {
  platform: string;
  boardsScanned: number;
  boardsSucceeded: number;
  fetchedTotal: number;
  matchedCount: number;
  syncedCount: number;
  boardBreakdown: Array<{
    platform: string;
    token: string;
    company: string;
    fetched: number;
    matched: number;
  }>;
}

const BULK_PLATFORMS = [
  { id: 'GREENHOUSE', label: 'Greenhouse (All Curated Company Boards)' },
  { id: 'LEVER', label: 'Lever (All Curated Company Boards)' },
  { id: 'ASHBY', label: 'Ashby (All Curated Company Boards)' },
  { id: 'SMARTRECRUITERS', label: 'SmartRecruiters (All Curated Boards)' },
  { id: 'WORKABLE', label: 'Workable (Curated Boards)' },
  { id: 'ALL_TOKEN_ATS', label: 'All Curated Token ATS Platforms Combined' },
];

export function AdminAtsSyncPanel({ onSynced }: { onSynced?: () => void }) {
  // Mode 1: Bulk sync WITHOUT needing a link
  const [bulkPlatform, setBulkPlatform] = useState('GREENHOUSE');
  const [keyword, setKeyword] = useState('');
  const [location, setLocation] = useState('');
  const [employmentType, setEmploymentType] = useState<'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT'>('ALL');
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [minSalary, setMinSalary] = useState('');
  const [maxJobs, setMaxJobs] = useState('150');
  const [customTokens, setCustomTokens] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkSyncResponse | null>(null);

  // Mode 2: Single board token or career URL sync
  const [syncPlatform, setSyncPlatform] = useState(ADMIN_SYNC_ATS_PLATFORMS[0].platform);
  const [syncToken, setSyncToken] = useState('');
  const [syncUrl, setSyncUrl] = useState('');
  const [syncCompany, setSyncCompany] = useState('');
  const [singleBusy, setSingleBusy] = useState(false);

  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const selectedSingleMeta =
    ADMIN_SYNC_ATS_PLATFORMS.find((p) => p.platform === syncPlatform) ?? ADMIN_SYNC_ATS_PLATFORMS[0];

  const curatedList =
    bulkPlatform === 'ALL_TOKEN_ATS'
      ? Object.values(CURATED_ATS_BOARD_TOKENS).flat()
      : CURATED_ATS_BOARD_TOKENS[bulkPlatform] || [];

  const handleBulkSync = async (e: React.FormEvent) => {
    e.preventDefault();
    setBulkBusy(true);
    setNotice(null);
    setBulkResult(null);
    try {
      const parsedTokens = customTokens
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      const res = await adminFetch<BulkSyncResponse>('/admin/jobs/bulk-sync', {
        method: 'POST',
        body: JSON.stringify({
          platform: bulkPlatform,
          ...(parsedTokens.length > 0 ? { boardTokens: parsedTokens } : {}),
          ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
          ...(location.trim() ? { location: location.trim() } : {}),
          remoteOnly,
          employmentType,
          ...(minSalary.trim() ? { minSalary: Number(minSalary.trim()) } : {}),
          maxJobs: Number(maxJobs || 150),
        }),
      });
      setBulkResult(res);
      setNotice({
        tone: 'success',
        text: `Bulk synced ${res.syncedCount} matching job(s) from ${res.boardsSucceeded}/${res.boardsScanned} ${res.platform} boards (${res.fetchedTotal} scanned).`,
      });
      onSynced?.();
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Bulk ATS sync failed.',
      });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleSingleSync = async (e: React.FormEvent) => {
    e.preventDefault();
    setSingleBusy(true);
    setNotice(null);
    try {
      const res = await adminFetch<{ platform: string; syncedCount: number }>('/admin/jobs/sync', {
        method: 'POST',
        body: JSON.stringify({
          platform: syncPlatform,
          ...(syncToken.trim() ? { boardToken: syncToken.trim() } : {}),
          ...(syncUrl.trim() ? { careerUrl: syncUrl.trim() } : {}),
          ...(syncCompany.trim() ? { companyName: syncCompany.trim() } : {}),
        }),
      });
      setSyncToken('');
      setSyncUrl('');
      setNotice({
        tone: 'success',
        text: `Synced ${res.syncedCount} job(s) from ${res.platform}.`,
      });
      onSynced?.();
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Single ATS sync failed.',
      });
    } finally {
      setSingleBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {notice && (
        <div
          className={
            notice.tone === 'success'
              ? 'rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300 flex items-center gap-2'
              : 'rounded-md border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300 flex items-center gap-2'
          }
        >
          {notice.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Mode 1: Bulk Filtered Sync WITHOUT Link */}
      <Panel className="p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-medium text-white">
              <Filter className="h-4 w-4 text-emerald-400" />
              Bulk ATS Sync Without Link (With Filters)
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Select an ATS software (like Greenhouse) and sync all matching jobs in one click using filters — no manual link needed.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <StatusPill tone="info">{curatedList.length} built-in boards ready</StatusPill>
            <StatusPill tone="danger">Internshala Excluded</StatusPill>
          </div>
        </div>

        <form onSubmit={handleBulkSync} className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Target ATS Platform
              </label>
              <select
                value={bulkPlatform}
                onChange={(e) => setBulkPlatform(e.target.value)}
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
              >
                {BULK_PLATFORMS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Keywords / Roles (comma-separated, optional)
              </label>
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="e.g. Software Engineer, Backend, Intern, React"
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Location Filter (comma-separated, optional)
              </label>
              <input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. India, Bengaluru, Remote"
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
              />
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Employment Type
              </label>
              <select
                value={employmentType}
                onChange={(e) =>
                  setEmploymentType(
                    e.target.value as 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT',
                  )
                }
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
              >
                <option value="ALL">All Types (Intern + Full-time)</option>
                <option value="INTERNSHIP">Internships Only</option>
                <option value="FULL_TIME">Full-Time Roles Only</option>
                <option value="CONTRACT">Contract Roles Only</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Min Salary / Stipend (optional)
              </label>
              <input
                type="number"
                min={0}
                value={minSalary}
                onChange={(e) => setMinSalary(e.target.value)}
                placeholder="e.g. 20000"
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Max Jobs to Import
              </label>
              <select
                value={maxJobs}
                onChange={(e) => setMaxJobs(e.target.value)}
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
              >
                <option value="50">Up to 50 jobs</option>
                <option value="150">Up to 150 jobs</option>
                <option value="300">Up to 300 jobs</option>
                <option value="500">Up to 500 jobs</option>
              </select>
            </div>

            <div className="flex items-end pb-1.5">
              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={remoteOnly}
                  onChange={(e) => setRemoteOnly(e.target.checked)}
                  className="h-4 w-4 accent-zinc-200"
                />
                Remote Only Roles
              </label>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3 items-end">
            <div className="md:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Optional Custom Board Tokens (leave empty to scan all {curatedList.length} built-in {bulkPlatform} boards automatically)
              </label>
              <input
                value={customTokens}
                onChange={(e) => setCustomTokens(e.target.value)}
                placeholder={
                  curatedList
                    .slice(0, 5)
                    .map((b) => b.token)
                    .join(', ') || 'e.g. razorpay, stripe, groww'
                }
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
              />
            </div>
            <ActionButton type="submit" variant="primary" size="md" disabled={bulkBusy} className="w-full h-9">
              <Layers className="h-3.5 w-3.5" />
              {bulkBusy ? 'Scanning & Syncing Boards...' : 'Bulk Sync Matching Jobs'}
            </ActionButton>
          </div>
        </form>

        {bulkResult && (
          <div className="rounded-md border border-zinc-800 bg-zinc-950/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <span className="text-zinc-300">
                Boards Scanned: <strong className="text-white">{bulkResult.boardsSucceeded}/{bulkResult.boardsScanned}</strong>
              </span>
              <span className="text-zinc-300">
                Total Fetched: <strong className="text-white">{bulkResult.fetchedTotal}</strong>
              </span>
              <span className="text-zinc-300">
                Matched Filters: <strong className="text-emerald-400">{bulkResult.matchedCount}</strong>
              </span>
              <span className="text-zinc-300">
                Saved to Job Board: <strong className="text-sky-300">{bulkResult.syncedCount}</strong>
              </span>
            </div>

            {bulkResult.boardBreakdown.length > 0 && (
              <div className="max-h-56 overflow-y-auto rounded border border-zinc-800/80">
                <table className="w-full text-left text-[11px]">
                  <thead className="border-b border-zinc-800 bg-zinc-900/70 text-zinc-400">
                    <tr>
                      <th className="px-3 py-2">ATS</th>
                      <th className="px-3 py-2">Company / Token</th>
                      <th className="px-3 py-2">Fetched</th>
                      <th className="px-3 py-2">Matched & Synced</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60">
                    {bulkResult.boardBreakdown.map((b) => (
                      <tr key={`${b.platform}-${b.token}`}>
                        <td className="px-3 py-1.5 text-zinc-400">{b.platform}</td>
                        <td className="px-3 py-1.5 text-zinc-200 font-medium">
                          {b.company} <span className="text-zinc-500">({b.token})</span>
                        </td>
                        <td className="px-3 py-1.5 tabular-nums text-zinc-400">{b.fetched}</td>
                        <td className="px-3 py-1.5 tabular-nums text-emerald-400">{b.matched}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Panel>

      {/* Mode 2: Specific Board Token or Career URL Sync (All 24 ATS Platforms) */}
      <Panel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-medium text-white">
              <Globe className="h-4 w-4 text-zinc-400" />
              Single Board Token or Career URL Sync
            </h2>
            <p className="text-xs text-zinc-500">
              Sync a specific company board or career page across 24 supported ATS platforms (Workday, LinkedIn, Naukri, Unstop, Superset, Zoho Recruit, Keka, Darwinbox, Greenhouse, Lever, Ashby, etc.). Internshala excluded.
            </p>
          </div>
          <StatusPill tone="neutral">{ADMIN_SYNC_ATS_PLATFORMS.length} Platforms</StatusPill>
        </div>

        <form onSubmit={handleSingleSync} className="grid gap-3 md:grid-cols-4">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-zinc-400">ATS Software</label>
            <select
              value={syncPlatform}
              onChange={(e) => setSyncPlatform(e.target.value)}
              className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
            >
              {ADMIN_SYNC_ATS_PLATFORMS.map((p) => (
                <option key={p.platform} value={p.platform}>
                  {p.name} ({p.syncMode === 'BOARD_TOKEN' ? 'Token API' : 'Career URL'})
                </option>
              ))}
            </select>
          </div>

          {selectedSingleMeta.syncMode === 'BOARD_TOKEN' ? (
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">Board Token *</label>
              <input
                required={!syncUrl.trim()}
                value={syncToken}
                onChange={(e) => setSyncToken(e.target.value)}
                placeholder={selectedSingleMeta.placeholder}
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
              />
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">Career / Job URL *</label>
              <input
                type="url"
                required
                value={syncUrl}
                onChange={(e) => setSyncUrl(e.target.value)}
                placeholder={selectedSingleMeta.placeholder}
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-[11px] font-medium text-zinc-400">
              Company Override (optional)
            </label>
            <input
              value={syncCompany}
              onChange={(e) => setSyncCompany(e.target.value)}
              placeholder="e.g. Razorpay"
              className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
            />
          </div>

          <div className="flex items-end">
            <ActionButton type="submit" variant="secondary" size="md" disabled={singleBusy} className="w-full">
              <DownloadCloud className="h-3.5 w-3.5" />
              {singleBusy ? 'Syncing...' : `Sync ${selectedSingleMeta.name}`}
            </ActionButton>
          </div>
        </form>
      </Panel>
    </div>
  );
}
