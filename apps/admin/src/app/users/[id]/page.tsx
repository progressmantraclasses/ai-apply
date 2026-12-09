'use client';

import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { UserSummary } from '@applypilot/shared-types';
import { AdminShell } from '@/components/admin-shell';
import { UserDetailPanel } from '@/components/user-detail-panel';
import { adminFetch, clearAdminTokens, getAdminTokens } from '@/lib/admin-api';

export default function AdminUserRoutePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const userId = params?.id;

  const [adminUser, setAdminUser] = useState<UserSummary | null>(null);
  const [booting, setBooting] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);

  const checkSession = useCallback(async () => {
    const { accessToken } = getAdminTokens();
    if (!accessToken) {
      router.replace('/');
      return;
    }
    try {
      const me = await adminFetch<UserSummary>('/auth/me');
      if (me.role !== 'ADMIN') {
        clearAdminTokens();
        router.replace('/');
        return;
      }
      setAdminUser(me);
    } catch {
      clearAdminTokens();
      router.replace('/');
    } finally {
      setBooting(false);
    }
  }, [router]);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  async function handleLogout() {
    const { refreshToken } = getAdminTokens();
    await adminFetch('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refreshToken }),
    }).catch(() => undefined);
    clearAdminTokens();
    router.replace('/');
  }

  if (booting || !adminUser || !userId) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#09090b]">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-400 border-t-transparent" />
      </div>
    );
  }

  return (
    <AdminShell
      adminUser={adminUser}
      activeTab="users"
      onSelectTab={() => router.push('/')}
      title="User Details"
      subtitle="Account dossier, Web vs Extension surface telemetry, and controls"
      onRefresh={() => setRefreshTick((n) => n + 1)}
      onLogout={() => void handleLogout()}
    >
      <UserDetailPanel
        userId={userId}
        currentAdminId={adminUser.id}
        onBack={() => router.push('/')}
        refreshSignal={refreshTick}
      />
    </AdminShell>
  );
}
