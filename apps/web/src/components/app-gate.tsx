'use client';

import React from 'react';
import { AuthScreen } from '@/components/auth-screen';
import { useAuth } from '@/components/providers';
import { SidebarShell } from '@/components/sidebar-shell';
import { Card, Skeleton } from '@/components/ui';

export function AppGate({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center p-8">
        <Card className="w-full max-w-md p-6 space-y-4">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </Card>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  return <SidebarShell>{children}</SidebarShell>;
}
