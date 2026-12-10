'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { adminFetch } from '@/lib/admin-api';
import { ActionButton, formatDateTime, Panel } from './ui';

interface AuditEntry {
  id: string;
  adminEmail: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  ip: string | null;
  createdAt: string;
}

interface AuditPage {
  items: AuditEntry[];
  hasMore: boolean;
  nextBefore: string | null;
}

/** Who did what in the admin panel. Read-only, newest first. */
export function AdminAuditLogPanel({ refreshSignal }: { refreshSignal: number }) {
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (before?: string | null) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({ limit: '30' });
        if (before) qs.set('before', before);
        if (query) qs.set('q', query);
        const page = await adminFetch<AuditPage>('/admin/audit-log?' + qs.toString());
        setItems((prev) => (before ? [...prev, ...page.items] : page.items));
        setNext(page.hasMore ? page.nextBefore : null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load the audit log.');
      } finally {
        setLoading(false);
      }
    },
    [query],
  );

  useEffect(() => {
    void load(null);
  }, [load, refreshSignal]);

  return (
    <Panel className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 p-4">
        <div>
          <h3 className="text-sm font-medium text-white">Admin audit log</h3>
          <p className="text-[11px] text-zinc-500">Every change and every look at candidate details made from this panel.</p>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q.trim());
          }}
          className="flex gap-2"
        >
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter by admin email or target id…"
            className="h-9 w-64 rounded-md border border-zinc-800 bg-zinc-950 px-3 text-xs text-zinc-100 outline-none focus:border-zinc-500"
          />
          <ActionButton type="submit" variant="secondary" size="md">
            Filter
          </ActionButton>
        </form>
      </div>
      {error && <div className="border-b border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">{error}</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-zinc-800/80 bg-zinc-900/40 text-zinc-400">
            <tr>
              <th className="px-4 py-3 font-medium">When</th>
              <th className="px-4 py-3 font-medium">Admin</th>
              <th className="px-4 py-3 font-medium">Action</th>
              <th className="px-4 py-3 font-medium">Target</th>
              <th className="px-4 py-3 font-medium">IP</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800/60">
            {items.map((e) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap px-4 py-2.5 text-zinc-400">{formatDateTime(e.createdAt)}</td>
                <td className="px-4 py-2.5 text-zinc-200">{e.adminEmail}</td>
                <td className="px-4 py-2.5 font-mono text-[11px] text-sky-300">{e.action}</td>
                <td className="max-w-[220px] truncate px-4 py-2.5 font-mono text-[11px] text-zinc-400">
                  {e.targetType ? e.targetType + (e.targetId ? ':' + e.targetId : '') : '—'}
                </td>
                <td className="px-4 py-2.5 font-mono text-[11px] text-zinc-500">{e.ip || '—'}</td>
              </tr>
            ))}
            {!loading && items.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-zinc-500">
                  No admin actions recorded yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {next && (
        <div className="border-t border-zinc-800/80 p-3 text-center">
          <ActionButton variant="secondary" size="sm" disabled={loading} onClick={() => void load(next)}>
            Load older
          </ActionButton>
        </div>
      )}
    </Panel>
  );
}
