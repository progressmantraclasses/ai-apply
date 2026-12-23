'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AchievementDto,
  CandidateProfileDto,
  CertificationDto,
  EducationDto,
  ExperienceDto,
  ProjectDto,
  ResumeDto,
} from '@applypilot/shared-types';
import { AppGate } from '@/components/app-gate';
import { Badge, Button, Card, Input, Skeleton, Textarea } from '@/components/ui';
import { WritingProfileEditor, type WritingPrefs } from '@/components/writing-profile-editor';
import { SearchPreferencesEditor, type SearchPrefs } from '@/components/search-preferences-editor';
import { ProfileAutofillSection, type ProfileAutofillValue } from '@/components/profile-autofill-section';
import { apiFetch } from '@/lib/api';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const EMPLOYMENT_TYPES = ['Full-time', 'Internship', 'Part-time', 'Contract', 'Freelance'];

function parseDateParts(value?: string | null): { day: string; month: string; year: string } {
  if (!value) return { day: '', month: '', year: '' };
  const year = value.match(/\b(19|20)\d{2}\b/)?.[0] ?? '';
  const month =
    MONTHS.find((m) => value.toLowerCase().includes(m.toLowerCase().slice(0, 3))) ?? '';
  const dayMatch = value.match(/(?:^|\s)([0-2]?\d|3[01])(?=\s+[A-Za-z])/);
  return { day: dayMatch?.[1] ?? '', month, year };
}

function formatDateParts(day: string, month: string, year: string): string {
  return [day.trim(), month.trim(), year.trim()].filter(Boolean).join(' ');
}

function DatePartsPicker({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value?: string | null;
  disabled?: boolean;
  onChange: (formatted: string) => void;
}) {
  const parsed = parseDateParts(value);
  return (
    <div className="space-y-1">
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      <div className="grid grid-cols-3 gap-1.5">
        <Input
          type="number"
          min={1}
          max={31}
          disabled={disabled}
          placeholder="Day"
          value={parsed.day}
          onChange={(e) => onChange(formatDateParts(e.target.value, parsed.month, parsed.year))}
        />
        <select
          disabled={disabled}
          value={parsed.month}
          onChange={(e) => onChange(formatDateParts(parsed.day, e.target.value, parsed.year))}
          className="h-10 rounded-lg border border-border bg-background px-2 text-xs disabled:opacity-50"
        >
          <option value="">Month</option>
          {MONTHS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <Input
          type="number"
          min={1970}
          max={2035}
          disabled={disabled}
          placeholder="Year"
          value={parsed.year}
          onChange={(e) => onChange(formatDateParts(parsed.day, parsed.month, e.target.value))}
        />
      </div>
    </div>
  );
}

export default function CandidateProfilePage() {
  return (
    <AppGate>
      <ProfileEditor />
    </AppGate>
  );
}

function ProfileEditor() {
  const queryClient = useQueryClient();
  const { data: profiles = [], isLoading } = useQuery({
    queryKey: ['profiles'],
    queryFn: () => apiFetch<CandidateProfileDto[]>('/profiles'),
  });

  const { data: resumes = [] } = useQuery({
    queryKey: ['resumes'],
    queryFn: () => apiFetch<ResumeDto[]>('/resumes'),
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedResumeId, setSelectedResumeId] = useState<string>('');
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    location: '',
    linkedinUrl: '',
    githubUrl: '',
    portfolioUrl: '',
    currentDesignation: '',
    experienceYears: '0',
    expectedSalary: '',
    noticePeriod: '',
    skillsText: '',
    preferredLocations: '',
    preferredWorkModes: 'Remote, Hybrid',
    preferredEmploymentTypes: 'Full-time',
    targetRoles: '',
  });
  const [experiences, setExperiences] = useState<ExperienceDto[]>([]);
  const [educations, setEducations] = useState<EducationDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [certifications, setCertifications] = useState<CertificationDto[]>([]);
  const [achievements, setAchievements] = useState<AchievementDto[]>([]);
  const [writingPrefs, setWritingPrefs] = useState<WritingPrefs>({});
  const [searchPrefs, setSearchPrefs] = useState<SearchPrefs>({});
  const [autofillPrefs, setAutofillPrefs] = useState<ProfileAutofillValue>({});
  const [message, setMessage] = useState<string | null>(null);

  const activeProfile = profiles.find((p) => p.id === selectedId) ?? profiles[0] ?? null;
  const defaultResume = resumes.find((r) => r.isDefault) ?? resumes[0] ?? null;

  useEffect(() => {
    if (resumes.length > 0 && !selectedResumeId) {
      setSelectedResumeId((defaultResume ?? resumes[0]).id);
    }
  }, [resumes.length]);

  useEffect(() => {
    if (activeProfile) {
      setSelectedId(activeProfile.id);
      setForm({
        fullName: activeProfile.fullName || '',
        email: activeProfile.email || '',
        phone: activeProfile.phone || '',
        location: activeProfile.location || '',
        linkedinUrl: activeProfile.linkedinUrl || '',
        githubUrl: activeProfile.githubUrl || '',
        portfolioUrl: activeProfile.portfolioUrl || '',
        currentDesignation: activeProfile.currentDesignation || '',
        experienceYears: String(activeProfile.experienceYears ?? 0),
        expectedSalary: activeProfile.expectedSalary || '',
        noticePeriod: activeProfile.noticePeriod || '',
        skillsText: (activeProfile.skills ?? []).map((s) => s.name).join(', '),
        preferredLocations: (activeProfile.preferences?.preferredJobLocations ?? []).join(', '),
        preferredWorkModes: (activeProfile.preferences?.preferredWorkModes ?? []).join(', '),
        preferredEmploymentTypes: (activeProfile.preferences?.preferredEmploymentTypes ?? []).join(', '),
        targetRoles: (activeProfile.preferences?.targetRoles ?? []).join(', '),
      });
      setExperiences(activeProfile.experiences ?? []);
      setEducations(activeProfile.educations ?? []);
      setProjects(activeProfile.projects ?? []);
      setCertifications(activeProfile.certifications ?? []);
      setAchievements(activeProfile.achievements ?? []);
      setWritingPrefs({ screening: activeProfile.preferences?.screening, writing: activeProfile.preferences?.writing });
      setSearchPrefs({ search: activeProfile.preferences?.search, academics: activeProfile.preferences?.academics });
      setAutofillPrefs({
        personal: activeProfile.preferences?.personal,
        address: activeProfile.preferences?.address,
        eeo: activeProfile.preferences?.eeo,
        links: activeProfile.preferences?.links,
        other: activeProfile.preferences?.other,
        screening: activeProfile.preferences?.screening,
        autofillDisabledFields: activeProfile.preferences?.autofillDisabledFields ?? [],
      });
    }
  }, [activeProfile?.id]);

  const applyParsedResumeToForm = (resume: ResumeDto) => {
    const parsed = resume.parsedData;
    if (!parsed) {
      setMessage(`"${resume.fileName}" has no parsed data yet. Re-parse it in Resumes.`);
      return;
    }
    setForm((prev) => ({
      ...prev,
      fullName: parsed.fullName || prev.fullName,
      email: parsed.email || prev.email,
      phone: parsed.phone || prev.phone,
      location: parsed.location || prev.location,
      linkedinUrl: parsed.linkedinUrl || prev.linkedinUrl,
      githubUrl: parsed.githubUrl || prev.githubUrl,
      portfolioUrl: parsed.portfolioUrl || prev.portfolioUrl,
      currentDesignation: parsed.currentDesignation || prev.currentDesignation,
      experienceYears:
        parsed.experienceYears !== undefined ? String(parsed.experienceYears) : prev.experienceYears,
      skillsText:
        parsed.skills?.length
          ? Array.from(
              new Set([
                ...parsed.skills,
                ...prev.skillsText.split(',').map((s) => s.trim()).filter(Boolean),
              ]),
            ).join(', ')
          : prev.skillsText,
    }));
    if (parsed.experiences?.length) setExperiences(parsed.experiences);
    if (parsed.educations?.length) setEducations(parsed.educations);
    if (parsed.projects?.length) setProjects(parsed.projects);
    setMessage(
      `Loaded profile, experience & college details from "${resume.fileName}". Review and click Save Profile Changes.`,
    );
  };

  const uploadAndFillMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('isDefault', 'true');
      if (activeProfile?.id) formData.append('profileId', activeProfile.id);
      return apiFetch<ResumeDto>('/resumes/upload', {
        method: 'POST',
        body: formData,
      });
    },
    onSuccess: (created) => {
      setSelectedResumeId(created.id);
      void queryClient.invalidateQueries({ queryKey: ['resumes'] });
      applyParsedResumeToForm(created);
    },
    onError: (err) => {
      setMessage(err instanceof Error ? err.message : 'Resume upload failed');
    },
  });

  const saveMutation = useMutation({
    mutationFn: async ({ isNew, setDefault }: { isNew: boolean; setDefault?: boolean }) => {
      const skills = form.skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((name) => ({ name }));

      const payload = {
        fullName: form.fullName,
        email: form.email || null,
        phone: form.phone || null,
        location: form.location || null,
        linkedinUrl: form.linkedinUrl || null,
        githubUrl: form.githubUrl || null,
        portfolioUrl: form.portfolioUrl || null,
        currentDesignation: form.currentDesignation || null,
        experienceYears: Number(form.experienceYears) || 0,
        expectedSalary: form.expectedSalary || null,
        noticePeriod: form.noticePeriod || null,
        isDefault: setDefault ?? (isNew ? profiles.length === 0 : activeProfile?.isDefault),
        skills,
        preferences: {
          // Keep fields this form does not edit (e.g. workAuthorization) instead of dropping them on save.
          ...(activeProfile?.preferences ?? {}),
          screening: {
            ...(activeProfile?.preferences?.screening ?? {}),
            ...(writingPrefs.screening ?? {}),
            ...(autofillPrefs.screening ?? {}),
          },
          personal: autofillPrefs.personal ?? undefined,
          address: autofillPrefs.address ?? undefined,
          eeo: autofillPrefs.eeo ?? undefined,
          links: autofillPrefs.links ?? undefined,
          other: autofillPrefs.other ?? undefined,
          autofillDisabledFields: autofillPrefs.autofillDisabledFields ?? [],
          writing: writingPrefs.writing ?? undefined,
          search: searchPrefs.search ?? undefined,
          academics: searchPrefs.academics ?? undefined,
          targetRoles: form.targetRoles
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean),
          preferredJobLocations: form.preferredLocations
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean),
          preferredWorkModes: form.preferredWorkModes
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean),
          preferredEmploymentTypes: form.preferredEmploymentTypes
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean),
        },
        experiences: experiences
          .filter((e) => e.company.trim() || e.designation.trim())
          .map((e) => ({
            ...e,
            endDate: e.isCurrent ? 'Present' : e.endDate,
          })),
        educations: educations.filter((e) => e.institution.trim() || e.degree.trim()),
        projects: projects.filter((p) => p.title.trim()),
        certifications: certifications.filter((c) => c.name.trim()),
        achievements: achievements.filter((a) => a.title.trim()),
      };

      if (isNew || !activeProfile) {
        return apiFetch<CandidateProfileDto>('/profiles', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      return apiFetch<CandidateProfileDto>(`/profiles/${activeProfile.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (saved) => {
      setSelectedId(saved.id);
      setMessage('Profile, full experience (Intern/Full-time), college dates & projects saved successfully.');
      void queryClient.invalidateQueries({ queryKey: ['profiles'] });
    },
    onError: (err) => {
      setMessage(err instanceof Error ? err.message : 'Failed to save profile');
    },
  });

  const renameProfileMutation = useMutation({
    mutationFn: ({ id, fullName }: { id: string; fullName: string }) =>
      apiFetch<CandidateProfileDto>(`/profiles/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ fullName }),
      }),
    onSuccess: (updated) => {
      setForm((prev) => ({ ...prev, fullName: updated.fullName }));
      setMessage(`Renamed profile version to "${updated.fullName}".`);
      void queryClient.invalidateQueries({ queryKey: ['profiles'] });
    },
  });

  const deleteProfileMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/profiles/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setSelectedId(null);
      setMessage('Profile version deleted.');
      void queryClient.invalidateQueries({ queryKey: ['profiles'] });
    },
    onError: (err) => {
      setMessage(err instanceof Error ? err.message : 'Failed to delete profile');
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Candidate Profile</h1>
          <p className="text-sm text-muted-foreground">
            Source of truth for AI job matching and ATS application autofill.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {profiles.map((p) => (
            <Button
              key={p.id}
              variant={p.id === activeProfile?.id ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setSelectedId(p.id)}
            >
              {p.fullName} {p.isDefault ? '★' : ''}
            </Button>
          ))}
        </div>
      </div>

      {/* Auto-Fill from Resume + Saved PDF Path */}
      <Card className="p-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="space-y-1">
          <p className="text-sm font-semibold">Auto-Fill Profile from Resume (PDF / DOCX)</p>
          <p className="text-xs text-muted-foreground">
            Upload a resume or pick a saved one to automatically extract contact info, skills, experience & college dates.
          </p>
          {defaultResume && (
            <p className="text-xs text-emerald-600 dark:text-emerald-400">
              Default PDF stored at: <code className="rounded bg-muted px-1">{defaultResume.storagePath || defaultResume.fileName}</code> ({defaultResume.fileName}) — auto-attached by Chrome Extension.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {resumes.length > 0 && (
            <>
              <select
                value={selectedResumeId}
                onChange={(e) => setSelectedResumeId(e.target.value)}
                className="h-9 rounded-lg border border-border bg-background px-2.5 text-xs"
              >
                {resumes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.fileName} {r.isDefault ? '(Default)' : ''}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  const found = resumes.find((r) => r.id === selectedResumeId);
                  if (!found) return;
                  // Older parses used rules only (wrong company / missing dates): re-read with the AI first.
                  if (found.parsedData?.parsedBy === 'ai') {
                    applyParsedResumeToForm(found);
                    return;
                  }
                  setMessage('Reading your resume with AI...');
                  try {
                    const fresh = await apiFetch<ResumeDto>(`/resumes/${found.id}/parse`, { method: 'POST' });
                    void queryClient.invalidateQueries({ queryKey: ['resumes'] });
                    applyParsedResumeToForm(fresh);
                  } catch {
                    applyParsedResumeToForm(found);
                  }
                }}
              >
                Fill from Resume
              </Button>
            </>
          )}
          <label className="inline-flex h-9 cursor-pointer items-center rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90">
            <span>{uploadAndFillMutation.isPending ? 'Parsing PDF...' : 'Upload PDF & Auto-Fill'}</span>
            <input
              type="file"
              accept=".pdf,.docx"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  uploadAndFillMutation.mutate(file);
                  e.target.value = '';
                }
              }}
            />
          </label>
        </div>
      </Card>

      {message && (
        <div className="rounded-lg border border-border bg-card px-4 py-2.5 text-sm">{message}</div>
      )}

      <Card className="p-6 space-y-6">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Full Name *</label>
            <Input value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Contact Email</label>
            <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Phone</label>
            <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Location</label>
            <Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Current Designation</label>
            <Input
              value={form.currentDesignation}
              onChange={(e) => setForm({ ...form, currentDesignation: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Total Experience (Years)</label>
            <Input
              type="number"
              step="0.5"
              value={form.experienceYears}
              onChange={(e) => setForm({ ...form, experienceYears: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Expected Salary</label>
            <Input
              value={form.expectedSalary}
              onChange={(e) => setForm({ ...form, expectedSalary: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Notice Period</label>
            <Input value={form.noticePeriod} onChange={(e) => setForm({ ...form, noticePeriod: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">LinkedIn URL</label>
            <Input value={form.linkedinUrl} onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">GitHub URL</label>
            <Input value={form.githubUrl} onChange={(e) => setForm({ ...form, githubUrl: e.target.value })} />
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <label className="text-xs font-medium text-muted-foreground">Portfolio URL</label>
            <Input value={form.portfolioUrl} onChange={(e) => setForm({ ...form, portfolioUrl: e.target.value })} />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">Skills (comma-separated)</label>
          <Input
            value={form.skillsText}
            onChange={(e) => setForm({ ...form, skillsText: e.target.value })}
            placeholder="TypeScript, React, Next.js, Node.js, PostgreSQL, Docker"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">
            Roles I am interested in (used by the extension for recruiter outreach)
          </label>
          <Input
            value={form.targetRoles}
            onChange={(e) => setForm({ ...form, targetRoles: e.target.value })}
            placeholder="Software Developer Intern, Software Developer, AI/ML Engineer, Product Analyst"
          />
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Preferred Locations</label>
            <Input
              value={form.preferredLocations}
              onChange={(e) => setForm({ ...form, preferredLocations: e.target.value })}
              placeholder="Remote, Delhi, Bangalore"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Preferred Work Mode</label>
            <Input
              value={form.preferredWorkModes}
              onChange={(e) => setForm({ ...form, preferredWorkModes: e.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Employment Type</label>
            <Input
              value={form.preferredEmploymentTypes}
              onChange={(e) => setForm({ ...form, preferredEmploymentTypes: e.target.value })}
            />
          </div>
        </div>

        {/* Visual Work Experience Section (Full-time, Internship, Contract, etc.) */}
        <div className="space-y-3 border-t border-border pt-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Work Experience ({experiences.length})</h2>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                setExperiences([
                  ...experiences,
                  { company: '', designation: '', employmentType: 'Full-time', startDate: '', endDate: '', description: '' },
                ])
              }
            >
              + Add Experience
            </Button>
          </div>
          {experiences.map((exp, idx) => (
            <div key={idx} className="rounded-lg border border-border p-4 space-y-3 bg-muted/20">
              <div className="grid gap-3 md:grid-cols-3">
                <Input
                  placeholder="Company (e.g. Acme Tech)"
                  value={exp.company}
                  onChange={(e) => {
                    const next = [...experiences];
                    next[idx] = { ...exp, company: e.target.value };
                    setExperiences(next);
                  }}
                />
                <Input
                  placeholder="Role / Designation (e.g. Backend Intern)"
                  value={exp.designation}
                  onChange={(e) => {
                    const next = [...experiences];
                    next[idx] = { ...exp, designation: e.target.value };
                    setExperiences(next);
                  }}
                />
                <select
                  value={exp.employmentType || 'Full-time'}
                  onChange={(e) => {
                    const next = [...experiences];
                    next[idx] = { ...exp, employmentType: e.target.value };
                    setExperiences(next);
                  }}
                  className="h-10 rounded-lg border border-border bg-background px-3 text-sm"
                >
                  {EMPLOYMENT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <DatePartsPicker
                  label="Start Date (Day / Month / Year)"
                  value={exp.startDate}
                  onChange={(val) => {
                    const next = [...experiences];
                    next[idx] = { ...exp, startDate: val };
                    setExperiences(next);
                  }}
                />
                <DatePartsPicker
                  label="End Date (Day / Month / Year)"
                  value={exp.isCurrent ? '' : exp.endDate}
                  disabled={Boolean(exp.isCurrent)}
                  onChange={(val) => {
                    const next = [...experiences];
                    next[idx] = { ...exp, endDate: val };
                    setExperiences(next);
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={Boolean(exp.isCurrent)}
                    onChange={(e) => {
                      const next = [...experiences];
                      next[idx] = { ...exp, isCurrent: e.target.checked };
                      setExperiences(next);
                    }}
                  />
                  Currently working here (Present)
                </label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setExperiences(experiences.filter((_, i) => i !== idx))}
                >
                  Remove
                </Button>
              </div>
              <Textarea
                rows={3}
                placeholder="Full work details, responsibilities, tech stack, and achievements..."
                value={exp.description || ''}
                onChange={(e) => {
                  const next = [...experiences];
                  next[idx] = { ...exp, description: e.target.value };
                  setExperiences(next);
                }}
              />
            </div>
          ))}
        </div>

        {/* Visual Education / College Section with Day, Month & Year */}
        <div className="space-y-3 border-t border-border pt-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Education / College ({educations.length})</h2>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                setEducations([
                  ...educations,
                  { institution: '', degree: '', fieldOfStudy: '', startDate: '', endDate: '', grade: '' },
                ])
              }
            >
              + Add College / Education
            </Button>
          </div>
          {educations.map((edu, idx) => (
            <div key={idx} className="rounded-lg border border-border p-4 space-y-3 bg-muted/20">
              <div className="grid gap-3 md:grid-cols-3">
                <Input
                  placeholder="School / College / University"
                  value={edu.institution}
                  onChange={(e) => {
                    const next = [...educations];
                    next[idx] = { ...edu, institution: e.target.value };
                    setEducations(next);
                  }}
                />
                <Input
                  placeholder="Degree (e.g. Bachelor's Degree / B.Tech)"
                  value={edu.degree}
                  onChange={(e) => {
                    const next = [...educations];
                    next[idx] = { ...edu, degree: e.target.value };
                    setEducations(next);
                  }}
                />
                <Input
                  placeholder="Discipline / Branch (e.g. Computer Science)"
                  value={edu.fieldOfStudy || ''}
                  onChange={(e) => {
                    const next = [...educations];
                    next[idx] = { ...edu, fieldOfStudy: e.target.value };
                    setEducations(next);
                  }}
                />
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <DatePartsPicker
                  label="College Start Date (Day / Month / Year)"
                  value={edu.startDate}
                  onChange={(val) => {
                    const next = [...educations];
                    next[idx] = { ...edu, startDate: val };
                    setEducations(next);
                  }}
                />
                <DatePartsPicker
                  label="College End / Graduation Date (Day / Month / Year)"
                  value={edu.endDate}
                  onChange={(val) => {
                    const next = [...educations];
                    next[idx] = { ...edu, endDate: val };
                    setEducations(next);
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <Input
                  className="max-w-xs"
                  placeholder="Grade / CGPA (e.g. 8.5 CGPA)"
                  value={edu.grade || ''}
                  onChange={(e) => {
                    const next = [...educations];
                    next[idx] = { ...edu, grade: e.target.value };
                    setEducations(next);
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setEducations(educations.filter((_, i) => i !== idx))}
                >
                  Remove
                </Button>
              </div>
            </div>
          ))}
        </div>

        {/* Visual Projects Section */}
        <div className="space-y-3 border-t border-border pt-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Projects ({projects.length})</h2>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setProjects([...projects, { title: '', description: '', projectUrl: '' }])}
            >
              + Add Project
            </Button>
          </div>
          {projects.map((proj, idx) => (
            <div key={idx} className="rounded-lg border border-border p-4 space-y-2 bg-muted/20">
              <div className="grid gap-3 md:grid-cols-2">
                <Input
                  placeholder="Project Title"
                  value={proj.title}
                  onChange={(e) => {
                    const next = [...projects];
                    next[idx] = { ...proj, title: e.target.value };
                    setProjects(next);
                  }}
                />
                <div className="flex gap-2">
                  <Input
                    placeholder="Project URL (optional)"
                    value={proj.projectUrl || ''}
                    onChange={(e) => {
                      const next = [...projects];
                      next[idx] = { ...proj, projectUrl: e.target.value };
                      setProjects(next);
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setProjects(projects.filter((_, i) => i !== idx))}
                  >
                    Remove
                  </Button>
                </div>
              </div>
              <Textarea
                rows={2}
                placeholder="Project description..."
                value={proj.description || ''}
                onChange={(e) => {
                  const next = [...projects];
                  next[idx] = { ...proj, description: e.target.value };
                  setProjects(next);
                }}
              />
            </div>
          ))}
        </div>

        {/* Certifications & Achievements */}
        <div className="grid gap-4 md:grid-cols-2 border-t border-border pt-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Certifications ({certifications.length})</h2>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setCertifications([...certifications, { name: '', issuer: '', issueDate: '' }])}
              >
                + Add
              </Button>
            </div>
            {certifications.map((c, idx) => (
              <div key={idx} className="rounded-lg border border-border p-3 space-y-2 bg-muted/20">
                <Input
                  placeholder="Certification Name"
                  value={c.name}
                  onChange={(e) => {
                    const next = [...certifications];
                    next[idx] = { ...c, name: e.target.value };
                    setCertifications(next);
                  }}
                />
                <div className="flex gap-2">
                  <Input
                    placeholder="Issuer"
                    value={c.issuer || ''}
                    onChange={(e) => {
                      const next = [...certifications];
                      next[idx] = { ...c, issuer: e.target.value };
                      setCertifications(next);
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setCertifications(certifications.filter((_, i) => i !== idx))}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Achievements ({achievements.length})</h2>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setAchievements([...achievements, { title: '', description: '', date: '' }])}
              >
                + Add
              </Button>
            </div>
            {achievements.map((a, idx) => (
              <div key={idx} className="rounded-lg border border-border p-3 space-y-2 bg-muted/20">
                <Input
                  placeholder="Achievement Title"
                  value={a.title}
                  onChange={(e) => {
                    const next = [...achievements];
                    next[idx] = { ...a, title: e.target.value };
                    setAchievements(next);
                  }}
                />
                <div className="flex gap-2">
                  <Input
                    placeholder="Details / Date"
                    value={a.description || ''}
                    onChange={(e) => {
                      const next = [...achievements];
                      next[idx] = { ...a, description: e.target.value };
                      setAchievements(next);
                    }}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setAchievements(achievements.filter((_, i) => i !== idx))}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <SearchPreferencesEditor value={searchPrefs} onChange={setSearchPrefs} />
        <WritingProfileEditor value={writingPrefs} onChange={setWritingPrefs} />
        <ProfileAutofillSection
          value={{
            ...autofillPrefs,
            screening: { ...(writingPrefs.screening ?? {}), ...(autofillPrefs.screening ?? {}) },
          }}
          onChange={(next) => {
            setAutofillPrefs(next);
            if (next.screening) {
              setWritingPrefs((prev) => ({
                ...prev,
                screening: { ...(prev.screening ?? {}), ...next.screening },
              }));
            }
          }}
        />

        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <Button
            onClick={() => saveMutation.mutate({ isNew: false })}
            disabled={saveMutation.isPending}
          >
            {activeProfile ? 'Save Profile Changes' : 'Create Profile'}
          </Button>
          {activeProfile && !activeProfile.isDefault && (
            <Button
              variant="secondary"
              onClick={() => saveMutation.mutate({ isNew: false, setDefault: true })}
              disabled={saveMutation.isPending}
            >
              Set as Default Profile ★
            </Button>
          )}
          {activeProfile && (
            <>
              <Button
                variant="outline"
                onClick={() => saveMutation.mutate({ isNew: true })}
                disabled={saveMutation.isPending}
              >
                Save as New Profile Version
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  const nextName = window.prompt('Rename this profile version:', activeProfile.fullName);
                  if (nextName && nextName.trim() && nextName.trim() !== activeProfile.fullName) {
                    renameProfileMutation.mutate({ id: activeProfile.id, fullName: nextName.trim() });
                  }
                }}
                disabled={renameProfileMutation.isPending}
              >
                Rename Version
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  if (window.confirm(`Delete profile "${activeProfile.fullName}"?`)) {
                    deleteProfileMutation.mutate(activeProfile.id);
                  }
                }}
                disabled={deleteProfileMutation.isPending}
              >
                Delete Version
              </Button>
            </>
          )}
          {activeProfile?.isDefault && <Badge tone="green">Default Profile</Badge>}
        </div>
      </Card>

      <Card className="flex flex-wrap items-center justify-between gap-4 border-red-200/70 bg-red-50/30 p-5 dark:border-red-900/40 dark:bg-red-950/10">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Delete Entire Account &amp; Data
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Need to permanently erase your ApplyJobs account, all profile versions, and uploaded resumes? You can request deletion with a 30-day recovery window in Settings.
          </p>
        </div>
        <Link
          href="/settings#account-deletion"
          className="inline-flex items-center justify-center rounded-lg border border-red-300 bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-300 dark:hover:bg-red-950/40"
        >
          Account Deletion Settings
        </Link>
      </Card>
    </div>
  );
}
