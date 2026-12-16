'use client';

import { useCallback, useSyncExternalStore } from 'react';
import type { JobFilter, JobFilterType } from '@applypilot/config';

/**
 * The candidate's job-type / experience filter. One shared store (kept in localStorage) so the filter set on the
 * dashboard also applies on Discover, Job Board, Recommended and Startup boards, and survives reloads.
 */
const KEY = 'applypilot_job_filter_v1';
const EMPTY: JobFilter = { types: [], experience: null };

let state: JobFilter = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === 'undefined') return;
  loaded = true;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<JobFilter>;
    const types = Array.isArray(parsed.types) ? (parsed.types.filter((t) => ['INTERNSHIP', 'FRESHER', 'FULL_TIME'].includes(t)) as JobFilterType[]) : [];
    const exp = typeof parsed.experience === 'number' && Number.isFinite(parsed.experience) ? parsed.experience : null;
    state = { types, experience: exp };
  } catch {
    // unreadable storage: start with no filter
  }
}

function set(next: JobFilter) {
  state = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // storage blocked: the filter still works for this session
  }
  listeners.forEach((l) => l());
}

function subscribe(cb: () => void) {
  load();
  listeners.add(cb);
  // other tabs
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      loaded = false;
      load();
      cb();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener('storage', onStorage);
  };
}

export function useJobFilter() {
  const filter = useSyncExternalStore(
    subscribe,
    () => {
      load();
      return state;
    },
    () => EMPTY,
  );
  const toggleType = useCallback((t: JobFilterType) => {
    const has = state.types.includes(t);
    set({ ...state, types: has ? state.types.filter((x) => x !== t) : [...state.types, t] });
  }, []);
  const setExperience = useCallback((years: number | null) => set({ ...state, experience: years }), []);
  const clear = useCallback(() => set(EMPTY), []);
  return { filter, toggleType, setExperience, clear, active: filter.types.length > 0 || filter.experience != null };
}

/** Query-string parameters understood by /jobs, /jobs/board and /matching/recommendations. */
export function jobFilterParams(f: JobFilter): Record<string, string> {
  const out: Record<string, string> = {};
  if (f.types.length) out.jobTypes = f.types.join(',');
  if (f.experience != null) out.experience = String(f.experience);
  return out;
}

export function appendJobFilter(params: URLSearchParams, f: JobFilter): URLSearchParams {
  for (const [k, v] of Object.entries(jobFilterParams(f))) params.set(k, v);
  return params;
}
