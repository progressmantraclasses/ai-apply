import React from 'react';

export function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(' ');
}

export function formatInr(amount: number) {
  return new Intl.NumberFormat('en-IN').format(amount);
}

export function formatDateTime(value?: string | null) {
  if (!value) return 'Never';
  return new Date(value).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatRelativeTime(value?: string | null) {
  if (!value) return 'Never';
  const diffMs = Date.now() - new Date(value).getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function Panel({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-lg border border-zinc-800/90 bg-zinc-900/70 text-zinc-100',
        className,
      )}
      {...props}
    />
  );
}

export function StatusPill({
  tone = 'neutral',
  dot,
  children,
}: {
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
  dot?: boolean;
  children: React.ReactNode;
}) {
  const styles = {
    neutral: 'border-zinc-800 bg-zinc-900 text-zinc-300',
    success: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400',
    warning: 'border-amber-500/25 bg-amber-500/10 text-amber-300',
    danger: 'border-red-500/25 bg-red-500/10 text-red-400',
    info: 'border-sky-500/25 bg-sky-500/10 text-sky-300',
  };
  const dotStyles = {
    neutral: 'bg-zinc-400',
    success: 'bg-emerald-400',
    warning: 'bg-amber-400',
    danger: 'bg-red-400',
    info: 'bg-sky-400',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-4',
        styles[tone],
      )}
    >
      {dot ? <span className={cn('h-1.5 w-1.5 rounded-full', dotStyles[tone])} /> : null}
      {children}
    </span>
  );
}

export function ActionButton({
  variant = 'secondary',
  size = 'md',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}) {
  const variants = {
    primary: 'bg-zinc-100 text-zinc-950 hover:bg-white font-medium',
    secondary: 'border border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800/80',
    ghost: 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100',
    danger: 'border border-red-500/30 bg-red-500/10 text-red-400 hover:bg-red-500/20',
  };
  const sizes = {
    sm: 'h-8 px-2.5 text-xs',
    md: 'h-9 px-3.5 text-xs',
  };
  return (
    <button
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}
