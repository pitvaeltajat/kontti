import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { ItemForm } from '@/components/admin/item-form';
import { requireEventAdmin } from '@/lib/admin-guard';
import { isSuperAdmin } from '@/lib/admin';
import { loadQuestionTemplates } from '@/lib/questionTemplates';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/session';
import { getInvoiceSettings, isInvoicePaymentConfigured } from '@/lib/invoiceSettings';

export const metadata: Metadata = { title: 'Uusi tapahtuma' };

export default async function NewEventPage() {
  const role = await requireEventAdmin();
  const session = await getSession();
  const [accountingClasses, users, invoiceSettings, templates] = await Promise.all([
    prisma.accountingClass.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    prisma.user.findMany({
      where: { deletedAt: null },
      select: { email: true, name: true },
      orderBy: { email: 'asc' },
    }),
    getInvoiceSettings(),
    loadQuestionTemplates(),
  ]);
  return (
    <div>
      <Link
        href="/admin/events"
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-4" /> Tapahtumat
      </Link>
      <h1 className="mb-6 text-2xl font-bold">Uusi tapahtuma</h1>
      <ItemForm
        categories={[]}
        accountingClasses={accountingClasses}
        notificationUsers={users}
        creatorEmail={session?.user?.email?.trim().toLowerCase() ?? null}
        invoiceSettingsConfigured={isInvoicePaymentConfigured(invoiceSettings)}
        templates={templates}
        canManageTemplates={isSuperAdmin(role)}
        currentUserEmail={session?.user?.email ?? ''}
        eventMode
      />
    </div>
  );
}
