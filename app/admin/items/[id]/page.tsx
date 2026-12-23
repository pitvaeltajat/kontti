import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { prisma } from '@/lib/prisma';
import { normalizeOptions, toStoredCondition } from '@/lib/questions';
import { requireSuperAdmin } from '@/lib/admin-guard';
import { isSuperAdmin } from '@/lib/admin';
import { getSession } from '@/lib/session';
import { loadQuestionTemplates } from '@/lib/questionTemplates';
import { ItemForm, type ItemFormValues } from '@/components/admin/item-form';

export const metadata: Metadata = { title: 'Muokkaa tuotetta' };

export default async function EditItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const role = await requireSuperAdmin();
  const session = await getSession();
  const [item, categories, accountingClasses, templates] = await Promise.all([
    prisma.item.findUnique({
      where: { id },
      include: {
        sections: { orderBy: { sortOrder: 'asc' } },
        questions: { orderBy: { sortOrder: 'asc' } },
        variants: { orderBy: { sortOrder: 'asc' } },
      },
    }),
    prisma.category.findMany({
      where: { slug: { not: 'tapahtumat' } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.accountingClass.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    loadQuestionTemplates(),
  ]);
  if (!item) notFound();
  if (item.isEvent) notFound();

  const formValues: ItemFormValues = {
    id: item.id,
    name: item.name,
    slug: item.slug,
    categoryId: item.categoryId,
    accountingClassId: item.accountingClassId,
    stock: item.stock,
    imageUrl: item.imageUrl,
    description: item.description,
    sortOrder: item.sortOrder,
    active: item.active,
    featured: item.featured,
    notificationEmails: item.notificationEmails,
    createdByEmail: item.createdByEmail,
    isEvent: item.isEvent,
    startsAt: item.startsAt ? item.startsAt.toISOString().slice(0, 10) : null,
    endsAt: item.endsAt ? item.endsAt.toISOString().slice(0, 10) : null,
    registrationDeadline: null,
    hidden: item.hidden,
    leaderDiscount: item.leaderDiscount,
    paymentMode: 'INSTANT',
    invoiceSendMode: 'IMMEDIATE',
    invoiceTermDays: null,
    invoiceDueDate: null,
    questionsInitialized: item.questionsInitialized,
    sections: item.sections.map((section) => ({
      id: section.id,
      title: section.title,
      description: section.description,
      sortOrder: section.sortOrder,
      showIf: toStoredCondition(section.showIf),
    })),
    questions: item.questions.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      type: q.type,
      required: q.required,
      options: normalizeOptions(q.options),
      helpText: q.helpText,
      minSelections: q.minSelections,
      maxSelections: q.maxSelections,
      unitPriceCents: q.unitPriceCents,
      showIf: toStoredCondition(q.showIf),
      sectionId: q.sectionId,
      defaultKey: q.defaultKey,
    })),
    variants: item.variants.map((variant) => ({
      id: variant.id,
      name: variant.name,
      priceCents: variant.priceCents,
    })),
  };

  return (
    <div>
      <Link
        href="/admin/items"
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-4" /> Tuotteet
      </Link>
      <h1 className="mb-6 text-2xl font-bold">Muokkaa tuotetta</h1>
      <ItemForm
        categories={categories}
        accountingClasses={accountingClasses}
        item={formValues}
        templates={templates}
        canManageTemplates={isSuperAdmin(role)}
        currentUserEmail={session?.user?.email ?? ''}
        recordUpdatedAt={item.updatedAt.toISOString()}
      />
    </div>
  );
}
