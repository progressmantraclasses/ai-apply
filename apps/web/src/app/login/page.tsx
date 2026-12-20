'use client';

import React, { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AuthScreen } from '@/components/auth-screen';
import { useAuth } from '@/components/providers';
import { Skeleton } from '@/components/ui';

function LoginContent() {
  const router = useRouter();
  const params = useSearchParams();
  const { user, isLoading } = useAuth();

  const initialMode = params.get('mode') === 'signup' ? 'register' : 'login';

  // Already signed in: go straight to the workspace.
  useEffect(() => {
    if (!isLoading && user) {
      router.replace(user.role === 'RECRUITER' ? '/recruiter' : '/dashboard');
    }
  }, [isLoading, user, router]);

  if (isLoading || user) {
    return (
      <div className="flex min-h-screen items-center justify-center p-8">
        <Skeleton className="h-40 w-full max-w-md" />
      </div>
    );
  }

  return <AuthScreen initialMode={initialMode} />;
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginContent />
    </Suspense>
  );
}
