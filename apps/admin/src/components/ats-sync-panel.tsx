'use client';

import React, { useState } from 'react';
import { safeHref } from '@/lib/safe-url';
import {
  CheckCircle2,
  DownloadCloud,
  ExternalLink,
  Filter,
  Globe,
  Layers,
  Search,
  ShieldAlert,
} from 'lucide-react';
import type { JobDetails } from '@applypilot/shared-types';
import {
  ADMIN_SYNC_ATS_PLATFORMS,
  ADMIN_SYNC_ROLE_PRESETS,
  CURATED_ATS_BOARD_TOKENS,
} from '@applypilot/config';
import { adminFetch } from '@/lib/admin-api';
import { ActionButton, Panel, StatusPill } from './ui';

interface BulkSyncResponse {
  platform: string;
  boardsScanned: number;
  boardsSucceeded: number;
  fetchedTotal: number;
  matchedCount: number;
  syncedCount?: number;
  insertedCount?: number;
  duplicateSkippedCount?: number;
  inBatchDuplicatesRemoved?: number;
  jobs?: JobDetails[];
  boardBreakdown: Array<{
    platform: string;
    token: string;
    company: string;
    fetched: number;
    matched: number;
  }>;
}

const SCRAPE_PLATFORMS = [
  { id: 'ALL_PLATFORMS', label: 'All Live Feeds + ATS Boards Combined' },
  { id: 'ALL_OPEN_FEEDS', label: 'Open Remote Job Boards (Remotive + Arbeitnow + Jobicy)' },
  { id: 'REMOTIVE', label: 'Remotive Live Remote Jobs API' },
  { id: 'ARBEITNOW', label: 'Arbeitnow Live Job Board API' },
  { id: 'JOBICY', label: 'Jobicy Live Remote Jobs API' },
  { id: 'GREENHOUSE', label: 'Greenhouse (Curated Company Boards)' },
  { id: 'LEVER', label: 'Lever (Curated Company Boards)' },
  { id: 'ASHBY', label: 'Ashby (Curated Company Boards)' },
  { id: 'SMARTRECRUITERS', label: 'SmartRecruiters (Curated Boards)' },
  { id: 'WORKABLE', label: 'Workable (Curated Boards)' },
  { id: 'CUSTOM_CAREER_URL', label: 'Scrape Any Career Page / ATS Board URL' },
];

export function AdminAtsSyncPanel({ onSynced }: { onSynced?: () => void }) {
  const [scrapePlatform, setScrapePlatform] = useState('ALL_OPEN_FEEDS');
  const [careerUrlInput, setCareerUrlInput] = useState('');
  const [customTokens, setCustomTokens] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [syncGroupInput, setSyncGroupInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [location, setLocation] = useState('');
  const [employmentType, setEmploymentType] = useState<'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT'>('ALL');
  const [postedWithinDays, setPostedWithinDays] = useState<string>('');
  const [postedAfter, setPostedAfter] = useState<string>('');
  const [postedBefore, setPostedBefore] = useState<string>('');
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [minSalary, setMinSalary] = useState('');
  const [maxJobs, setMaxJobs] = useState('100');

  const [busyMode, setBusyMode] = useState<'preview' | 'sync' | 'save-selected' | 'single' | null>(null);
  const [previewData, setPreviewData] = useState<BulkSyncResponse | null>(null);
  const [selectedIndices, setSelectedIndices] = useState<Record<number, boolean>>({});
  const [syncBreakdown, setSyncBreakdown] = useState<BulkSyncResponse | null>(null);

  // Mode 2: Single Token / Career URL
  const [syncPlatform, setSyncPlatform] = useState(ADMIN_SYNC_ATS_PLATFORMS[0].platform);
  const [syncToken, setSyncToken] = useState('');
  const [syncUrl, setSyncUrl] = useState('');
  const [syncCompany, setSyncCompany] = useState('');

  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const selectedSingleMeta =
    ADMIN_SYNC_ATS_PLATFORMS.find((p) => p.platform === syncPlatform) ?? ADMIN_SYNC_ATS_PLATFORMS[0];

  const curatedList =
    scrapePlatform === 'ALL_PLATFORMS'
      ? Object.values(CURATED_ATS_BOARD_TOKENS).flat()
      : CURATED_ATS_BOARD_TOKENS[scrapePlatform] || [];

  const toggleCategory = (presetId: string) => {
    setSelectedCategories((prev) => {
      const next = prev.includes(presetId)
        ? prev.filter((id) => id !== presetId)
        : [...prev, presetId];
      if (next.length > 0 && employmentType === 'ALL') {
        setEmploymentType('INTERNSHIP');
      }
      return next;
    });
  };

  const buildPayload = () => {
    const parsedTokens = customTokens
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    return {
      platform: scrapePlatform,
      ...(parsedTokens.length > 0 ? { boardTokens: parsedTokens } : {}),
      ...(careerUrlInput.trim() ? { careerUrl: careerUrlInput.trim() } : {}),
      ...(selectedCategories.length > 0 ? { categories: selectedCategories } : {}),
      ...(syncGroupInput.trim() ? { syncGroup: syncGroupInput.trim() } : {}),
      ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
      ...(location.trim() ? { location: location.trim() } : {}),
      remoteOnly,
      employmentType,
      ...(minSalary.trim() ? { minSalary: Number(minSalary.trim()) } : {}),
      ...(postedWithinDays ? { postedWithinDays: Number(postedWithinDays) } : {}),
      ...(postedAfter.trim() ? { postedAfter: postedAfter.trim() } : {}),
      ...(postedBefore.trim() ? { postedBefore: postedBefore.trim() } : {}),
      maxJobs: Number(maxJobs || 100),
    };
  };

  const handleScrapePreview = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyMode('preview');
    setNotice(null);
    setSyncBreakdown(null);
    try {
      const res = await adminFetch<BulkSyncResponse>('/admin/jobs/scrape-preview', {
        method: 'POST',
        body: JSON.stringify(buildPayload()),
      });
      setPreviewData(res);
      const allSelected: Record<number, boolean> = {};
      (res.jobs || []).forEach((_, idx) => {
        allSelected[idx] = true;
      });
      setSelectedIndices(allSelected);
      setNotice({
        tone: 'success',
        text: `Scraped ${res.fetchedTotal} live job(s) and matched ${res.matchedCount} after filters. Select jobs below and click Sync to Job Board.`,
      });
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Live scrape preview failed.',
      });
    } finally {
      setBusyMode(null);
    }
  };

  const handleSyncAllImmediate = async () => {
    setBusyMode('sync');
    setNotice(null);
    setPreviewData(null);
    try {
      const res = await adminFetch<BulkSyncResponse>('/admin/jobs/bulk-sync', {
        method: 'POST',
        body: JSON.stringify(buildPayload()),
      });
      setSyncBreakdown(res);
      setNotice({
        tone: 'success',
        text: `Scraped ${res.fetchedTotal} and synced ${res.insertedCount ?? res.syncedCount ?? 0} new job(s) (${res.duplicateSkippedCount ?? 0} duplicates skipped automatically)!`,
      });
      onSynced?.();
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Bulk scrape & sync failed.',
      });
    } finally {
      setBusyMode(null);
    }
  };

  const handleSyncSelectedPreview = async () => {
    const jobs = (previewData?.jobs || []).filter((_, idx) => selectedIndices[idx]);
    if (jobs.length === 0) {
      setNotice({ tone: 'danger', text: 'Select at least 1 scraped job to sync.' });
      return;
    }
    setBusyMode('save-selected');
    setNotice(null);
    try {
      const res = await adminFetch<{ syncedCount: number; insertedCount?: number; duplicateSkippedCount?: number }>(
        '/admin/jobs/sync-scraped',
        {
          method: 'POST',
          body: JSON.stringify({
            jobs,
            ...(syncGroupInput.trim() ? { syncGroup: syncGroupInput.trim() } : {}),
          }),
        },
      );
      setNotice({
        tone: 'success',
        text: `Synced ${res.insertedCount ?? res.syncedCount} new job(s) (${res.duplicateSkippedCount ?? 0} duplicates skipped)!`,
      });
      setPreviewData(null);
      onSynced?.();
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to save selected jobs.',
      });
    } finally {
      setBusyMode(null);
    }
  };

  const handleSingleSync = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyMode('single');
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
      setBusyMode(null);
    }
  };

  const previewJobs = previewData?.jobs || [];
  const selectedCount = previewJobs.filter((_, i) => selectedIndices[i]).length;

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

      {/* Mode 1: Live Scraper + Filter + Preview + Sync */}
      <Panel className="p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-medium text-white">
              <Filter className="h-4 w-4 text-emerald-400" />
              Live Multi-Platform Job Scraper & Filtered Sync
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Scrape live listings from Remotive, Arbeitnow, Jobicy, Greenhouse, Lever, Ashby, or any public Career Page URL using filters — preview & sync in one click.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {curatedList.length > 0 && (
              <StatusPill tone="info">{curatedList.length} built-in boards</StatusPill>
            )}
            <StatusPill tone="danger">Internshala Excluded</StatusPill>
          </div>
        </div>

        <form onSubmit={handleScrapePreview} className="space-y-4">
          {/* Role Category Presets (Software Eng Intern, AI/ML, Mobile App, Data Analyst, Product Analyst, Product Intern) */}
          <div className="rounded-md border border-zinc-800/90 bg-zinc-950/60 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-zinc-300">
                Quick Internship / Role Category Filters (multi-select, zero-duplicate sync)
              </span>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategories(ADMIN_SYNC_ROLE_PRESETS.map((p) => p.id));
                    setEmploymentType('INTERNSHIP');
                  }}
                  className="text-sky-400 hover:underline"
                >
                  Select All Intern Roles
                </button>
                {selectedCategories.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategories([])}
                    className="text-zinc-400 hover:text-white"
                  >
                    Clear ({selectedCategories.length})
                  </button>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {ADMIN_SYNC_ROLE_PRESETS.map((preset) => {
                const active = selectedCategories.includes(preset.id);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => toggleCategory(preset.id)}
                    className={
                      active
                        ? 'rounded-full border border-emerald-500/60 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition'
                        : 'rounded-full border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200 transition'
                    }
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Platform / Feed Source
              </label>
              <select
                value={scrapePlatform}
                onChange={(e) => setScrapePlatform(e.target.value)}
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
              >
                {SCRAPE_PLATFORMS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Custom Keywords / Skills (comma-separated)
              </label>
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="e.g. Python, React, TensorFlow, SQL"
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Custom Sync Group Label (optional — for group delete)
              </label>
              <input
                value={syncGroupInput}
                onChange={(e) => setSyncGroupInput(e.target.value)}
                placeholder="Auto by role or e.g. Dec-2026 Intern Drive"
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
              />
            </div>
          </div>

          {/* Date Range + Role Type + Location Filters */}
          <div className="grid gap-3 md:grid-cols-5">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Posted Date Window
              </label>
              <select
                value={postedWithinDays}
                onChange={(e) => {
                  setPostedWithinDays(e.target.value);
                  if (e.target.value) {
                    setPostedAfter('');
                    setPostedBefore('');
                  }
                }}
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
              >
                <option value="">All Dates</option>
                <option value="1">Last 24 Hours</option>
                <option value="3">Last 3 Days</option>
                <option value="7">Last 7 Days</option>
                <option value="14">Last 14 Days</option>
                <option value="30">Last 30 Days</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Posted From Date
              </label>
              <input
                type="date"
                value={postedAfter}
                onChange={(e) => {
                  setPostedAfter(e.target.value);
                  if (e.target.value) setPostedWithinDays('');
                }}
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Posted To Date
              </label>
              <input
                type="date"
                value={postedBefore}
                onChange={(e) => {
                  setPostedBefore(e.target.value);
                  if (e.target.value) setPostedWithinDays('');
                }}
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Location Filter (comma-separated)
              </label>
              <input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. India, Remote, Bengaluru"
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
              />
            </div>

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
          </div>

          <div className="grid gap-3 md:grid-cols-3">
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
                Max Listings
              </label>
              <select
                value={maxJobs}
                onChange={(e) => setMaxJobs(e.target.value)}
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
              >
                <option value="50">Up to 50</option>
                <option value="100">Up to 100</option>
                <option value="200">Up to 200</option>
                <option value="500">Up to 500</option>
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

          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Optional Career Page / ATS Board URL (overrides default feeds when filled)
              </label>
              <input
                type="url"
                value={careerUrlInput}
                onChange={(e) => setCareerUrlInput(e.target.value)}
                placeholder="https://boards.greenhouse.io/stripe or https://company.com/careers"
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Optional Custom Board Tokens (comma-separated for Greenhouse/Lever/Ashby)
              </label>
              <input
                value={customTokens}
                onChange={(e) => setCustomTokens(e.target.value)}
                placeholder="e.g. stripe, figma, linear, postman"
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <ActionButton type="submit" variant="secondary" size="md" disabled={busyMode !== null}>
              <Search className="h-3.5 w-3.5" />
              {busyMode === 'preview' ? 'Scraping Live Listings...' : 'Scrape & Preview Listings'}
            </ActionButton>
            <ActionButton
              type="button"
              variant="primary"
              size="md"
              disabled={busyMode !== null}
              onClick={() => void handleSyncAllImmediate()}
            >
              <Layers className="h-3.5 w-3.5" />
              {busyMode === 'sync' ? 'Scraping & Syncing...' : 'Scrape & Sync All to Job Board'}
            </ActionButton>
          </div>
        </form>

        {/* Live Scraped Preview Table */}
        {previewData && (
          <div className="rounded-md border border-zinc-800 bg-zinc-950/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <span className="text-zinc-300">
                  Sources OK: <strong className="text-white">{previewData.boardsSucceeded}/{previewData.boardsScanned}</strong>
                </span>
                <span className="text-zinc-300">
                  Scraped Total: <strong className="text-white">{previewData.fetchedTotal}</strong>
                </span>
                <span className="text-zinc-300">
                  Matched Filters: <strong className="text-emerald-400">{previewData.matchedCount}</strong>
                </span>
              </div>

              <div className="flex items-center gap-2">
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    const allSelected = selectedCount === previewJobs.length;
                    const next: Record<number, boolean> = {};
                    previewJobs.forEach((_, idx) => {
                      next[idx] = !allSelected;
                    });
                    setSelectedIndices(next);
                  }}
                >
                  {selectedCount === previewJobs.length ? 'Deselect All' : 'Select All'}
                </ActionButton>
                <ActionButton
                  variant="primary"
                  size="sm"
                  disabled={busyMode !== null || selectedCount === 0}
                  onClick={() => void handleSyncSelectedPreview()}
                >
                  <DownloadCloud className="h-3.5 w-3.5" />
                  {busyMode === 'save-selected'
                    ? 'Saving...'
                    : `Sync Selected (${selectedCount}) to Job Board`}
                </ActionButton>
              </div>
            </div>

            {previewJobs.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-500">
                No listings matched your current filters. Try clearing location or broadening keywords.
              </p>
            ) : (
              <div className="max-h-96 overflow-y-auto rounded border border-zinc-800/80">
                <table className="w-full text-left text-[11px]">
                  <thead className="sticky top-0 border-b border-zinc-800 bg-zinc-900 text-zinc-400">
                    <tr>
                      <th className="px-3 py-2 w-8">Pick</th>
                      <th className="px-3 py-2">Title & Company</th>
                      <th className="px-3 py-2">Platform</th>
                      <th className="px-3 py-2">Location / Mode</th>
                      <th className="px-3 py-2">Type</th>
                      <th className="px-3 py-2 text-right">Source Link</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60">
                    {previewJobs.map((job, idx) => (
                      <tr key={`${job.applicationUrl}-${idx}`} className="hover:bg-zinc-900/50">
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedIndices[idx])}
                            onChange={(e) =>
                              setSelectedIndices((p) => ({ ...p, [idx]: e.target.checked }))
                            }
                            className="h-3.5 w-3.5 accent-zinc-200"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-medium text-white">{job.title}</div>
                          <div className="text-zinc-400">{job.companyName}</div>
                        </td>
                        <td className="px-3 py-2">
                          <StatusPill tone="info">{job.atsPlatform || job.sourcePlatform}</StatusPill>
                        </td>
                        <td className="px-3 py-2 text-zinc-300">
                          {job.location || 'Unspecified'}
                          {job.workMode ? ` · ${job.workMode}` : ''}
                        </td>
                        <td className="px-3 py-2 text-zinc-400">{job.employmentType || 'Role'}</td>
                        <td className="px-3 py-2 text-right">
                          <a
                            href={safeHref(job.applicationUrl) ?? '#'}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                          >
                            Open <ExternalLink className="h-3 w-3" />
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Sync Breakdown after immediate bulk sync */}
        {syncBreakdown && (
          <div className="rounded-md border border-zinc-800 bg-zinc-950/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <span className="text-zinc-300">
                Sources OK: <strong className="text-white">{syncBreakdown.boardsSucceeded}/{syncBreakdown.boardsScanned}</strong>
              </span>
              <span className="text-zinc-300">
                Scraped Total: <strong className="text-white">{syncBreakdown.fetchedTotal}</strong>
              </span>
              <span className="text-zinc-300">
                Matched & Synced: <strong className="text-emerald-400">{syncBreakdown.syncedCount ?? 0}</strong>
              </span>
            </div>
            {syncBreakdown.boardBreakdown.length > 0 && (
              <div className="max-h-56 overflow-y-auto rounded border border-zinc-800/80">
                <table className="w-full text-left text-[11px]">
                  <thead className="border-b border-zinc-800 bg-zinc-900/70 text-zinc-400">
                    <tr>
                      <th className="px-3 py-2">Platform</th>
                      <th className="px-3 py-2">Source</th>
                      <th className="px-3 py-2">Scraped</th>
                      <th className="px-3 py-2">Matched</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60">
                    {syncBreakdown.boardBreakdown.map((b) => (
                      <tr key={`${b.platform}-${b.token}`}>
                        <td className="px-3 py-1.5 text-zinc-400">{b.platform}</td>
                        <td className="px-3 py-1.5 text-zinc-200 font-medium">{b.company}</td>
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

      {/* Mode 2: Specific Board Token or Single Career URL Sync */}
      <Panel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-medium text-white">
              <Globe className="h-4 w-4 text-zinc-400" />
              Single Board Token or Career URL Sync
            </h2>
            <p className="text-xs text-zinc-500">
              Sync a specific company board or career URL across 24 supported ATS platforms. Internshala excluded.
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
              placeholder="e.g. Stripe"
              className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
            />
          </div>

          <div className="flex items-end">
            <ActionButton type="submit" variant="secondary" size="md" disabled={busyMode !== null} className="w-full">
              <DownloadCloud className="h-3.5 w-3.5" />
              {busyMode === 'single' ? 'Syncing...' : `Sync ${selectedSingleMeta.name}`}
            </ActionButton>
          </div>
        </form>
      </Panel>
    </div>
  );
}
