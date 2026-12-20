'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { safeHref } from '@/lib/safe-url';
import {
  CheckCircle2,
  ExternalLink,
  FlaskConical,
  Globe,
  Layers,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { ADMIN_SYNC_ROLE_PRESETS, INDIA_MNC_FRESHER_INTERN_CAREERS } from '@applypilot/config';
import { adminFetch } from '@/lib/admin-api';
import { ActionButton, Panel, StatusPill, formatRelativeTime } from './ui';

interface CareerPageRow {
  id: string;
  url: string;
  companyName: string;
  platform: string;
  syncGroup: string | null;
  defaultCategories?: string[] | null;
  defaultKeyword: string | null;
  defaultLocation: string | null;
  defaultEmpType: string | null;
  isActive: boolean;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestJobsCount: number | null;
  lastTestMessage: string | null;
  lastSyncedAt: string | null;
  lastSyncedInserted: number | null;
  lastSyncedSkipped: number | null;
  totalSyncedCount: number;
  createdAt: string;
}

interface CareerPagesListResponse {
  items: CareerPageRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  stats: {
    total: number;
    activeCount: number;
    healthyCount: number;
    totalSyncedJobs: number;
  };
}

interface CareerPageTestItem {
  ok: boolean;
  url: string;
  companyName: string;
  detectedPlatform: string;
  boardToken: string | null;
  totalFetched: number;
  matchedCount: number;
  sampleTitles: string[];
  durationMs: number;
  error: string | null;
}

interface CareerPageTestResponse {
  testedCount: number;
  reachableCount: number;
  failedCount: number;
  totalJobsFound: number;
  totalMatched: number;
  results: CareerPageTestItem[];
}

function parseBulkCareerLines(rawText: string): Array<{ url: string; companyName?: string }> {
  const rows: Array<{ url: string; companyName?: string }> = [];
  for (const line of rawText.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean || clean.startsWith('#')) continue;
    const pipeIdx = clean.indexOf('|');
    const commaIdx = clean.indexOf(',');
    if (pipeIdx > 0) {
      const left = clean.slice(0, pipeIdx).trim();
      const right = clean.slice(pipeIdx + 1).trim();
      if (/^https?:\/\//i.test(right)) {
        rows.push({ companyName: left || undefined, url: right });
        continue;
      }
    }
    if (commaIdx > 0) {
      const left = clean.slice(0, commaIdx).trim();
      const right = clean.slice(commaIdx + 1).trim();
      if (/^https?:\/\//i.test(right)) {
        rows.push({ companyName: left || undefined, url: right });
        continue;
      }
    }
    rows.push({ url: clean });
  }
  return rows;
}

export function AdminCareerPagesPanel({ onSynced }: { onSynced?: () => void }) {
  const [data, setData] = useState<CareerPagesListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [addTab, setAddTab] = useState<'single' | 'bulk'>('single');
  const [singleUrl, setSingleUrl] = useState('');
  const [singleCompany, setSingleCompany] = useState('');
  const [singleGroup, setSingleGroup] = useState('');
  const [singleTestResult, setSingleTestResult] = useState<CareerPageTestItem | null>(null);

  const [bulkText, setBulkText] = useState('');
  const [bulkGroup, setBulkGroup] = useState('');
  const [mncCategoryFilter, setMncCategoryFilter] = useState('ALL');
  const [bulkTestResults, setBulkTestResults] = useState<CareerPageTestItem[] | null>(null);
  const [bulkCheckedUrls, setBulkCheckedUrls] = useState<Record<string, boolean>>({});

  const mncCategories = Array.from(
    new Set(INDIA_MNC_FRESHER_INTERN_CAREERS.map((entry) => entry.category)),
  );

  // Filter bar for Testing & Batch Syncing
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [keywordFilter, setKeywordFilter] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [empTypeFilter, setEmpTypeFilter] = useState<'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT'>('ALL');
  const [postedWithinDays, setPostedWithinDays] = useState('');
  const [remoteOnly, setRemoteOnly] = useState(false);

  // List search & selection
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [platformFilter, setPlatformFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);

  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const loadPages = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ limit: '50' });
      if (q) qs.set('q', q);
      if (platformFilter) qs.set('platform', platformFilter);
      const res = await adminFetch<CareerPagesListResponse>(`/admin/career-pages?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to load Career Pages',
      });
    } finally {
      setLoading(false);
    }
  }, [platformFilter, q]);

  useEffect(() => {
    void loadPages();
  }, [loadPages]);

  const buildFilterOverrides = () => ({
    ...(selectedCategories.length > 0 ? { categories: selectedCategories } : {}),
    ...(keywordFilter.trim() ? { keyword: keywordFilter.trim() } : {}),
    ...(locationFilter.trim() ? { location: locationFilter.trim() } : {}),
    remoteOnly,
    employmentType: empTypeFilter,
    ...(postedWithinDays ? { postedWithinDays: Number(postedWithinDays) } : {}),
  });

  const toggleCategory = (presetId: string) => {
    setSelectedCategories((prev) => {
      const next = prev.includes(presetId)
        ? prev.filter((c) => c !== presetId)
        : [...prev, presetId];
      if (next.length > 0 && empTypeFilter === 'ALL') {
        setEmpTypeFilter('INTERNSHIP');
      }
      return next;
    });
  };

  // --- SINGLE URL TEST & ADD ---
  const handleTestSingle = async () => {
    if (!singleUrl.trim()) {
      setNotice({ tone: 'danger', text: 'Enter a Career Page URL to test first.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    setSingleTestResult(null);
    try {
      const res = await adminFetch<CareerPageTestResponse>('/admin/career-pages/test', {
        method: 'POST',
        body: JSON.stringify({
          pages: [{ url: singleUrl.trim(), companyName: singleCompany.trim() || undefined }],
          ...buildFilterOverrides(),
        }),
      });
      const item = res.results[0];
      setSingleTestResult(item);
      if (item && !singleCompany.trim() && item.companyName) {
        setSingleCompany(item.companyName);
      }
      setNotice({
        tone: item?.ok ? 'success' : 'danger',
        text: item?.ok
          ? `Verified ${item.companyName} (${item.detectedPlatform}): ${item.totalFetched} live jobs (${item.matchedCount} matched filters). Ready to save!`
          : item?.error || 'Career page test returned 0 extractable openings.',
      });
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Career URL test failed',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSingle = async (testFirst: boolean) => {
    if (!singleUrl.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      let tested: CareerPageTestItem | null = singleTestResult;
      if (testFirst) {
        const testRes = await adminFetch<CareerPageTestResponse>('/admin/career-pages/test', {
          method: 'POST',
          body: JSON.stringify({
            pages: [{ url: singleUrl.trim(), companyName: singleCompany.trim() || undefined }],
            ...buildFilterOverrides(),
          }),
        });
        tested = testRes.results[0] ?? null;
        setSingleTestResult(tested);
        if (!tested?.ok) {
          setNotice({
            tone: 'danger',
            text: `Test failed (${tested?.error || '0 live jobs found'}). Fix the URL or save manually if needed.`,
          });
          setBusy(false);
          return;
        }
      }

      const saveRes = await adminFetch<{
        addedCount: number;
        skippedCount: number;
        items: CareerPageRow[];
        skippedUrls: Array<{ url: string; reason: string }>;
      }>('/admin/career-pages', {
        method: 'POST',
        body: JSON.stringify({
          pages: [
            {
              url: tested?.url || singleUrl.trim(),
              companyName: singleCompany.trim() || tested?.companyName || undefined,
              platform: tested?.detectedPlatform || undefined,
              syncGroup: singleGroup.trim() || undefined,
              defaultCategories: selectedCategories,
              defaultKeyword: keywordFilter.trim() || undefined,
              defaultLocation: locationFilter.trim() || undefined,
              defaultEmpType: empTypeFilter,
            },
          ],
        }),
      });

      if (saveRes.addedCount === 0) {
        setNotice({
          tone: 'danger',
          text: saveRes.skippedUrls[0]?.reason || 'Career page was not added.',
        });
      } else {
        setSingleUrl('');
        setSingleCompany('');
        setSingleTestResult(null);
        setNotice({
          tone: 'success',
          text: `Saved career page "${saveRes.items[0].companyName}" (${saveRes.items[0].platform}).`,
        });
        await loadPages();
      }
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to save career page',
      });
    } finally {
      setBusy(false);
    }
  };

  // --- BULK MULTIPLE TEST & ADD ---
  const handleTestBulk = async () => {
    const parsed = parseBulkCareerLines(bulkText);
    if (parsed.length === 0) {
      setNotice({ tone: 'danger', text: 'Paste at least 1 Career Page URL (one per line).' });
      return;
    }
    setBusy(true);
    setNotice(null);
    setBulkTestResults(null);
    try {
      const res = await adminFetch<CareerPageTestResponse>('/admin/career-pages/test', {
        method: 'POST',
        body: JSON.stringify({
          pages: parsed,
          ...buildFilterOverrides(),
        }),
      });
      setBulkTestResults(res.results);
      const checked: Record<string, boolean> = {};
      res.results.forEach((r) => {
        if (r.ok) checked[r.url] = true;
      });
      setBulkCheckedUrls(checked);
      setNotice({
        tone: res.reachableCount > 0 ? 'success' : 'danger',
        text: `Tested ${res.testedCount} URL(s): ${res.reachableCount} healthy (${res.totalJobsFound} live jobs, ${res.totalMatched} matched filters), ${res.failedCount} failed/empty.`,
      });
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Bulk test failed',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleLoadIndiaMncs = () => {
    const filtered =
      mncCategoryFilter === 'ALL'
        ? INDIA_MNC_FRESHER_INTERN_CAREERS
        : INDIA_MNC_FRESHER_INTERN_CAREERS.filter((item) => item.category === mncCategoryFilter);
    setBulkText(filtered.map((item) => `${item.company} | ${item.careerUrl}`).join('\n'));
    if (!bulkGroup.trim()) {
      setBulkGroup(
        mncCategoryFilter === 'ALL'
          ? 'India MNCs · Freshers & Interns'
          : `India MNCs · ${mncCategoryFilter}`,
      );
    }
    setBulkTestResults(null);
    setNotice({
      tone: 'success',
      text: `Loaded ${filtered.length} verified India fresher/intern MNC career pages into the bulk box.`,
    });
  };

  const handleSavePastedBulk = async () => {
    const parsed = parseBulkCareerLines(bulkText);
    if (parsed.length === 0) {
      setNotice({ tone: 'danger', text: 'Paste or load Career Page URLs first.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      let totalAdded = 0;
      let totalSkipped = 0;
      for (let i = 0; i < parsed.length; i += 100) {
        const chunk = parsed.slice(i, i + 100);
        const res = await adminFetch<{
          addedCount: number;
          skippedCount: number;
        }>('/admin/career-pages', {
          method: 'POST',
          body: JSON.stringify({
            pages: chunk.map((item) => ({
              url: item.url,
              companyName: item.companyName,
              syncGroup: bulkGroup.trim() || undefined,
              defaultCategories: selectedCategories,
              defaultKeyword: keywordFilter.trim() || undefined,
              defaultLocation: locationFilter.trim() || undefined,
              defaultEmpType: empTypeFilter,
            })),
          }),
        });
        totalAdded += res.addedCount;
        totalSkipped += res.skippedCount;
      }
      setBulkText('');
      setBulkTestResults(null);
      setNotice({
        tone: totalAdded > 0 ? 'success' : 'danger',
        text: `Saved ${totalAdded} Career Page(s) (${totalSkipped} duplicate/skipped).`,
      });
      await loadPages();
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to save pasted career pages',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAddTestedBulk = async () => {
    const picked = (bulkTestResults || []).filter((r) => bulkCheckedUrls[r.url]);
    if (picked.length === 0) {
      setNotice({ tone: 'danger', text: 'Select at least 1 tested Career Page URL to add.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await adminFetch<{
        addedCount: number;
        skippedCount: number;
        skippedUrls: Array<{ url: string; reason: string }>;
      }>('/admin/career-pages', {
        method: 'POST',
        body: JSON.stringify({
          pages: picked.map((r) => ({
            url: r.url,
            companyName: r.companyName,
            platform: r.detectedPlatform,
            syncGroup: bulkGroup.trim() || undefined,
            defaultCategories: selectedCategories,
            defaultKeyword: keywordFilter.trim() || undefined,
            defaultLocation: locationFilter.trim() || undefined,
            defaultEmpType: empTypeFilter,
          })),
        }),
      });
      setBulkText('');
      setBulkTestResults(null);
      setNotice({
        tone: res.addedCount > 0 ? 'success' : 'danger',
        text: `Added ${res.addedCount} Career Page(s) (${res.skippedCount} duplicate/skipped).`,
      });
      await loadPages();
    } catch (err) {
      setNotice({
        tone: 'danger',
        text: err instanceof Error ? err.message : 'Failed to save career pages',
      });
    } finally {
      setBusy(false);
    }
  };

  // --- SAVED PAGES ACTIONS (TEST / SYNC 1-BY-1 / BATCH SYNC / DELETE) ---
  const handleTestRow = async (row: CareerPageRow) => {
    setRowBusyId(row.id);
    setNotice(null);
    try {
      const res = await adminFetch<{
        careerPage: CareerPageRow;
        testResult: CareerPageTestItem;
      }>(`/admin/career-pages/${row.id}/test`, {
        method: 'POST',
        body: JSON.stringify(buildFilterOverrides()),
      });
      setNotice({
        tone: res.testResult.ok ? 'success' : 'danger',
        text: `${row.companyName}: ${res.careerPage.lastTestMessage}`,
      });
      await loadPages();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Test failed' });
    } finally {
      setRowBusyId(null);
    }
  };

  const handleSyncRow = async (row: CareerPageRow) => {
    setRowBusyId(row.id);
    setNotice(null);
    try {
      const res = await adminFetch<{
        totalFetched: number;
        matchedCount: number;
        insertedCount: number;
        duplicateSkippedCount: number;
        error: string | null;
      }>(`/admin/career-pages/${row.id}/sync`, {
        method: 'POST',
        body: JSON.stringify(buildFilterOverrides()),
      });
      setNotice({
        tone: res.error && res.totalFetched === 0 ? 'danger' : 'success',
        text: `${row.companyName}: scraped ${res.totalFetched}, matched ${res.matchedCount}, synced ${res.insertedCount} new job(s) (${res.duplicateSkippedCount} duplicates skipped).`,
      });
      await loadPages();
      onSynced?.();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Sync failed' });
    } finally {
      setRowBusyId(null);
    }
  };

  const handleBatchSync = async (syncAllActive: boolean) => {
    const pickedIds = Object.keys(selectedIds).filter((id) => selectedIds[id]);
    if (!syncAllActive && pickedIds.length === 0) {
      setNotice({ tone: 'danger', text: 'Select at least 1 saved Career Page to sync.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await adminFetch<{
        pagesSynced: number;
        totalFetched: number;
        totalMatched: number;
        totalInserted: number;
        totalDuplicatesSkipped: number;
      }>('/admin/career-pages/sync-batch', {
        method: 'POST',
        body: JSON.stringify({
          ...(syncAllActive ? { syncAllActive: true } : { ids: pickedIds }),
          ...buildFilterOverrides(),
        }),
      });
      setNotice({
        tone: 'success',
        text: `Synced ${res.pagesSynced} career page(s): ${res.totalInserted} new job(s) added (${res.totalDuplicatesSkipped} duplicates skipped, ${res.totalFetched} total fetched).`,
      });
      setSelectedIds({});
      await loadPages();
      onSynced?.();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Batch sync failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActive = async (row: CareerPageRow) => {
    setRowBusyId(row.id);
    try {
      await adminFetch(`/admin/career-pages/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !row.isActive }),
      });
      await loadPages();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Update failed' });
    } finally {
      setRowBusyId(null);
    }
  };

  const handleDeleteRow = async (row: CareerPageRow) => {
    if (!confirm(`Remove "${row.companyName}" (${row.url}) from Career Pages?`)) return;
    setRowBusyId(row.id);
    try {
      await adminFetch(`/admin/career-pages/${row.id}`, { method: 'DELETE' });
      setNotice({ tone: 'success', text: `Removed "${row.companyName}".` });
      await loadPages();
    } catch (err) {
      setNotice({ tone: 'danger', text: err instanceof Error ? err.message : 'Delete failed' });
    } finally {
      setRowBusyId(null);
    }
  };

  const selectedCount = Object.values(selectedIds).filter(Boolean).length;
  const bulkVerifiedCheckedCount = Object.values(bulkCheckedUrls).filter(Boolean).length;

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

      {/* Summary Stats */}
      <Panel className="grid divide-y divide-zinc-800/80 sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="p-4">
          <p className="text-[11px] text-zinc-500">Saved Career Pages</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-white">{data?.stats?.total ?? 0}</p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-zinc-500">Active for Sync</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-emerald-400">
            {data?.stats?.activeCount ?? 0}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-zinc-500">Verified Healthy</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-sky-300">
            {data?.stats?.healthyCount ?? 0}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-zinc-500">Total Jobs Synced</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-white">
            {data?.stats?.totalSyncedJobs ?? 0}
          </p>
        </div>
      </Panel>

      {/* Shared Intern & Date Filters */}
      <Panel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-base font-medium text-white">
              <Globe className="h-4 w-4 text-emerald-400" />
              Test, Add &amp; Sync Company Career Pages
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Add Career URLs one by one or in bulk, test live extraction before saving, and sync with intern &amp; date filters (zero duplicates · Internshala blocked).
            </p>
          </div>
          <div className="inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setAddTab('single')}
              className={
                addTab === 'single'
                  ? 'rounded px-3 py-1.5 font-medium bg-zinc-100 text-zinc-950'
                  : 'rounded px-3 py-1.5 text-zinc-400 hover:text-white'
              }
            >
              Add One-by-One
            </button>
            <button
              type="button"
              onClick={() => setAddTab('bulk')}
              className={
                addTab === 'bulk'
                  ? 'rounded px-3 py-1.5 font-medium bg-zinc-100 text-zinc-950'
                  : 'rounded px-3 py-1.5 text-zinc-400 hover:text-white'
              }
            >
              Bulk Add Multiple URLs
            </button>
          </div>
        </div>

        {/* Role Category Chips + Date Window */}
        <div className="rounded-md border border-zinc-800/80 bg-zinc-950/60 p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-zinc-300">
              Sync / Test Filters (applied when testing or syncing Career Pages)
            </span>
            {selectedCategories.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedCategories([])}
                className="text-[11px] text-zinc-400 hover:text-white"
              >
                Clear categories ({selectedCategories.length})
              </button>
            )}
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
          <div className="grid gap-2.5 sm:grid-cols-5 text-xs">
            <input
              value={keywordFilter}
              onChange={(e) => setKeywordFilter(e.target.value)}
              placeholder="Custom keywords (e.g. React, ML)"
              className="h-8 rounded border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-100"
            />
            <input
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              placeholder="Location (e.g. India, Remote)"
              className="h-8 rounded border border-zinc-800 bg-zinc-900 px-2.5 text-xs text-zinc-100"
            />
            <select
              value={empTypeFilter}
              onChange={(e) =>
                setEmpTypeFilter(e.target.value as 'ALL' | 'INTERNSHIP' | 'FULL_TIME' | 'CONTRACT')
              }
              className="h-8 rounded border border-zinc-800 bg-zinc-900 px-2 text-xs text-zinc-100"
            >
              <option value="ALL">All Role Types</option>
              <option value="INTERNSHIP">Internships Only</option>
              <option value="FULL_TIME">Full-Time Only</option>
              <option value="CONTRACT">Contract Only</option>
            </select>
            <select
              value={postedWithinDays}
              onChange={(e) => setPostedWithinDays(e.target.value)}
              className="h-8 rounded border border-zinc-800 bg-zinc-900 px-2 text-xs text-zinc-100"
            >
              <option value="">All Posted Dates</option>
              <option value="1">Last 24 Hours</option>
              <option value="3">Last 3 Days</option>
              <option value="7">Last 7 Days</option>
              <option value="14">Last 14 Days</option>
              <option value="30">Last 30 Days</option>
            </select>
            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer px-1">
              <input
                type="checkbox"
                checked={remoteOnly}
                onChange={(e) => setRemoteOnly(e.target.checked)}
                className="h-4 w-4 accent-zinc-200"
              />
              Remote Only
            </label>
          </div>
        </div>

        {/* Mode 1: Single Career Page */}
        {addTab === 'single' ? (
          <div className="space-y-3">
            <div className="grid gap-3 md:grid-cols-3">
              <div className="md:col-span-1">
                <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                  Career Page / ATS Board URL *
                </label>
                <input
                  type="url"
                  value={singleUrl}
                  onChange={(e) => {
                    setSingleUrl(e.target.value);
                    setSingleTestResult(null);
                  }}
                  placeholder="https://boards.greenhouse.io/razorpay"
                  className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                  Company Name (auto-detected if blank)
                </label>
                <input
                  value={singleCompany}
                  onChange={(e) => setSingleCompany(e.target.value)}
                  placeholder="e.g. Razorpay"
                  className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                  Optional Sync Group Tag
                </label>
                <input
                  value={singleGroup}
                  onChange={(e) => setSingleGroup(e.target.value)}
                  placeholder="e.g. Top Indian Fintechs"
                  className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
                />
              </div>
            </div>

            {singleTestResult && (
              <div className="rounded-md border border-zinc-800 bg-zinc-950/70 p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill tone={singleTestResult.ok ? 'success' : 'danger'} dot>
                    {singleTestResult.ok ? 'Reachable & Verified' : 'Check Needed'}
                  </StatusPill>
                  <StatusPill tone="info">{singleTestResult.detectedPlatform}</StatusPill>
                  <span className="text-zinc-300">
                    Fetched: <strong className="text-white">{singleTestResult.totalFetched}</strong> · Matched filters:{' '}
                    <strong className="text-emerald-400">{singleTestResult.matchedCount}</strong> · {singleTestResult.durationMs}ms
                  </span>
                </div>
                {singleTestResult.sampleTitles.length > 0 && (
                  <p className="text-[11px] text-zinc-400">
                    Sample roles: {singleTestResult.sampleTitles.join(' · ')}
                  </p>
                )}
                {singleTestResult.error && (
                  <p className="text-[11px] text-red-400">{singleTestResult.error}</p>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <ActionButton
                type="button"
                variant="secondary"
                size="md"
                disabled={busy}
                onClick={() => void handleTestSingle()}
              >
                <FlaskConical className="h-3.5 w-3.5" />
                {busy ? 'Testing...' : 'Test URL First'}
              </ActionButton>
              <ActionButton
                type="button"
                variant="primary"
                size="md"
                disabled={busy || !singleUrl.trim()}
                onClick={() => void handleSaveSingle(true)}
              >
                <Plus className="h-3.5 w-3.5" />
                Test &amp; Save Career Page
              </ActionButton>
              {singleTestResult && !singleTestResult.ok && (
                <ActionButton
                  type="button"
                  variant="ghost"
                  size="md"
                  disabled={busy}
                  onClick={() => void handleSaveSingle(false)}
                >
                  Save Anyway
                </ActionButton>
              )}
            </div>
          </div>
        ) : (
          /* Mode 2: Bulk Add Multiple Career Pages */
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800/80 bg-zinc-950/60 p-3">
              <div>
                <p className="text-xs font-medium text-white">
                  India Freshers &amp; Interns Directory ({INDIA_MNC_FRESHER_INTERN_CAREERS.length} verified MNCs)
                </p>
                <p className="text-[11px] text-zinc-400">
                  Load all {INDIA_MNC_FRESHER_INTERN_CAREERS.length} verified companies or filter by sector into the bulk box below.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={mncCategoryFilter}
                  onChange={(e) => setMncCategoryFilter(e.target.value)}
                  className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-100"
                >
                  <option value="ALL">All Sectors ({INDIA_MNC_FRESHER_INTERN_CAREERS.length})</option>
                  {mncCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat} ({INDIA_MNC_FRESHER_INTERN_CAREERS.filter((c) => c.category === cat).length})
                    </option>
                  ))}
                </select>
                <ActionButton
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={handleLoadIndiaMncs}
                >
                  <Layers className="h-3.5 w-3.5" />
                  Load India MNCs
                </ActionButton>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <div className="md:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                  Paste Career Page URLs (one per line, or Company | URL)
                </label>
                <textarea
                  rows={5}
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={`https://boards.greenhouse.io/razorpay\nLinear | https://jobs.ashbyhq.com/linear\nStripe | https://boards.greenhouse.io/stripe`}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                  Sync Group Tag for All (optional)
                </label>
                <input
                  value={bulkGroup}
                  onChange={(e) => setBulkGroup(e.target.value)}
                  placeholder="e.g. Product Startups Batch 1"
                  className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100"
                />
                <p className="mt-2 text-[11px] text-zinc-500">
                  Click <strong>Test All URLs</strong> first to inspect which boards return live openings before saving them.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <ActionButton
                type="button"
                variant="secondary"
                size="md"
                disabled={busy || !bulkText.trim()}
                onClick={() => void handleTestBulk()}
              >
                <FlaskConical className="h-3.5 w-3.5" />
                {busy ? 'Testing All...' : 'Test All URLs First'}
              </ActionButton>
              <ActionButton
                type="button"
                variant="primary"
                size="md"
                disabled={busy || !bulkText.trim()}
                onClick={() => void handleSavePastedBulk()}
              >
                <Plus className="h-3.5 w-3.5" />
                Save Pasted Directly
              </ActionButton>
              {bulkTestResults && (
                <ActionButton
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={busy || bulkVerifiedCheckedCount === 0}
                  onClick={() => void handleAddTestedBulk()}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save Verified Selected ({bulkVerifiedCheckedCount})
                </ActionButton>
              )}
            </div>

            {bulkTestResults && (
              <div className="max-h-72 overflow-y-auto rounded-md border border-zinc-800 bg-zinc-950">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-zinc-800 bg-zinc-900 text-zinc-400">
                    <tr>
                      <th className="py-2 pl-3 pr-2 w-8">Add</th>
                      <th className="py-2 pr-3 font-medium">Company &amp; URL</th>
                      <th className="py-2 pr-3 font-medium">Platform</th>
                      <th className="py-2 pr-3 font-medium">Live Jobs</th>
                      <th className="py-2 pr-3 font-medium">Status / Sample</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60">
                    {bulkTestResults.map((r) => (
                      <tr key={r.url}>
                        <td className="py-2 pl-3 pr-2">
                          <input
                            type="checkbox"
                            checked={Boolean(bulkCheckedUrls[r.url])}
                            onChange={(e) =>
                              setBulkCheckedUrls((prev) => ({ ...prev, [r.url]: e.target.checked }))
                            }
                          />
                        </td>
                        <td className="py-2 pr-3 max-w-xs">
                          <div className="font-medium text-zinc-100">{r.companyName}</div>
                          <div className="truncate text-[11px] text-zinc-500">{r.url}</div>
                        </td>
                        <td className="py-2 pr-3">
                          <StatusPill tone="info">{r.detectedPlatform}</StatusPill>
                        </td>
                        <td className="py-2 pr-3 tabular-nums">
                          <span className="text-zinc-200 font-medium">{r.totalFetched}</span>{' '}
                          <span className="text-[11px] text-emerald-400">({r.matchedCount} match)</span>
                        </td>
                        <td className="py-2 pr-3 text-[11px]">
                          {r.ok ? (
                            <span className="text-emerald-300">
                              OK ({r.durationMs}ms){r.sampleTitles[0] ? ` · ${r.sampleTitles[0]}` : ''}
                            </span>
                          ) : (
                            <span className="text-red-400">{r.error || 'Failed'}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Panel>

      {/* Saved Career Pages Directory */}
      <Panel className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-zinc-800/80 p-4 lg:flex-row lg:items-center lg:justify-between">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setQ(searchInput.trim());
            }}
            className="flex flex-1 gap-2 max-w-md"
          >
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
              <input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search saved company, URL, or group..."
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 pl-9 pr-3 text-xs text-zinc-100"
              />
            </div>
            <ActionButton type="submit" variant="secondary" size="md">
              Search
            </ActionButton>
          </form>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
              className="h-8 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 text-xs text-zinc-200"
            >
              <option value="">Platform: All</option>
              <option value="GREENHOUSE">GREENHOUSE</option>
              <option value="LEVER">LEVER</option>
              <option value="ASHBY">ASHBY</option>
              <option value="WORKABLE">WORKABLE</option>
              <option value="SMARTRECRUITERS">SMARTRECRUITERS</option>
              <option value="CUSTOM_CAREER_URL">CUSTOM_CAREER_URL</option>
            </select>

            <ActionButton
              variant="secondary"
              size="sm"
              disabled={busy || selectedCount === 0}
              onClick={() => void handleBatchSync(false)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sync Selected ({selectedCount})
            </ActionButton>

            <ActionButton
              variant="primary"
              size="sm"
              disabled={busy || (data?.stats?.activeCount ?? 0) === 0}
              onClick={() => void handleBatchSync(true)}
            >
              <Layers className="h-3.5 w-3.5" />
              Sync All Active ({data?.stats?.activeCount ?? 0})
            </ActionButton>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-800/80 bg-zinc-950/40 text-zinc-400">
                <th className="py-2.5 pl-4 pr-2 w-8">
                  <input
                    type="checkbox"
                    checked={
                      Boolean(data?.items?.length) &&
                      data!.items.every((p) => selectedIds[p.id])
                    }
                    onChange={(e) => {
                      const next: Record<string, boolean> = {};
                      if (e.target.checked && data?.items) {
                        data.items.forEach((p) => {
                          next[p.id] = true;
                        });
                      }
                      setSelectedIds(next);
                    }}
                  />
                </th>
                <th className="py-2.5 pr-3 font-medium">Company / Career URL</th>
                <th className="py-2.5 pr-3 font-medium">ATS / Group</th>
                <th className="py-2.5 pr-3 font-medium">Last Test</th>
                <th className="py-2.5 pr-3 font-medium">Synced Jobs</th>
                <th className="py-2.5 pr-4 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {loading && !data ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-zinc-500">
                    Loading Career Pages...
                  </td>
                </tr>
              ) : !data?.items?.length ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-zinc-500">
                    No saved Career Pages yet. Add one-by-one or paste a bulk list above.
                  </td>
                </tr>
              ) : (
                data.items.map((row) => (
                  <tr key={row.id} className="hover:bg-zinc-800/30">
                    <td className="py-3 pl-4 pr-2">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedIds[row.id])}
                        onChange={(e) =>
                          setSelectedIds((prev) => ({ ...prev, [row.id]: e.target.checked }))
                        }
                      />
                    </td>
                    <td className="py-3 pr-3 max-w-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-zinc-100">{row.companyName}</span>
                        {!row.isActive && <StatusPill tone="warning">Paused</StatusPill>}
                      </div>
                      <a
                        href={safeHref(row.url) ?? '#'}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 truncate max-w-xs text-[11px] text-sky-400 hover:underline"
                      >
                        {row.url}
                        <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                      </a>
                    </td>
                    <td className="py-3 pr-3 space-y-1">
                      <StatusPill tone="info">{row.platform}</StatusPill>
                      {row.syncGroup && (
                        <div className="text-[11px] text-zinc-400">{row.syncGroup}</div>
                      )}
                    </td>
                    <td className="py-3 pr-3 max-w-xs">
                      {row.lastTestedAt ? (
                        <>
                          <StatusPill tone={row.lastTestOk ? 'success' : 'danger'} dot>
                            {row.lastTestOk ? `${row.lastTestJobsCount ?? 0} live` : 'Failed'}
                          </StatusPill>
                          {row.lastTestMessage && (
                            <p className="mt-0.5 truncate text-[11px] text-zinc-500" title={row.lastTestMessage}>
                              {row.lastTestMessage}
                            </p>
                          )}
                        </>
                      ) : (
                        <span className="text-zinc-500">Not tested</span>
                      )}
                    </td>
                    <td className="py-3 pr-3">
                      <div className="tabular-nums font-medium text-white">
                        {row.totalSyncedCount} total
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        {row.lastSyncedAt
                          ? `+${row.lastSyncedInserted ?? 0} new / ${row.lastSyncedSkipped ?? 0} dupes · ${formatRelativeTime(row.lastSyncedAt)}`
                          : 'Never synced'}
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <ActionButton
                          variant="ghost"
                          size="sm"
                          disabled={rowBusyId === row.id}
                          onClick={() => void handleTestRow(row)}
                          title="Test career URL"
                        >
                          <FlaskConical className="h-3.5 w-3.5" />
                        </ActionButton>
                        <ActionButton
                          variant="secondary"
                          size="sm"
                          disabled={rowBusyId === row.id}
                          onClick={() => void handleSyncRow(row)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Sync
                        </ActionButton>
                        <ActionButton
                          variant="ghost"
                          size="sm"
                          disabled={rowBusyId === row.id}
                          onClick={() => void handleToggleActive(row)}
                        >
                          {row.isActive ? 'Pause' : 'Resume'}
                        </ActionButton>
                        <ActionButton
                          variant="ghost"
                          size="sm"
                          disabled={rowBusyId === row.id}
                          onClick={() => void handleDeleteRow(row)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-red-400" />
                        </ActionButton>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
