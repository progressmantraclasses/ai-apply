'use client';

import React from 'react';
import type { CandidatePreferences, ScreeningAnswers, WritingProfile, WritingVoice } from '@applypilot/shared-types';
import { Card, Input, Textarea } from '@/components/ui';

export type WritingPrefs = Pick<CandidatePreferences, 'screening' | 'writing'>;

const VOICES: Array<{ value: WritingVoice; label: string; hint: string }> = [
  { value: 'professional', label: 'Professional', hint: 'Polite, direct, confident' },
  { value: 'friendly', label: 'Friendly', hint: 'Warm, like a capable peer' },
  { value: 'direct', label: 'Direct', hint: 'Plain and brisk, point first' },
  { value: 'warm-concise', label: 'Warm & concise', hint: 'Warm, but every sentence earns its place' },
];

const YES_NO = [
  { value: '', label: 'Not set (I will answer each time)' },
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
];

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-xs font-medium text-muted-foreground">{label}</label>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

const selectCls = 'h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary';

/**
 * How the candidate wants to sound (used by emails, cover letters, long answers) and the structured answers to
 * screening questions (sponsorship, work authorization, relocation, salary range...). Yes/No questions are answered
 * from these fields only, never guessed.
 */
export function WritingProfileEditor({ value, onChange }: { value: WritingPrefs; onChange: (next: WritingPrefs) => void }) {
  const w: WritingProfile = value.writing ?? {};
  const s: ScreeningAnswers = value.screening ?? {};
  const setW = (patch: Partial<WritingProfile>) => onChange({ ...value, writing: { ...w, ...patch } });
  const setS = (patch: Partial<ScreeningAnswers>) => onChange({ ...value, screening: { ...s, ...patch } });
  const yn = (key: 'requiresSponsorship' | 'authorizedToWork' | 'willingToRelocate') => (
    <select className={selectCls} value={s[key] ?? ''} onChange={(e) => setS({ [key]: (e.target.value || undefined) as 'yes' | 'no' | undefined })}>
      {YES_NO.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  const samples = w.sampleWriting ?? [];

  return (
    <div className="space-y-6">
      <Card className="space-y-4 p-6">
        <div>
          <h3 className="text-base font-semibold">My writing voice</h3>
          <p className="text-xs text-muted-foreground">
            Emails, cover letters and long answers are written in this voice, using only your real experience.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Voice">
            <select className={selectCls} value={w.voice ?? 'professional'} onChange={(e) => setW({ voice: e.target.value as WritingVoice })}>
              {VOICES.map((v) => (
                <option key={v.value} value={v.value}>
                  {v.label} - {v.hint}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Headline" hint="One line, e.g. Backend engineer who likes fast, reliable APIs">
            <Input value={w.headline ?? ''} maxLength={160} onChange={(e) => setW({ headline: e.target.value })} />
          </Field>
        </div>
        <Field label="About me (in your own words, 2-3 sentences)">
          <Textarea rows={3} maxLength={700} value={w.aboutMe ?? ''} onChange={(e) => setW({ aboutMe: e.target.value })} />
        </Field>
        <Field label="What I want next" hint="Used for 'why do you want this role' answers and cover letters">
          <Textarea rows={2} maxLength={500} value={w.careerGoal ?? ''} onChange={(e) => setW({ careerGoal: e.target.value })} />
        </Field>
        <Field label="Email signature" hint="Added to the end of emails. Example: Arjun Rao | +91 98765 43210 | linkedin.com/in/arjun">
          <Textarea rows={2} maxLength={400} value={w.signature ?? ''} onChange={(e) => setW({ signature: e.target.value })} />
        </Field>
        <Field label="Phrases I never want to use (comma-separated)">
          <Input
            value={(w.bannedPhrases ?? []).join(', ')}
            onChange={(e) => setW({ bannedPhrases: e.target.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 30) })}
            placeholder="circle back, synergy, rockstar"
          />
        </Field>
        <Field label="Samples of my own writing (up to 3, optional)" hint="Short messages or answers you are proud of. Used only to match your rhythm and word choice, never copied.">
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Textarea
                key={i}
                rows={2}
                maxLength={1500}
                value={samples[i] ?? ''}
                placeholder={`Sample ${i + 1}`}
                onChange={(e) => {
                  const next = [...samples];
                  next[i] = e.target.value;
                  setW({ sampleWriting: next.filter((x, idx) => x.trim() || idx < i).filter((x) => x.trim()) });
                }}
              />
            ))}
          </div>
        </Field>
      </Card>

      <Card className="space-y-4 p-6">
        <div>
          <h3 className="text-base font-semibold">Screening answers</h3>
          <p className="text-xs text-muted-foreground">
            Application forms ask these over and over. Set them once and Yes/No questions are answered exactly, not guessed.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Need visa sponsorship?">{yn('requiresSponsorship')}</Field>
          <Field label="Authorized to work (in the job's country)?">{yn('authorizedToWork')}</Field>
          <Field label="Willing to relocate?">{yn('willingToRelocate')}</Field>
        </div>
        <div className="grid gap-4 md:grid-cols-4">
          <Field label="Work preference">
            <select
              className={selectCls}
              value={s.remotePreference ?? ''}
              onChange={(e) => setS({ remotePreference: (e.target.value || undefined) as ScreeningAnswers['remotePreference'] })}
            >
              <option value="">Not set</option>
              <option value="remote">Remote</option>
              <option value="hybrid">Hybrid</option>
              <option value="onsite">On-site</option>
              <option value="flexible">Flexible</option>
            </select>
          </Field>
          <Field label="Earliest start date">
            <Input value={s.earliestStartDate ?? ''} maxLength={60} placeholder="Immediately / 15 Jan 2027" onChange={(e) => setS({ earliestStartDate: e.target.value })} />
          </Field>
          <Field label="Salary currency">
            <Input value={s.salaryCurrency ?? ''} maxLength={8} placeholder="INR" onChange={(e) => setS({ salaryCurrency: e.target.value.toUpperCase() })} />
          </Field>
          <Field label="Expected salary range (per year)">
            <div className="flex gap-2">
              <Input
                type="number"
                min={0}
                value={s.salaryMin ?? ''}
                placeholder="Min"
                onChange={(e) => setS({ salaryMin: e.target.value === '' ? undefined : Number(e.target.value) })}
              />
              <Input
                type="number"
                min={0}
                value={s.salaryMax ?? ''}
                placeholder="Max"
                onChange={(e) => setS({ salaryMax: e.target.value === '' ? undefined : Number(e.target.value) })}
              />
            </div>
          </Field>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Demographic questions (gender, race, veteran, disability) are answered with &quot;Prefer not to say&quot; when that option exists, and left for you otherwise.
        </p>
      </Card>
    </div>
  );
}
