'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { Menu } from 'lucide-react';
import { Drawer } from '@/components/ui/drawer';
import { cn } from '@/lib/cn';

const drawerLink =
  'flex min-h-11 items-center rounded-md px-3 text-[0.95rem] font-medium text-foreground/80 transition-colors hover:bg-muted hover:text-foreground';

export function SiteHeaderMenu({ showAdmin }: { showAdmin: boolean }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));

  // The admin bar renders its own hamburger; hide the public one there so the
  // two do not stack.
  if (pathname.startsWith('/admin')) return null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Avaa valikko"
        aria-expanded={open}
        aria-controls="site-menu"
        onClick={() => setOpen(true)}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-md bg-header-foreground/10 text-header-foreground transition-colors hover:bg-header-foreground/20 md:hidden"
      >
        <Menu className="size-5" aria-hidden="true" />
      </button>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        id="site-menu"
        label="Valikko"
        triggerRef={triggerRef}
        title={
          <span className="flex items-center gap-2">
            <Image src="/icon.svg" alt="" width={24} height={24} className="rounded" />
            Kontti
          </span>
        }
      >
        <nav aria-label="Päävalikko" className="flex flex-col gap-0.5">
          <Link
            href="/"
            aria-current={isActive('/') ? 'page' : undefined}
            onClick={() => setOpen(false)}
            className={cn(drawerLink, isActive('/') && 'bg-primary text-primary-foreground')}
          >
            Etusivu
          </Link>
          <Link
            href="/kammi"
            aria-current={isActive('/kammi') ? 'page' : undefined}
            onClick={() => setOpen(false)}
            className={cn(drawerLink, isActive('/kammi') && 'bg-primary text-primary-foreground')}
          >
            Kammin varaus
          </Link>
          {showAdmin && (
            <Link
              href="/admin"
              aria-current={isActive('/admin') ? 'page' : undefined}
              onClick={() => setOpen(false)}
              className={cn(
                drawerLink,
                'font-semibold text-primary',
                isActive('/admin') && 'bg-primary text-primary-foreground',
              )}
            >
              Hallinta
            </Link>
          )}
        </nav>
      </Drawer>
    </>
  );
}
