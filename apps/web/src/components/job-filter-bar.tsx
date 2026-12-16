'use client';

import React from 'react';
import { JOB_FILTER_TYPES, describeJobLevel, type JobLevelInfo } from '@applypilot/config';
import { cn } from '@/components/ui';
import { useJobFilter } from '@/lib/job-filter';

const EXPERIENCE_OPTIONS = [0, 1, 2, 3, 4, 5, 7, 10];

/**
 * Job type (internship / fresher / full-time) and "my experience" filter. The same selection applies everywhere jobs
 * are listed or searched.
 */
export function JobFilterBar({ profileYears, className }: { profileYears?: number | null; className?: string }) {
  const { filter, toggleType, setExperience, clear, active } = useJobFilter();
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)} role="group" aria-label="Job type and experience filter">
      {JOB_FILTER_TYPES.map((t) => {
        const on = filter.types.includes(t.value);
        return (
          <button
            key={t.value}
            type="button"
            title={t.hint}
            aria-pressed={on}
            onClick={() => toggleType(t.value)}
            className={cn(
              'rounded-full border px-3.5 py-1.5 text-sm font-medium transition',
              on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        );
      })}
      <label className="ml-1 inline-flex items-center gap-2 text-sm text-muted-foreground">
        My experience
        <select
          value={filter.experience ?? ''}
          onChange={(e) => setExperience(e.target.value === '' ? null : Number(e.target.value))}
          className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-foreground"
        >
          <option value="">Any</option>
          {EXPERIENCE_OPTIONS.map((y) => (
            <option key={y} value={y}>
              {y === 0 ? 'Fresher (0 yrs)' : y === 10 ? '10+ yrs' : `${y} yrs`}
            </option>
          ))}
        </select>
      </label>
      {profileYears != null && filter.experience !== Math.round(profileYears) && (
        <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => setExperience(Math.round(profileYears))}>
          Use my profile ({Math.round(profileYears)} yrs)
        </button>
      )}
      {active && (
        <button type="button" className="text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={clear}>
          Clear
        </button>
      )}
    </div>
  );
}

/** Small label under a job: "Internship", "Fresher friendly, 0-1 yrs", "3+ yrs". Empty when the posting does not say. */
export function JobLevelLabel({ job, className }: { job: { jobType?: string | null; careerLevel?: string | null; minExperience?: number | null; maxExperience?: number | null; fresherFriendly?: boolean }; className?: string }) {
  const info: JobLevelInfo = {
    jobType: (job.jobType as JobLevelInfo['jobType']) ?? 'UNKNOWN',
    careerLevel: (job.careerLevel as JobLevelInfo['careerLevel']) ?? 'UNKNOWN',
    minYears: job.minExperience ?? null,
    maxYears: job.maxExperience ?? null,
    fresherFriendly: Boolean(job.fresherFriendly),
  };
  const text = describeJobLevel(info);
  if (!text) return null;
  const good = info.careerLevel === 'INTERN' || info.fresherFriendly;
  return (
    <span className={cn('rounded-md px-2 py-1', good ? 'bg-emerald-500/10 font-medium text-emerald-600 dark:text-emerald-400' : 'bg-muted', className)}>{text}</span>
  );
}
