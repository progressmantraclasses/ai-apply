'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  FileUp,
  KeyRound,
  Rocket,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import type { CandidateProfileDto, ResumeDto } from '@applypilot/shared-types';
import { useAuth } from '@/components/providers';
import { Badge, Button, Card, Input } from '@/components/ui';
import { apiFetch } from '@/lib/api';

export function OnboardingWizard({
  dismissed,
  onDismiss,
}: {
  dismissed: boolean;
  onDismiss: () => void;
}) {
  const { user, settings, refreshUser } = useAuth();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data: profiles = [] } = useQuery({
    queryKey: ['profiles'],
    queryFn: () => apiFetch<CandidateProfileDto[]>('/profiles'),
  });

  const { data: resumes = [] } = useQuery({
    queryKey: ['resumes'],
    queryFn: () => apiFetch<ResumeDto[]>('/resumes'),
  });

  const defaultProfile = profiles.find((p) => p.isDefault) ?? profiles[0] ?? null;

  const hasResume = resumes.length > 0;
  const hasBasicProfile = Boolean(
    defaultProfile?.fullName?.trim() &&
      (defaultProfile?.phone?.trim() || defaultProfile?.location?.trim()) &&
      (defaultProfile?.skills?.length ?? 0) > 0,
  );
  const hasAiKey = Boolean(settings?.preferences?.aiKeySummary?.hasAnyCustomKey);

  const completedCount = [hasResume, hasBasicProfile, hasAiKey].filter(Boolean).length;
  const isAllComplete = hasResume && hasBasicProfile;

  const [step, setStep] = useState<1 | 2 | 3>(!hasResume ? 1 : !hasBasicProfile ? 2 : 3);
  const [statusMsg, setStatusMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [designation, setDesignation] = useState('');
  const [skillsText, setSkillsText] = useState('');
  const [geminiKey, setGeminiKey] = useState('');

  useEffect(() => {
    if (defaultProfile) {
      setFullName((prev) => prev || defaultProfile.fullName || user?.displayName || '');
      setPhone((prev) => prev || defaultProfile.phone || '');
      setLocation((prev) => prev || defaultProfile.location || '');
      setDesignation((prev) => prev || defaultProfile.currentDesignation || '');
      setSkillsText(
        (prev) => prev || (defaultProfile.skills ?? []).map((s) => s.name).join(', '),
      );
    } else if (user?.displayName) {
      setFullName((prev) => prev || user.displayName || '');
    }
  }, [defaultProfile, user?.displayName]);

  const uploadResumeMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('isDefault', 'true');
      if (defaultProfile?.id) formData.append('profileId', defaultProfile.id);
      return apiFetch<ResumeDto>('/resumes/upload', {
        method: 'POST',
        body: formData,
      });
    },
    onSuccess: async (uploaded) => {
      const parsed = uploaded.parsedData;
      if (parsed) {
        const nextName = parsed.fullName || fullName || user?.displayName || 'Candidate';
        const nextPhone = parsed.phone || phone || null;
        const nextLoc = parsed.location || location || null;
        const nextDesig = parsed.currentDesignation || designation || null;
        const mergedSkills = Array.from(
          new Set([
            ...(parsed.skills ?? []),
            ...skillsText
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          ]),
        );

        setFullName(nextName);
        if (nextPhone) setPhone(nextPhone);
        if (nextLoc) setLocation(nextLoc);
        if (nextDesig) setDesignation(nextDesig);
        if (mergedSkills.length) setSkillsText(mergedSkills.join(', '));

        const profilePayload = {
          fullName: nextName,
          email: parsed.email || defaultProfile?.email || user?.email || null,
          phone: nextPhone,
          location: nextLoc,
          linkedinUrl: parsed.linkedinUrl || defaultProfile?.linkedinUrl || null,
          githubUrl: parsed.githubUrl || defaultProfile?.githubUrl || null,
          portfolioUrl: parsed.portfolioUrl || defaultProfile?.portfolioUrl || null,
          currentDesignation: nextDesig,
          experienceYears: parsed.experienceYears ?? defaultProfile?.experienceYears ?? 0,
          isDefault: true,
          skills: mergedSkills.map((name) => ({ name })),
          ...(parsed.experiences?.length ? { experiences: parsed.experiences } : {}),
          ...(parsed.educations?.length ? { educations: parsed.educations } : {}),
          ...(parsed.projects?.length ? { projects: parsed.projects } : {}),
        };

        if (defaultProfile?.id) {
          await apiFetch(`/profiles/${defaultProfile.id}`, {
            method: 'PATCH',
            body: JSON.stringify(profilePayload),
          }).catch(() => undefined);
        } else {
          await apiFetch('/profiles', {
            method: 'POST',
            body: JSON.stringify(profilePayload),
          }).catch(() => undefined);
        }
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['resumes'] }),
        queryClient.invalidateQueries({ queryKey: ['profiles'] }),
      ]);
      setStatusMsg({
        tone: 'green',
        text: `Resume "${uploaded.fileName}" uploaded & details auto-filled into your profile!`,
      });
      setStep(2);
    },
    onError: (err) => {
      setStatusMsg({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Resume upload failed.',
      });
    },
  });

  const saveQuickProfileMutation = useMutation({
    mutationFn: async () => {
      const skills = skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((name) => ({ name }));

      const payload = {
        fullName: fullName.trim() || user?.displayName || 'Candidate',
        email: defaultProfile?.email || user?.email || null,
        phone: phone.trim() || null,
        location: location.trim() || null,
        currentDesignation: designation.trim() || null,
        isDefault: true,
        skills,
      };

      if (defaultProfile?.id) {
        return apiFetch(`/profiles/${defaultProfile.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiFetch('/profiles', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['profiles'] });
      setStatusMsg({ tone: 'green', text: 'Profile details saved!' });
      setStep(3);
    },
    onError: (err) => {
      setStatusMsg({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Could not save quick profile.',
      });
    },
  });

  const saveAiKeyMutation = useMutation({
    mutationFn: () =>
      apiFetch('/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          aiProvider: 'gemini',
          aiKeys: { geminiApiKey: geminiKey.trim() },
        }),
      }),
    onSuccess: async () => {
      setGeminiKey('');
      await refreshUser();
      setStatusMsg({
        tone: 'green',
        text: 'Gemini API key connected securely! Your autofill & matching AI are ready.',
      });
    },
    onError: (err) => {
      setStatusMsg({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Could not save API key.',
      });
    },
  });

  if (dismissed) return null;

  return (
    <Card className="relative overflow-hidden border-primary/30 bg-gradient-to-br from-primary/5 via-card to-card p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Rocket className="h-5 w-5 text-primary" />
            <h2 className="text-lg font-bold tracking-tight">Quick 3-Step Setup</h2>
            <Badge tone={isAllComplete ? 'green' : 'blue'}>
              {completedCount}/3 Ready
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Get job-ready in under 60 seconds: drop your resume to auto-fill everything, confirm details, and connect your AI key.
          </p>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <span>Hide Guide</span>
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Progress Bar */}
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className="h-full bg-primary transition-all duration-300"
          style={{ width: `${Math.max(12, Math.round((completedCount / 3) * 100))}%` }}
        />
      </div>

      {/* Step Tabs */}
      <div className="grid gap-2 sm:grid-cols-3">
        {(
          [
            { id: 1, label: '1. Upload Resume', done: hasResume, icon: FileUp },
            { id: 2, label: '2. Confirm Profile', done: hasBasicProfile, icon: UserCheck },
            { id: 3, label: '3. Connect AI & Apply', done: hasAiKey, icon: KeyRound },
          ] as const
        ).map((item) => {
          const active = step === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setStep(item.id)}
              className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs font-medium transition ${
                active
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-background/70 text-muted-foreground hover:text-foreground'
              }`}
            >
              <span>{item.label}</span>
              {item.done ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
              ) : (
                <Circle className="h-4 w-4 opacity-40 shrink-0" />
              )}
            </button>
          );
        })}
      </div>

      {statusMsg && (
        <div
          className={
            statusMsg.tone === 'green'
              ? 'rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300'
              : 'rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300'
          }
        >
          {statusMsg.text}
        </div>
      )}

      {/* STEP 1: RESUME */}
      {step === 1 && (
        <div className="rounded-xl border border-dashed border-primary/40 bg-background/60 p-5 flex flex-col items-center text-center gap-3">
          <FileUp className="h-8 w-8 text-primary" />
          <div>
            <p className="text-sm font-semibold">
              {hasResume
                ? `Uploaded: ${resumes[0]?.fileName} (upload another anytime)`
                : 'Upload your PDF or DOCX resume to auto-fill your profile'}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              We extract your name, phone, college, experience & skills automatically in one click.
            </p>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.doc,.docx,application/pdf"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) uploadResumeMutation.mutate(file);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={uploadResumeMutation.isPending}
              onClick={() => fileInputRef.current?.click()}
            >
              <FileUp className="h-4 w-4" />
              {uploadResumeMutation.isPending ? 'Parsing Resume...' : 'Choose Resume (PDF / DOCX)'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setStep(2)}>
              Enter Details Manually →
            </Button>
          </div>
        </div>
      )}

      {/* STEP 2: PROFILE */}
      {step === 2 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveQuickProfileMutation.mutate();
          }}
          className="rounded-xl border border-border bg-background/70 p-4 space-y-3"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Full Name</label>
              <Input
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Shivam Tiwari"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Phone Number</label>
              <Input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">City / Location</label>
              <Input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Bengaluru / Delhi NCR / Remote"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                Target Role / Title
              </label>
              <Input
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                placeholder="Software Engineer Intern / Full Stack"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-muted-foreground">
              Top Skills (comma separated — improves job match scores)
            </label>
            <Input
              value={skillsText}
              onChange={(e) => setSkillsText(e.target.value)}
              placeholder="React, TypeScript, Node.js, Python, PostgreSQL"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Link href="/profile" className="text-xs text-primary hover:underline">
              Open full profile editor (education, internships, projects) →
            </Link>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={saveQuickProfileMutation.isPending}>
                {saveQuickProfileMutation.isPending ? 'Saving...' : 'Save & Next Step →'}
              </Button>
            </div>
          </div>
        </form>
      )}

      {/* STEP 3: AI KEY + LAUNCH */}
      {step === 3 && (
        <div className="rounded-xl border border-border bg-background/70 p-4 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1">
              <label className="flex items-center gap-1.5 text-xs font-medium">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                Google Gemini API Key (BYOK — Free from Google AI Studio)
              </label>
              <Input
                type="password"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder={hasAiKey ? 'Personal AI key already connected (paste to update)' : 'AIzaSy...'}
              />
            </div>
            <Button
              size="sm"
              disabled={!geminiKey.trim() || saveAiKeyMutation.isPending}
              onClick={() => saveAiKeyMutation.mutate()}
            >
              {saveAiKeyMutation.isPending ? 'Saving Key...' : 'Connect Gemini Key'}
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-xs">
            <div className="text-muted-foreground">
              Tip: Pin the <strong>ApplyPilot Chrome Extension</strong> on any LinkedIn, Workday, Greenhouse, or Internshala form and click Autofill.
            </div>
            <div className="flex gap-2">
              <Link href="/pricing">
                <Button size="sm" variant="outline">
                  View Plans (₹49+)
                </Button>
              </Link>
              <Link href="/discover">
                <Button size="sm">
                  Discover Jobs
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
