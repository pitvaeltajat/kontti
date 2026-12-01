import Link from 'next/link';
import type { JSX, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

export type KpiTileProps = {
  label: string;
  value: string;
  sub?: ReactNode;
  href?: string;
  icon?: LucideIcon;
  tone?: 'muted' | 'destructive' | 'success';
  children?: ReactNode;
  className?: string;
  wide?: boolean;
};

const TONE_CLASS: Record<NonNullable<KpiTileProps['tone']>, string> = {
  muted: 'text-muted-foreground',
  destructive: 'text-destructive',
  success: 'text-success',
};

export function KpiTile({
  label,
  value,
  sub,
  href,
  icon: Icon,
  tone = 'muted',
  children,
  className,
  wide,
}: KpiTileProps): JSX.Element {
  const heading = (
    <>
      <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
        {Icon && <Icon aria-hidden="true" className="size-4 text-primary" />}
        {label}
      </span>
      <span className="text-2xl font-bold">{value}</span>
    </>
  );

  return (
    <div
      className={cn(
        'relative flex flex-col gap-1 rounded-lg border bg-card p-4 shadow-sm transition-colors hover:border-primary/40 hover:shadow',
        wide && 'sm:col-span-2',
        className,
      )}
    >
      {href ? (
        <Link
          href={href}
          aria-label={`${label} ${value}`}
          className="flex flex-col gap-1 after:absolute after:inset-0 after:rounded-lg"
        >
          {heading}
        </Link>
      ) : (
        <div className="flex flex-col gap-1">{heading}</div>
      )}
      {sub != null && <p className={cn('text-xs', TONE_CLASS[tone])}>{sub}</p>}
      {children != null && <div className="relative z-10">{children}</div>}
    </div>
  );
}
