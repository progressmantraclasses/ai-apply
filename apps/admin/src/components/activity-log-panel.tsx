'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Chrome,
  Globe,
  Pause,
  Play,
  Search,
  Server,
} from 'lucide-react';
import { adminFetch } from '@/lib/admin-api';
import {
  ActionButton,
  Panel,
  StatusPill,
  cn,
  formatDateTime,
  formatRelativeTime,
} from './ui';

export interface UnifiedActivityEvent {
  id: string;
  type:
    | 'APPLICATION'
    | 'EXTENSION_AUTOFILL'
    | 'AI_CALL'
    | 'PAYMENT'
    | 'USER_SIGNUP'
    | 'JOB_INGESTED';
  surface: 'EXTENSION' | 'WEB' | 'SYSTEM';
  timestamp: string;
  actorEmail: string | null;
  actorUserId: string | null;
  title: string;
  subtitle: string;
  status: string;
  badgeTone: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
  metadata: Record<string, unknown>;
}

interface ActivityResponse {
  events: UnifiedActivityEvent[];
  nextBefore: string | null;
  hasMore: boolean;
  queryTimeMs: number;
}

const EVENT_TYPES = [
  { id: 'ALL', label: 'All Events' },
  { id: 'EXTENSION_AUTOFILL', label: 'Autofills' },
  { id: 'APPLICATION', label: 'Applications' },
  { id: 'AI_CALL', label: 'AI Calls' },
  { id: 'PAYMENT', label: 'Payments' },
  { id: 'USER_SIGNUP', label: 'Signups' },
  { id: 'JOB_INGESTED', label: 'Jobs' },
] as const;

export function ActivityLogPanel({
  onSelectUser,
  refreshSignal,
}: {
  onSelectUser: (userId: string) => void;
  refreshSignal: number;
}) {
  const [events, setEvents] = useState<UnifiedActivityEvent[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [queryTimeMs, setQueryTimeMs] = useState<number | null>(null);

  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [surfaceFilter, setSurfaceFilter] = useState<string>('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [livePolling, setLivePolling] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchFeed = useCallback(
    async (opts?: { before?: string | null; append?: boolean }) => {
      const append = Boolean(opts?.append);
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const qs = new URLSearchParams();
        qs.set('limit', '35');
        if (typeFilter !== 'ALL') qs.set('type', typeFilter);
        if (surfaceFilter !== 'ALL') qs.set('surface', surfaceFilter);
        if (appliedSearch) qs.set('q', appliedSearch);
        if (opts?.before) qs.set('before', opts.before);

        const res = await adminFetch<ActivityResponse>(`/admin/activity?${qs.toString()}`);
        setEvents((prev) => (append ? [...prev, ...res.events] : res.events));
        setNextBefore(res.nextBefore);
        setHasMore(res.hasMore);
        setQueryTimeMs(res.queryTimeMs);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to fetch activity log');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [appliedSearch, surfaceFilter, typeFilter],
  );

  useEffect(() => {
    void fetchFeed({ append: false });
  }, [fetchFeed, refreshSignal]);

  useEffect(() => {
    if (!livePolling) return;
    const timer = setInterval(() => {
      void fetchFeed({ append: false });
    }, 10_000);
    return () => clearInterval(timer);
  }, [livePolling, fetchFeed]);

  const typeLabel: Record<UnifiedActivityEvent['type'], string> = {
    EXTENSION_AUTOFILL: 'Autofill',
    APPLICATION: 'Application',
    AI_CALL: 'AI Call',
    PAYMENT: 'Payment',
    USER_SIGNUP: 'Signup',
    JOB_INGESTED: 'Job',
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <Panel className="p-4 space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedSearch(searchInput.trim());
            }}
            className="flex flex-1 gap-2 max-w-lg"
          >
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
              <input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search user email, ATS platform, company, AI model, order ID..."
                className="h-9 w-full rounded-md border border-zinc-800 bg-zinc-950 pl-9 pr-3 text-xs text-zinc-100 outline-none focus:border-zinc-500"
              />
            </div>
            <ActionButton type="submit" variant="secondary" size="md">
              Filter
            </ActionButton>
            {appliedSearch ? (
              <ActionButton
                type="button"
                variant="ghost"
                size="md"
                onClick={() => {
                  setSearchInput('');
                  setAppliedSearch('');
                }}
              >
                Clear
              </ActionButton>
            ) : null}
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
              {(['ALL', 'EXTENSION', 'WEB', 'SYSTEM'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSurfaceFilter(s)}
                  className={cn(
                    'rounded px-2.5 py-1 text-[11px] font-medium transition',
                    surfaceFilter === s
                      ? 'bg-zinc-800 text-white'
                      : 'text-zinc-400 hover:text-zinc-200',
                  )}
                >
                  {s === 'ALL' ? 'All Surfaces' : s === 'EXTENSION' ? 'Extension' : s === 'WEB' ? 'Web' : 'System'}
                </button>
              ))}
            </div>

            <ActionButton
              variant={livePolling ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setLivePolling((prev) => !prev)}
            >
              {livePolling ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {livePolling ? 'Live (10s)' : 'Auto-Refresh'}
            </ActionButton>
          </div>
        </div>

        {/* Event Type Pills + Query Timing */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-3">
          <div className="flex flex-wrap gap-1.5">
            {EVENT_TYPES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTypeFilter(t.id)}
                className={cn(
                  'rounded-md border px-2.5 py-1 text-[11px] font-medium transition',
                  typeFilter === t.id
                    ? 'border-zinc-600 bg-zinc-800 text-white'
                    : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          {queryTimeMs !== null ? (
            <span className="text-[11px] tabular-nums text-zinc-500">
              {events.length} events · {queryTimeMs} ms
            </span>
          ) : null}
        </div>
      </Panel>

      {error ? (
        <Panel className="border-red-500/30 bg-red-500/10 p-4 text-xs text-red-300">{error}</Panel>
      ) : null}

      {/* Chronological Timeline Table */}
      <Panel className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-800/80 bg-zinc-950/40 text-zinc-400">
                <th className="py-2.5 pl-4 pr-3 font-medium">Time</th>
                <th className="py-2.5 pr-3 font-medium">Type</th>
                <th className="py-2.5 pr-3 font-medium">Surface</th>
                <th className="py-2.5 pr-3 font-medium">Actor</th>
                <th className="py-2.5 pr-3 font-medium">Event</th>
                <th className="py-2.5 pr-3 font-medium">Status</th>
                <th className="py-2.5 pr-4 text-right font-medium">Payload</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {loading && events.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-zinc-500">
                    Loading unified event stream...
                  </td>
                </tr>
              ) : events.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-zinc-500">
                    No activity matching current filters.
                  </td>
                </tr>
              ) : (
                events.map((ev) => {
                  const isExpanded = expandedId === ev.id;
                  return (
                    <React.Fragment key={ev.id}>
                      <tr className="transition hover:bg-zinc-800/30">
                        <td className="py-2.5 pl-4 pr-3 whitespace-nowrap tabular-nums text-zinc-400">
                          <div>{formatRelativeTime(ev.timestamp)}</div>
                          <div className="text-[10px] text-zinc-500">
                            {formatDateTime(ev.timestamp)}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <StatusPill tone="neutral">{typeLabel[ev.type]}</StatusPill>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          {ev.surface === 'EXTENSION' ? (
                            <StatusPill tone="info">
                              <Chrome className="h-3 w-3" />
                              Ext
                            </StatusPill>
                          ) : ev.surface === 'WEB' ? (
                            <StatusPill tone="neutral">
                              <Globe className="h-3 w-3" />
                              Web
                            </StatusPill>
                          ) : (
                            <StatusPill tone="neutral">
                              <Server className="h-3 w-3" />
                              Sys
                            </StatusPill>
                          )}
                        </td>
                        <td className="py-2.5 pr-3">
                          {ev.actorEmail && ev.actorUserId ? (
                            <button
                              type="button"
                              onClick={() => onSelectUser(ev.actorUserId as string)}
                              className="font-medium text-zinc-200 hover:underline text-left"
                            >
                              {ev.actorEmail}
                            </button>
                          ) : (
                            <span className="text-zinc-500">System</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 max-w-md">
                          <div className="truncate font-medium text-zinc-100">{ev.title}</div>
                          <div className="truncate text-[11px] text-zinc-500">{ev.subtitle}</div>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <StatusPill tone={ev.badgeTone}>{ev.status}</StatusPill>
                        </td>
                        <td className="py-2.5 pr-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : ev.id)}
                            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3 w-3" />
                            ) : (
                              <ChevronRight className="h-3 w-3" />
                            )}
                            JSON
                          </button>
                        </td>
                      </tr>
                      {isExpanded ? (
                        <tr className="bg-zinc-950/70">
                          <td colSpan={7} className="px-4 py-3">
                            <pre className="overflow-x-auto rounded border border-zinc-800 bg-zinc-950 p-3 font-mono text-[11px] text-zinc-300">
                              {JSON.stringify(ev.metadata, null, 2)}
                            </pre>
                          </td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {hasMore && nextBefore ? (
          <div className="flex items-center justify-center border-t border-zinc-800/80 p-3">
            <ActionButton
              variant="secondary"
              size="sm"
              disabled={loadingMore}
              onClick={() => void fetchFeed({ before: nextBefore, append: true })}
            >
              {loadingMore ? 'Loading older events...' : 'Load Older Events'}
            </ActionButton>
          </div>
        ) : null}
      </Panel>
    </div>
  );
}
