import type { UserRole } from '@applypilot/shared-types';

export interface JobAccessShape {
  approvalStatus?: string | null;
  recruiterUserId?: string | null;
  metadata?: unknown;
}

/**
 * Returns true when a user is allowed to read/tailor/match/apply to a job:
 * - ADMIN can access all jobs.
 * - Approved jobs (or legacy rows without approvalStatus) are public to authenticated users.
 * - Recruiter-owned unapproved jobs are visible only to their owning recruiter.
 * - Extension/URL-captured unapproved jobs are visible only to the user who captured them.
 */
export function canUserAccessJob(
  job: JobAccessShape | null | undefined,
  userId?: string,
  role?: UserRole | string,
): boolean {
  if (!job) return false;
  if (role === 'ADMIN') return true;
  if (!job.approvalStatus || job.approvalStatus === 'APPROVED') return true;
  if (userId && job.recruiterUserId && job.recruiterUserId === userId) return true;
  if (userId && job.metadata && typeof job.metadata === 'object' && !Array.isArray(job.metadata)) {
    const capturedBy = (job.metadata as Record<string, unknown>).capturedByUserId;
    if (typeof capturedBy === 'string' && capturedBy === userId) return true;
  }
  return false;
}

export function clampPage(raw?: string | number, fallback = 1, max = 1000): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.min(Math.floor(num), max);
}
