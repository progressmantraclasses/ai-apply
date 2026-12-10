'use client';

import React from 'react';
import { cn } from './ui';

export interface SeriesPoint {
  date: string;
  [key: string]: string | number;
}

/** Small dependency-free bar chart: one bar per day, hover for the exact value. */
export function BarSeries({
  data,
  valueKey,
  color = 'bg-sky-500',
  format = (n: number) => String(n),
  height = 120,
}: {
  data: SeriesPoint[];
  valueKey: string;
  color?: string;
  format?: (n: number) => string;
  height?: number;
}) {
  const max = Math.max(1, ...data.map((d) => Number(d[valueKey] ?? 0)));
  return (
    <div>
      <div className="flex items-end gap-[2px]" style={{ height }} role="img" aria-label={`Daily ${valueKey}`}>
        {data.map((d) => {
          const v = Number(d[valueKey] ?? 0);
          return (
            <div key={d.date} className="group relative flex h-full flex-1 items-end">
              <div
                className={cn('w-full rounded-t-sm opacity-80 transition group-hover:opacity-100', color)}
                style={{ height: v === 0 ? 2 : Math.max(4, (v / max) * 100) + '%' }}
              />
              <div className="pointer-events-none absolute -top-8 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded bg-zinc-800 px-2 py-1 text-[10px] text-zinc-100 group-hover:block">
                {d.date.slice(5)} · {format(v)}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-zinc-500">
        <span>{data[0]?.date.slice(5)}</span>
        <span>{data[data.length - 1]?.date.slice(5)}</span>
      </div>
    </div>
  );
}

/** Horizontal share bars for a breakdown (plan, role, status...). */
export function Breakdown({
  rows,
  format = (n: number) => String(n),
  tone = 'bg-emerald-500',
}: {
  rows: Array<{ key: string; count: number; amount?: number }>;
  format?: (n: number) => string;
  tone?: string;
}) {
  const total = Math.max(1, rows.reduce((a, r) => a + r.count, 0));
  if (rows.length === 0) return <p className="text-xs text-zinc-500">No data in this period.</p>;
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.key} className="text-xs">
          <div className="mb-1 flex justify-between text-zinc-300">
            <span>{r.key.replace(/_/g, ' ')}</span>
            <span className="tabular-nums text-zinc-400">
              {format(r.count)}
              {r.amount !== undefined ? ' · ₹' + new Intl.NumberFormat('en-IN').format(r.amount) : ''} ·{' '}
              {Math.round((r.count / total) * 100)}%
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded bg-zinc-800">
            <div className={cn('h-full rounded', tone)} style={{ width: (r.count / total) * 100 + '%' }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Stat({ label, value, hint, tone = 'text-white' }: { label: string; value: React.ReactNode; hint?: string; tone?: string }) {
  return (
    <div className="p-4">
      <p className="text-[11px] text-zinc-500">{label}</p>
      <p className={cn('mt-1 text-xl font-semibold tabular-nums', tone)}>{value}</p>
      {hint ? <p className="mt-0.5 text-[10px] text-zinc-500">{hint}</p> : null}
    </div>
  );
}

export const WINDOWS = [7, 30, 90] as const;

export function WindowPicker({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900/70 p-1 text-xs">
      {WINDOWS.map((d) => (
        <button
          key={d}
          type="button"
          onClick={() => onChange(d)}
          className={cn(
            'rounded-md px-3 py-1.5 font-medium transition',
            value === d ? 'bg-zinc-100 text-zinc-950' : 'text-zinc-400 hover:text-zinc-200',
          )}
        >
          {d} days
        </button>
      ))}
    </div>
  );
}
