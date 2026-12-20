'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Badge, Card, Skeleton } from '@/components/ui';
import { apiFetch } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

interface Completeness {
  percent: number;
  level: 'LOW' | 'GOOD' | 'STRONG';
  nextSteps: Array<{ key: string; label: string; hint: string }>;
}

/** Profile strength: matching quality depends directly on how complete the profile is. */
export function ProfileStrengthCard() {
  const { t } = useI18n();
  const { data, isLoading } = useQuery({ queryKey: ['completeness'], queryFn: () => apiFetch<Completeness>('/career/completeness') });
  if (isLoading) return <Skeleton className="h-28 w-full" />;
  if (!data) return null;
  const tone = data.level === 'STRONG' ? 'green' : data.level === 'GOOD' ? 'amber' : 'red';
  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">
          {t('Profile strength')}: {data.percent}%
        </h2>
        <Badge tone={tone}>{data.level}</Badge>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={data.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Profile strength">
        <div className={`h-full ${data.level === 'STRONG' ? 'bg-emerald-500' : data.level === 'GOOD' ? 'bg-amber-500' : 'bg-red-500'}`} style={{ width: `${data.percent}%` }} />
      </div>
      {data.nextSteps.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">{t('Next steps')}</p>
          <ul className="space-y-1 text-sm">
            {data.nextSteps.map((s) => (
              <li key={s.key}>
                <Link href="/profile" className="font-medium text-primary hover:underline">
                  {s.label}
                </Link>{' '}
                <span className="text-xs text-muted-foreground">{s.hint}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
