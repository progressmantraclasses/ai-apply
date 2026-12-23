'use client';

import React from 'react';
import { AUTOFILL_FIELD_GROUPS } from '@applypilot/config';
import type {
  AddressDetails,
  EeoAnswers,
  OtherAutofillDetails,
  PersonalDetails,
  ScreeningAnswers,
  SocialLinks,
} from '@applypilot/shared-types';
import { Input } from './ui';

export interface ProfileAutofillValue {
  personal?: PersonalDetails;
  address?: AddressDetails;
  eeo?: EeoAnswers;
  links?: SocialLinks;
  other?: OtherAutofillDetails;
  screening?: ScreeningAnswers;
  autofillDisabledFields?: string[];
}

export function ProfileAutofillSection({
  value,
  onChange,
}: {
  value: ProfileAutofillValue;
  onChange: (next: ProfileAutofillValue) => void;
}) {
  const personal = value.personal ?? {};
  const address = value.address ?? {};
  const eeo = value.eeo ?? {};
  const links = value.links ?? {};
  const other = value.other ?? {};
  const screening = value.screening ?? {};
  const disabledSet = new Set(value.autofillDisabledFields ?? []);

  const setPersonal = (patch: Partial<PersonalDetails>) =>
    onChange({ ...value, personal: { ...personal, ...patch } });
  const setAddress = (patch: Partial<AddressDetails>) =>
    onChange({ ...value, address: { ...address, ...patch } });
  const setEeo = (patch: Partial<EeoAnswers>) =>
    onChange({ ...value, eeo: { ...eeo, ...patch } });
  const setLinks = (patch: Partial<SocialLinks>) =>
    onChange({ ...value, links: { ...links, ...patch } });
  const setOther = (patch: Partial<OtherAutofillDetails>) =>
    onChange({ ...value, other: { ...other, ...patch } });
  const setScreening = (patch: Partial<ScreeningAnswers>) =>
    onChange({ ...value, screening: { ...screening, ...patch } });

  const toggleField = (key: string, enabled: boolean) => {
    const next = new Set(value.autofillDisabledFields ?? []);
    if (enabled) next.delete(key);
    else next.add(key);
    onChange({ ...value, autofillDisabledFields: Array.from(next) });
  };

  const toggleGroup = (keys: string[], enableAll: boolean) => {
    const next = new Set(value.autofillDisabledFields ?? []);
    for (const k of keys) {
      if (enableAll) next.delete(k);
      else next.add(k);
    }
    onChange({ ...value, autofillDisabledFields: Array.from(next) });
  };

  const selectCls =
    'flex h-10 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <div className="space-y-6 border-t border-border pt-6">
      <div>
        <h3 className="text-base font-semibold">Additional Autofill Details</h3>
        <p className="text-xs text-muted-foreground">
          Optional fields used across job forms. Similar existing fields are unified automatically (Full Name = Legal Name, Portfolio = Website, Today&apos;s Date fills live).
        </p>
      </div>

      {/* Personal Information Extras */}
      <div className="space-y-3 rounded-lg border border-border p-4">
        <h4 className="text-sm font-medium">Personal Details (Optional)</h4>
        <div className="grid gap-3 md:grid-cols-3">
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Middle Name</label>
            <Input
              placeholder="Optional"
              value={personal.middleName ?? ''}
              onChange={(e) => setPersonal({ middleName: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Preferred Name</label>
            <Input
              placeholder="Defaults to first name"
              value={personal.preferredName ?? ''}
              onChange={(e) => setPersonal({ preferredName: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Phone Type</label>
            <select
              className={selectCls}
              value={personal.phoneType ?? ''}
              onChange={(e) =>
                setPersonal({ phoneType: e.target.value as PersonalDetails['phoneType'] })
              }
            >
              <option value="">Not specified</option>
              <option value="Mobile">Mobile</option>
              <option value="Home">Home</option>
              <option value="Work">Work</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Username</label>
            <Input
              placeholder="e.g. arjun_dev"
              value={personal.username ?? ''}
              onChange={(e) => setPersonal({ username: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Birthday</label>
            <Input
              type="date"
              value={personal.birthday ?? ''}
              onChange={(e) => setPersonal({ birthday: e.target.value })}
            />
          </div>
        </div>
      </div>

      {/* Structured Address */}
      <div className="space-y-3 rounded-lg border border-border p-4">
        <h4 className="text-sm font-medium">Address &amp; Postal Details</h4>
        <div className="grid gap-3 md:grid-cols-3">
          <div className="space-y-1 md:col-span-2">
            <label className="text-xs text-muted-foreground">Street Address</label>
            <Input
              placeholder="Flat / Street / Area"
              value={address.streetAddress ?? ''}
              onChange={(e) => setAddress({ streetAddress: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Postal / ZIP Code</label>
            <Input
              placeholder="e.g. 560001"
              value={address.postalCode ?? ''}
              onChange={(e) => setAddress({ postalCode: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">City</label>
            <Input
              placeholder="e.g. Bengaluru"
              value={address.city ?? ''}
              onChange={(e) => setAddress({ city: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">State / Province</label>
            <Input
              placeholder="e.g. Karnataka"
              value={address.state ?? ''}
              onChange={(e) => setAddress({ state: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Country</label>
            <Input
              placeholder="e.g. India"
              value={address.country ?? ''}
              onChange={(e) => setAddress({ country: e.target.value })}
            />
          </div>
        </div>
      </div>

      {/* Extra Work Authorization + Social Links + Other */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3 rounded-lg border border-border p-4">
          <h4 className="text-sm font-medium">Country Work Authorization</h4>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Work Auth (US)</label>
              <select
                className={selectCls}
                value={screening.authorizedToWorkUS ?? ''}
                onChange={(e) =>
                  setScreening({
                    authorizedToWorkUS: (e.target.value || undefined) as 'yes' | 'no' | undefined,
                  })
                }
              >
                <option value="">Use general auth</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Work Auth (Canada)</label>
              <select
                className={selectCls}
                value={screening.authorizedToWorkCanada ?? ''}
                onChange={(e) =>
                  setScreening({
                    authorizedToWorkCanada: (e.target.value || undefined) as 'yes' | 'no' | undefined,
                  })
                }
              >
                <option value="">Use general auth</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </select>
            </div>
          </div>
        </div>

        <div className="space-y-3 rounded-lg border border-border p-4">
          <h4 className="text-sm font-medium">Other Defaults</h4>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Languages (comma separated)</label>
              <Input
                placeholder="English, Hindi"
                value={(other.languages ?? []).join(', ')}
                onChange={(e) =>
                  setOther({
                    languages: e.target.value
                      .split(',')
                      .map((v) => v.trim())
                      .filter(Boolean),
                  })
                }
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">Default Source</label>
              <Input
                placeholder="LinkedIn / Career Site"
                value={other.defaultSource ?? ''}
                onChange={(e) => setOther({ defaultSource: e.target.value })}
              />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-xs text-muted-foreground">Referred By</label>
              <Input
                placeholder="Referrer name (optional)"
                value={other.referredBy ?? ''}
                onChange={(e) => setOther({ referredBy: e.target.value })}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Extra Social & Links */}
      <div className="space-y-3 rounded-lg border border-border p-4">
        <h4 className="text-sm font-medium">Additional Social &amp; Links</h4>
        <div className="grid gap-3 md:grid-cols-3">
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Twitter / X</label>
            <Input
              placeholder="https://x.com/..."
              value={links.twitterUrl ?? ''}
              onChange={(e) => setLinks({ twitterUrl: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Behance</label>
            <Input
              placeholder="https://behance.net/..."
              value={links.behanceUrl ?? ''}
              onChange={(e) => setLinks({ behanceUrl: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Dribbble</label>
            <Input
              placeholder="https://dribbble.com/..."
              value={links.dribbbleUrl ?? ''}
              onChange={(e) => setLinks({ dribbbleUrl: e.target.value })}
            />
          </div>
          <div className="space-y-1 md:col-span-3">
            <label className="text-xs text-muted-foreground">
              Additional Websites (comma separated https:// URLs)
            </label>
            <Input
              placeholder="https://blog.example.com, https://kaggle.com/..."
              value={(links.otherWebsites ?? []).join(', ')}
              onChange={(e) =>
                setLinks({
                  otherWebsites: e.target.value
                    .split(',')
                    .map((v) => v.trim())
                    .filter(Boolean),
                })
              }
            />
          </div>
        </div>
      </div>

      {/* Optional EEO Self-Identification */}
      <div className="space-y-3 rounded-lg border border-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-medium">EEO Self-Identification (Optional)</h4>
            <p className="text-xs text-muted-foreground">
              Defaults to &quot;Prefer not to say / Decline&quot;. Only filled with your saved values when EEO Default is set to &quot;Use my saved values&quot;.
            </p>
          </div>
          <select
            className={`${selectCls} w-auto min-w-[200px]`}
            value={screening.eeoDefault ?? 'decline'}
            onChange={(e) =>
              setScreening({ eeoDefault: e.target.value as 'decline' | 'answer' })
            }
          >
            <option value="decline">Always decline / Prefer not to say</option>
            <option value="answer">Use my saved values below</option>
          </select>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Gender</label>
            <Input
              placeholder="Prefer not to say"
              value={eeo.gender ?? ''}
              onChange={(e) => setEeo({ gender: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Ethnicity / Race</label>
            <Input
              placeholder="Prefer not to say"
              value={eeo.ethnicity ?? ''}
              onChange={(e) => setEeo({ ethnicity: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Hispanic / Latino</label>
            <select
              className={selectCls}
              value={eeo.hispanic ?? 'decline'}
              onChange={(e) =>
                setEeo({ hispanic: e.target.value as 'yes' | 'no' | 'decline' })
              }
            >
              <option value="decline">Prefer not to say</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Veteran Status</label>
            <Input
              placeholder="Prefer not to say"
              value={eeo.veteranStatus ?? ''}
              onChange={(e) => setEeo({ veteranStatus: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Armed Forces</label>
            <Input
              placeholder="Prefer not to say"
              value={eeo.armedForces ?? ''}
              onChange={(e) => setEeo({ armedForces: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">Disability Status</label>
            <Input
              placeholder="Prefer not to say"
              value={eeo.disability ?? ''}
              onChange={(e) => setEeo({ disability: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">LGBTQ+</label>
            <Input
              placeholder="Prefer not to say"
              value={eeo.lgbt ?? ''}
              onChange={(e) => setEeo({ lgbt: e.target.value })}
            />
          </div>
        </div>
      </div>

      {/* Fields to autofill toggle checkboxes */}
      <div className="space-y-4 rounded-lg border border-border p-4">
        <div>
          <h4 className="text-sm font-semibold">Fields to autofill</h4>
          <p className="text-xs text-muted-foreground">
            Deselect any fields you do not want the extension to autofill in your job applications.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {AUTOFILL_FIELD_GROUPS.map((group) => {
            const keys = group.fields.map((f) => f.key);
            const allEnabled = keys.every((k) => !disabledSet.has(k));
            return (
              <div key={group.id} className="space-y-2 rounded-lg border border-border/70 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">{group.label}</span>
                  <button
                    type="button"
                    className="text-[11px] text-muted-foreground underline hover:text-foreground"
                    onClick={() => toggleGroup(keys, !allEnabled)}
                  >
                    {allEnabled ? 'Clear' : 'Select all'}
                  </button>
                </div>
                <div className="space-y-1.5">
                  {group.fields.map((field) => {
                    const checked = !disabledSet.has(field.key);
                    return (
                      <label
                        key={field.key}
                        className="flex cursor-pointer items-center gap-2 text-xs text-foreground/90"
                      >
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5 rounded border-border accent-primary"
                          checked={checked}
                          onChange={(e) => toggleField(field.key, e.target.checked)}
                        />
                        <span>{field.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
