import Link from 'next/link';
import Image from 'next/image';
import { LogIn } from 'lucide-react';
import { CartButton } from '@/components/cart-button';
import { SiteHeaderMenu } from '@/components/site-header-menu';
import { isEventAdmin, type Role } from '@/lib/admin';

export function SiteHeader({
  role,
  signedIn,
  pathname,
}: {
  role?: string;
  signedIn: boolean;
  pathname: string;
}) {
  const r = (role ?? null) as Role | null;
  const showAdmin = isEventAdmin(r); // event admins + superadmins
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));
  return (
    <header className="sticky top-0 z-40 border-b bg-header text-header-foreground shadow-sm">
      <div className="container flex h-14 items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <SiteHeaderMenu showAdmin={showAdmin} />
          <Link
            href="/"
            className="hidden shrink-0 items-center gap-2 font-bold tracking-tight md:flex"
          >
            <Image src="/icon.svg" alt="" width={28} height={28} className="rounded" priority />
            <span className="truncate text-sm md:text-base">Kontti</span>
          </Link>
          <nav className="hidden items-center gap-4 md:flex">
            <Link
              href="/"
              aria-current={isActive('/') ? 'page' : undefined}
              className="text-sm text-header-foreground/80 hover:text-header-foreground hover:underline"
            >
              Etusivu
            </Link>
            <Link
              href="/kammi"
              aria-current={isActive('/kammi') ? 'page' : undefined}
              className="text-sm text-header-foreground/80 hover:text-header-foreground hover:underline"
            >
              Kammin varaus
            </Link>
            {showAdmin && (
              <Link
                href="/admin"
                aria-current={isActive('/admin') ? 'page' : undefined}
                className="text-sm font-semibold text-cta hover:underline"
              >
                Hallinta
              </Link>
            )}
          </nav>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!signedIn && (
            <Link
              href="/login"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm text-header-foreground/80 hover:text-header-foreground hover:underline"
            >
              <LogIn className="size-4" aria-hidden="true" />
              Kirjaudu
            </Link>
          )}
          <CartButton />
        </div>
      </div>
    </header>
  );
}
