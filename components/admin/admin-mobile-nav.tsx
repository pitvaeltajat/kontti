'use client';

import { useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu } from 'lucide-react';
import { Drawer } from '@/components/ui/drawer';
import { adminNavSections, isAdminNavActive } from '@/components/admin/admin-nav-sections';
import { cn } from '@/lib/cn';

const drawerLink =
  'flex min-h-11 items-center rounded-md px-3 text-[0.95rem] font-medium text-foreground/80 transition-colors hover:bg-muted hover:text-foreground';

export function AdminMobileNav({
  superadmin,
  footer,
}: {
  superadmin: boolean;
  footer: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const sections = adminNavSections(superadmin);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Avaa hallinnan valikko"
        aria-expanded={open}
        aria-controls="admin-menu"
        onClick={() => setOpen(true)}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-foreground/70 transition-colors hover:bg-muted hover:text-foreground md:hidden"
      >
        <Menu className="size-5" aria-hidden="true" />
      </button>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        id="admin-menu"
        label="Hallinnan valikko"
        triggerRef={triggerRef}
        title="Hallinta"
        footer={footer}
      >
        <nav aria-label="Hallinnan valikko" className="flex flex-col gap-3">
          {sections.map((section, sectionIndex) => (
            <div key={`${section.label}-${sectionIndex}`}>
              <p className="px-3 pb-1 pt-2 text-[0.68rem] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                {section.label}
              </p>
              <div className="flex flex-col gap-0.5">
                {section.links.map((link) => {
                  const active = isAdminNavActive(link.href, pathname);
                  return (
                    <Link
                      key={link.href}
                      href={link.href}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setOpen(false)}
                      className={cn(drawerLink, active && 'bg-primary text-primary-foreground')}
                    >
                      {link.label}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </Drawer>
    </>
  );
}
