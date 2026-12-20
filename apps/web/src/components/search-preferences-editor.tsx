'use client';

import React from 'react';
import type { AcademicProfile, CandidatePreferences, CompanyType, SearchPreferences } from '@applypilot/shared-types';
import { Card, Input } from '@/components/ui';

export type SearchPrefs = Pick<CandidatePreferences, 'search' | 'academics'>;

const COMPANY_TYPES: Array<{ value: CompanyType; label: string }> = [
  { value: 'MNC', label: 'MNC' },
  { value: 'PRODUCT', label: 'Product' },
  { value: 'SERVICE', label: 'Service / IT services' },
  { value: 'STARTUP', label: 'Startup' },
  { value: 'GOVT', label: 'Govt / PSU' },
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

const num = (v: string): number | undefined => (v.trim() === '' || Number.isNaN(Number(v)) ? undefined : Number(v));
const list = (v: string): string[] => v.split(',').map((s) => s.trim()).filter(Boolean);

/** Dealbreakers, pay minimums, company types and academics: what matching and the eligibility checker use. */
export function SearchPreferencesEditor({ value, onChange }: { value: SearchPrefs; onChange: (next: SearchPrefs) => void }) {
  const s: SearchPreferences = value.search ?? {};
  const a: AcademicProfile = value.academics ?? {};
  const setS = (patch: Partial<SearchPreferences>) => onChange({ ...value, search: { ...s, ...patch } });
  const setA = (patch: Partial<AcademicProfile>) => onChange({ ...value, academics: { ...a, ...patch } });
  const types = s.companyTypes ?? [];

  return (
    <Card className="p-5 space-y-5">
      <div>
        <h2 className="text-base font-semibold">Job search filters and eligibility</h2>
        <p className="text-xs text-muted-foreground">
          Jobs that break these rules are hidden from your picks. Marks and batch let us tell you if you are eligible before you apply.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Minimum salary (per year, ₹)" hint="Jobs paying less rank lower. Leave blank for no minimum.">
          <Input inputMode="numeric" value={s.minSalary ?? ''} onChange={(e) => setS({ minSalary: num(e.target.value) })} placeholder="e.g. 400000" />
        </Field>
        <Field label="Minimum stipend (per month, ₹)" hint="For internships.">
          <Input inputMode="numeric" value={s.minStipend ?? ''} onChange={(e) => setS({ minStipend: num(e.target.value) })} placeholder="e.g. 10000" />
        </Field>
        <Field label="Never show jobs containing" hint="Comma separated, e.g. night shift, bond, commission only">
          <Input value={(s.excludeKeywords ?? []).join(', ')} onChange={(e) => setS({ excludeKeywords: list(e.target.value) })} />
        </Field>
        <Field label="Never show these companies" hint="Comma separated">
          <Input value={(s.excludeCompanies ?? []).join(', ')} onChange={(e) => setS({ excludeCompanies: list(e.target.value) })} />
        </Field>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">Company types I prefer</p>
        <div className="flex flex-wrap gap-2">
          {COMPANY_TYPES.map((t) => {
            const on = types.includes(t.value);
            return (
              <button
                key={t.value}
                type="button"
                onClick={() => setS({ companyTypes: on ? types.filter((x) => x !== t.value) : [...types, t.value] })}
                className={`rounded-full border px-3 py-1 text-xs font-medium transition ${on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-muted'}`}
                aria-pressed={on}
              >
                {t.label}
              </button>
            );
          })}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.onlyPreferredLocations === true} onChange={(e) => setS({ onlyPreferredLocations: e.target.checked })} />
          Only show jobs in my preferred cities (and remote)
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.paidInternshipsOnly === true} onChange={(e) => setS({ paidInternshipsOnly: e.target.checked })} />
          Hide unpaid internships
        </label>
      </div>

      <div className="border-t border-border pt-4 space-y-3">
        <p className="text-sm font-medium">Academics (for the eligibility checker)</p>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Graduation batch year">
            <Input inputMode="numeric" value={a.batchYear ?? ''} onChange={(e) => setA({ batchYear: num(e.target.value) })} placeholder="2026" />
          </Field>
          <Field label="Degree">
            <Input value={a.degree ?? ''} onChange={(e) => setA({ degree: e.target.value || undefined })} placeholder="B.Tech" />
          </Field>
          <Field label="Branch">
            <Input value={a.branch ?? ''} onChange={(e) => setA({ branch: e.target.value || undefined })} placeholder="Computer Science" />
          </Field>
          <Field label="CGPA (out of 10)">
            <Input inputMode="decimal" value={a.cgpa ?? ''} onChange={(e) => setA({ cgpa: num(e.target.value) })} placeholder="8.2" />
          </Field>
          <Field label="10th %">
            <Input inputMode="decimal" value={a.tenthPercent ?? ''} onChange={(e) => setA({ tenthPercent: num(e.target.value) })} />
          </Field>
          <Field label="12th %">
            <Input inputMode="decimal" value={a.twelfthPercent ?? ''} onChange={(e) => setA({ twelfthPercent: num(e.target.value) })} />
          </Field>
          <Field label="Active backlogs">
            <Input inputMode="numeric" value={a.activeBacklogs ?? ''} onChange={(e) => setA({ activeBacklogs: num(e.target.value) })} placeholder="0" />
          </Field>
        </div>
      </div>
    </Card>
  );
}
