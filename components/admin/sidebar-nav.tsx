'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/cn';
import { adminNavSections, isAdminNavActive } from '@/components/admin/admin-nav-sections';

export function AdminSidebarNav({ superadmin }: { superadmin: boolean }) {
  const pathname = usePathname();
  const sections = adminNavSections(superadmin);

  return (
    <nav className="block">
      {sections.map((section, sectionIndex) => (
        <div key={`${section.label}-${sectionIndex}`} className="mb-4 last:mb-0">
          <h2 className="mb-1 px-3 text-[0.68rem] font-bold uppercase tracking-[0.14em] text-muted-foreground">
            {section.label}
          </h2>
          <div className="flex flex-col gap-0.5">
            {section.links.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={isAdminNavActive(link.href, pathname) ? 'page' : undefined}
                className={cn(
                  'rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  isAdminNavActive(link.href, pathname)
                    ? 'bg-primary text-primary-foreground'
                    : 'text-foreground/70 hover:bg-muted hover:text-foreground',
                )}
              >
                {link.label}
              </Link>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
}
