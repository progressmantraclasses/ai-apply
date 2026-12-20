import type { CandidateProfileDto } from '@applypilot/shared-types';

export interface CompletenessItem {
  key: string;
  label: string;
  weight: number;
  done: boolean;
  hint: string;
}

export interface Completeness {
  percent: number;
  level: 'LOW' | 'GOOD' | 'STRONG';
  items: CompletenessItem[];
  /** The three highest-value things still missing. */
  nextSteps: CompletenessItem[];
}

/** How ready the profile is for good matches and clean auto-fill. Weights reflect what matching actually uses. */
export function profileCompleteness(
  profile: Pick<CandidateProfileDto, 'fullName' | 'email' | 'phone' | 'location' | 'currentDesignation' | 'experienceYears' | 'preferences'> & {
    skills?: unknown[];
    educations?: unknown[];
    experiences?: unknown[];
    projects?: unknown[];
  },
  opts: { hasResume: boolean },
): Completeness {
  const prefs = profile.preferences ?? null;
  const skills = profile.skills?.length ?? 0;
  const items: CompletenessItem[] = [
    { key: 'resume', label: 'Resume uploaded', weight: 15, done: opts.hasResume, hint: 'Upload your resume so skills and experience are read automatically.' },
    { key: 'skills', label: 'At least 5 skills', weight: 15, done: skills >= 5, hint: 'Skills are 35% of every match score. Add the tools you really use.' },
    { key: 'targetRoles', label: 'Target roles set', weight: 12, done: (prefs?.targetRoles?.length ?? 0) > 0, hint: 'Tell us which roles you want (e.g. Software Engineer, Data Analyst) so the wrong fields stop showing.' },
    { key: 'locations', label: 'Preferred cities set', weight: 10, done: (prefs?.preferredJobLocations?.length ?? 0) > 0 || !!profile.location, hint: 'Add the cities you can work in, or choose remote.' },
    { key: 'experience', label: 'Experience years filled', weight: 8, done: profile.experienceYears !== null && profile.experienceYears !== undefined, hint: 'Enter 0 if you are a fresher. This is how fresher-friendly jobs are found.' },
    { key: 'education', label: 'Education added', weight: 8, done: (profile.educations?.length ?? 0) > 0, hint: 'Add your degree and college.' },
    { key: 'projects', label: 'A project or experience added', weight: 8, done: (profile.projects?.length ?? 0) + (profile.experiences?.length ?? 0) > 0, hint: 'Projects and internships give the AI real facts to write from.' },
    { key: 'contact', label: 'Phone and email', weight: 6, done: !!profile.phone && !!profile.email, hint: 'Needed to fill application forms.' },
    { key: 'employmentTypes', label: 'Job type preference', weight: 5, done: (prefs?.preferredEmploymentTypes?.length ?? 0) > 0, hint: 'Pick internship, full-time, or both.' },
    { key: 'academics', label: 'Marks and batch year', weight: 5, done: !!prefs?.academics?.batchYear && prefs?.academics?.cgpa !== undefined, hint: 'Lets us tell you if you are eligible before you apply.' },
    { key: 'money', label: 'Minimum pay or stipend', weight: 4, done: !!prefs?.search?.minSalary || !!prefs?.search?.minStipend, hint: 'Hide jobs that pay below what you will accept.' },
    { key: 'screening', label: 'Screening answers', weight: 4, done: !!prefs?.screening?.willingToRelocate && !!prefs?.screening?.authorizedToWork, hint: 'Relocation and work authorisation are asked on almost every form.' },
  ];
  const total = items.reduce((n, i) => n + i.weight, 0);
  const got = items.filter((i) => i.done).reduce((n, i) => n + i.weight, 0);
  const percent = Math.round((got / total) * 100);
  return {
    percent,
    level: percent >= 85 ? 'STRONG' : percent >= 60 ? 'GOOD' : 'LOW',
    items,
    nextSteps: items.filter((i) => !i.done).sort((a, b) => b.weight - a.weight).slice(0, 3),
  };
}
