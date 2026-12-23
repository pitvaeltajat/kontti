'use server';

import { reportError } from '@/lib/reportError';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { getUserRole, isEventAdmin, isSuperAdmin, type Role } from '@/lib/admin';
import { isReservedItemSlug, slugify } from '@/lib/slug';
import { formatCents, parseEurosInput } from '@/lib/money';
import { buildChanges, shortOrderId } from '@/lib/audit';
import { recordAudit, currentActor } from '@/lib/audit-record';
import { lowestVariantPrice } from '@/lib/catalog';
import {
  clearQuestionPrices,
  orderQuestionsBySection,
  parseQuestionDrafts,
  parseQuestionSchema,
  questionsCanAddPrice,
  type ParsedQuestion,
  type QuestionSchemaDraft,
  type StoredCondition,
} from '@/lib/questions';
import { Prisma, type QuestionType as PrismaQuestionType } from '@prisma/client';
import { LEADER_DISCOUNT_CODE, normalizeCode } from '@/lib/discount';
import { isSystemCategorySlug } from '@/lib/categories';
import { savedRedirect } from '@/lib/saved-redirect';
import { DEFAULT_EVENT_ACCOUNTING_CLASS_NAME } from '@/lib/accounting';
import { defaultRegistrationDeadline } from '@/lib/event-registration';
import {
  cancelParticipantRegistration,
  refundOrderPayment,
  refundParticipantPayment,
} from '@/lib/event-registration-cancel';
import {
  sendOrderCancellationEmail,
  sendEventInvoiceEmail,
  sendOrderReceiptEmail,
  sendNewOrderAdminEmail,
} from '@/lib/emails/orderEmails';
import { trySendEmail } from '@/lib/emails';
import { getInvoiceSettings, isInvoicePaymentConfigured } from '@/lib/invoiceSettings';
import { createEventInvoice, isInvoicePending } from '@/lib/eventInvoice';
import { markOrderPaid } from '@/lib/orders';

export type ActionResult = { error?: string; ok?: boolean; message?: string };

/** The item/event fields the audit log is allowed to diff (PII guard). */
type ItemDiff = {
  name: string;
  slug: string;
  description: string;
  imageUrl: string | null;
  stock: number | null;
  active: boolean;
  hidden: boolean;
  featured: boolean;
  sortOrder: number;
  startsAt: Date | null;
  endsAt: Date | null;
  registrationDeadline: Date | null;
  leaderDiscount: boolean;
  paymentMode: string;
  invoiceSendMode: string;
  invoiceTermDays: number | null;
  invoiceDueDate: Date | null;
  categoryId: string;
  accountingClassId: string | null;
  priceCents: number;
};

const ITEM_DIFF_FIELDS: (keyof ItemDiff)[] = [
  'name',
  'slug',
  'description',
  'imageUrl',
  'stock',
  'active',
  'hidden',
  'featured',
  'sortOrder',
  'startsAt',
  'endsAt',
  'registrationDeadline',
  'leaderDiscount',
  'paymentMode',
  'invoiceSendMode',
  'invoiceTermDays',
  'invoiceDueDate',
  'categoryId',
  'accountingClassId',
  'priceCents',
];

/** Role of the signed-in person, or null when not signed in. */
async function currentRole(): Promise<Role | null> {
  const session = await auth();
  return getUserRole(session?.user?.email ?? null);
}

/** Events live in the "Tapahtumat" category so event admins need no category
 * access; find-or-create it. */
async function eventCategoryId(): Promise<string> {
  const category = await prisma.category.upsert({
    where: { slug: 'tapahtumat' },
    update: {},
    create: { name: 'Tapahtumat', slug: 'tapahtumat', sortOrder: 2 },
  });
  return category.id;
}

/** Date-only input ("YYYY-MM-DD") to a Date at midnight, or null. */
function parseDate(raw: string): Date | null {
  const value = raw.trim();
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// --- Users ----------------------------------------------------------------

export async function setUserRole(formData: FormData): Promise<void> {
  // Only superadmins change roles, and the only grant worth toggling is
  // SUPERADMIN (EVENT_ADMIN is derived from the email domain on sign-in).
  const session = await auth();
  const adminEmail = session?.user?.email?.trim().toLowerCase() ?? null;
  if (!isSuperAdmin(await getUserRole(adminEmail))) return;
  if (!adminEmail) return;

  const id = ((formData.get('id') as string) ?? '').trim();
  const role = (formData.get('role') as string) ?? '';
  if (!id || (role !== 'SUPERADMIN' && role !== 'EVENT_ADMIN' && role !== 'USER')) return;

  // Never demote yourself. There would be no one left to promote you back.
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target || target.email === adminEmail) return;

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { role } });
    await recordAudit(
      {
        actor: { type: 'USER', email: adminEmail },
        action: 'user.role_change',
        entityType: 'user',
        entityId: target.id,
        entityLabel: target.email,
        summary: 'Käyttäjän rooli vaihdettiin.',
        changes: [{ field: 'role', before: target.role, after: role }],
      },
      tx,
    );
  });
  revalidatePath('/admin/users');
  redirect(savedRedirect('/admin/users', 'role'));
}

// --- Items ----------------------------------------------------------------

/** Replace an item's sections and questions with a parsed builder schema. */
async function persistQuestionSchema(
  tx: Prisma.TransactionClient,
  itemId: string,
  schema: QuestionSchemaDraft,
): Promise<void> {
  await tx.itemQuestion.deleteMany({ where: { itemId } });
  await tx.questionSection.deleteMany({ where: { itemId } });

  const sectionIdByKey = new Map<string, string>();
  for (const [index, section] of schema.sections.entries()) {
    const created = await tx.questionSection.create({
      data: {
        itemId,
        title: section.title,
        description: section.description ?? '',
        defaultKey: section.defaultKey ?? null,
        sortOrder: index,
      },
    });
    sectionIdByKey.set(section.key, created.id);
  }

  const questionIdByKey = new Map<string, string>();
  // Reads order questions by `sortOrder` alone, so the counter must be global
  // across sections (sections keep their own index). Ordering the schema by
  // section first keeps `showIf` references pointing at earlier questions.
  const ordered = orderQuestionsBySection(schema);
  let globalIndex = 0;
  for (const question of ordered.questions) {
    const sectionId = question.sectionKey
      ? (sectionIdByKey.get(question.sectionKey) ?? null)
      : null;
    const sortOrder = globalIndex++;
    const showIf: StoredCondition | null = question.showIf
      ? question.showIf.source === 'variant'
        ? {
            questionId: '',
            op: question.showIf.op,
            source: 'variant',
            variantName: question.showIf.variantName ?? null,
          }
        : {
            questionId: questionIdByKey.get(question.showIf.questionKey) ?? '',
            op: question.showIf.op,
            value: question.showIf.value,
            values: question.showIf.values,
            match: question.showIf.match,
          }
      : null;
    const bounded = question.type === 'CHECKBOX' || question.type === 'NUMBER';
    const created = await tx.itemQuestion.create({
      data: {
        itemId,
        prompt: question.prompt,
        type: question.type as PrismaQuestionType,
        required: question.required,
        options: question.options,
        helpText: question.helpText ?? null,
        minSelections: bounded ? (question.minSelections ?? null) : null,
        maxSelections: bounded ? (question.maxSelections ?? null) : null,
        unitPriceCents: question.type === 'NUMBER' ? (question.unitPriceCents ?? null) : null,
        showIf:
          showIf && (showIf.source === 'variant' || showIf.questionId)
            ? showIf
            : Prisma.DbNull,
        sectionId,
        defaultKey: question.defaultKey ?? null,
        sortOrder,
      },
    });
    questionIdByKey.set(question.key, created.id);
  }

  // Sections are created before questions, so a section condition that
  // references a question can only be written once the question ids exist.
  for (const section of schema.sections) {
    if (!section.showIf) continue;
    const sectionId = sectionIdByKey.get(section.key);
    if (!sectionId) continue;
    const showIf: StoredCondition =
      section.showIf.source === 'variant'
        ? {
            questionId: '',
            op: section.showIf.op,
            source: 'variant',
            variantName: section.showIf.variantName ?? null,
          }
        : {
            questionId: questionIdByKey.get(section.showIf.questionKey) ?? '',
            op: section.showIf.op,
            value: section.showIf.value,
            values: section.showIf.values,
            match: section.showIf.match,
          };
    await tx.questionSection.update({
      where: { id: sectionId },
      data: {
        showIf: showIf.source === 'variant' || showIf.questionId ? showIf : Prisma.DbNull,
      },
    });
  }
}

/** Legacy `questions` fallback: one flat "Kysymykset" section. */
async function persistLegacyQuestions(
  tx: Prisma.TransactionClient,
  itemId: string,
  rows: ParsedQuestion[],
): Promise<void> {
  await tx.itemQuestion.deleteMany({ where: { itemId } });
  await tx.questionSection.deleteMany({ where: { itemId } });
  if (rows.length === 0) return;
  const section = await tx.questionSection.create({
    data: { itemId, title: 'Kysymykset', description: '', sortOrder: 0 },
  });
  await tx.itemQuestion.createMany({
    data: rows.map((question, index) => ({
      itemId,
      prompt: question.prompt,
      type: question.type as PrismaQuestionType,
      required: question.required,
      options: question.options,
      sectionId: section.id,
      sortOrder: index,
    })),
  });
}

export async function saveItem(
  prev: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  const role = await currentRole();
  if (!isEventAdmin(role))
    return { error: 'Sinulla ei ole tähän käyttöoikeutta. Kirjaudu sisään.' };

  const id = ((formData.get('id') as string) ?? '').trim() || undefined;
  const session = await auth();
  const actorEmail = session?.user?.email?.trim().toLowerCase() || null;
  if (!actorEmail) return { error: 'Sinulla ei ole tähän käyttöoikeutta. Kirjaudu sisään.' };
  const name = ((formData.get('name') as string) ?? '').trim();
  if (!name) return { error: 'Anna tuotteelle nimi.' };

  // Events and products use separate admin flows. Event admins can only use
  // the event flow; superadmins create products unless the event flow marks
  // the submission explicitly.
  const isEvent = !isSuperAdmin(role) || formData.get('eventMode') === 'on';

  let oldSlug: string | null = null;
  let existingSortOrder = 0;
  let existingCreatedByEmail: string | null = null;
  let before: ItemDiff | null = null;
  if (id) {
    const current = await prisma.item.findUnique({
      where: { id },
      select: {
        slug: true,
        isEvent: true,
        sortOrder: true,
        createdByEmail: true,
        name: true,
        description: true,
        imageUrl: true,
        stock: true,
        active: true,
        hidden: true,
        featured: true,
        startsAt: true,
        endsAt: true,
        registrationDeadline: true,
        leaderDiscount: true,
        paymentMode: true,
        invoiceSendMode: true,
        invoiceTermDays: true,
        invoiceDueDate: true,
        categoryId: true,
        accountingClassId: true,
        variants: { select: { priceCents: true } },
      },
    });
    if (!current) return { error: 'Tuotetta ei löytynyt.' };
    if (current.isEvent !== isEvent) {
      return { error: 'Tapahtumia ja tuotteita hallitaan erillisissä näkymissä.' };
    }
    if (!isSuperAdmin(role) && !current.isEvent) {
      return { error: 'Sinulla ei ole oikeutta muokata tätä tuotetta.' };
    }
    oldSlug = current.slug;
    existingSortOrder = current.sortOrder;
    existingCreatedByEmail = current.createdByEmail;
    before = {
      name: current.name,
      slug: current.slug,
      description: current.description,
      imageUrl: current.imageUrl,
      stock: current.stock,
      active: current.active,
      hidden: current.hidden,
      featured: current.featured,
      sortOrder: current.sortOrder,
      startsAt: current.startsAt,
      endsAt: current.endsAt,
      registrationDeadline: current.registrationDeadline,
      leaderDiscount: current.leaderDiscount,
      paymentMode: current.paymentMode,
      invoiceSendMode: current.invoiceSendMode,
      invoiceTermDays: current.invoiceTermDays,
      invoiceDueDate: current.invoiceDueDate,
      categoryId: current.categoryId,
      accountingClassId: current.accountingClassId,
      priceCents: lowestVariantPrice(current.variants),
    };
  }

  let startsAt: Date | null = null;
  let endsAt: Date | null = null;
  if (isEvent) {
    startsAt = parseDate((formData.get('startsAt') as string) ?? '');
    endsAt = parseDate((formData.get('endsAt') as string) ?? '');
    if (!startsAt || !endsAt) return { error: 'Anna tapahtumalle alku- ja päättymispäivä.' };
    if (endsAt < startsAt) return { error: 'Päättymispäivä ei voi olla ennen alkamispäivää.' };
  }
  const registrationDeadline = isEvent
    ? (parseDate((formData.get('registrationDeadline') as string) ?? '') ??
      (startsAt ? defaultRegistrationDeadline(startsAt) : null))
    : null;
  if (isEvent && registrationDeadline && startsAt && registrationDeadline > startsAt) {
    return { error: 'Ilmo-DL ei voi olla tapahtuman alkamisen jälkeen.' };
  }
  const hidden = formData.get('hidden') === 'on';
  // Leaders' discount is an event-only opt-in (a leaderOnly code discounts it).
  const leaderDiscount = isEvent && formData.get('leaderDiscount') === 'on';

  // Per-event payment mode. Non-events always use the instant online flow.
  const paymentModeRaw = ((formData.get('paymentMode') as string) ?? '').trim();
  const paymentMode: 'INSTANT' | 'FREE' | 'INVOICE' =
    isEvent &&
    (paymentModeRaw === 'INSTANT' || paymentModeRaw === 'FREE' || paymentModeRaw === 'INVOICE')
      ? paymentModeRaw
      : 'INSTANT';

  const invoiceSendMode: 'IMMEDIATE' | 'BATCH' =
    isEvent && paymentMode === 'INVOICE' && formData.get('invoiceSendMode') === 'BATCH'
      ? 'BATCH'
      : 'IMMEDIATE';

  let invoiceTermDays: number | null = null;
  let invoiceDueDate: Date | null = null;
  if (isEvent && paymentMode === 'INVOICE') {
    const termDaysRaw = ((formData.get('invoiceTermDays') as string) ?? '').trim();
    if (termDaysRaw) {
      const parsed = Number(termDaysRaw);
      if (!Number.isInteger(parsed) || parsed < 1) {
        return { error: 'Anna maksuaika kokonaislukuna.' };
      }
      invoiceTermDays = parsed;
    }
    invoiceDueDate = parseDate((formData.get('invoiceDueDate') as string) ?? '');
    const settings = await getInvoiceSettings();
    if (!isInvoicePaymentConfigured(settings)) {
      return { error: 'Täytä ensin laskutusasetukset (Asetukset → Laskutus).' };
    }
  }

  // Events live in Tapahtumat; a non-event takes the category the form chose.
  const categoryId = isEvent
    ? await eventCategoryId()
    : ((formData.get('categoryId') as string) ?? '').trim();
  if (!categoryId) return { error: 'Valitse kategoria.' };
  if (!isEvent) {
    const category = await prisma.category.findUnique({
      where: { id: categoryId },
      select: { slug: true },
    });
    if (!category || isSystemCategorySlug(category.slug)) {
      return { error: 'Valitse tavalliselle tuotteelle tavallinen kategoria.' };
    }
  }

  let accountingClassId = ((formData.get('accountingClassId') as string) ?? '').trim() || null;
  if (isEvent && !accountingClassId) {
    const defaultAccountingClass = await prisma.accountingClass.findUnique({
      where: { name: DEFAULT_EVENT_ACCOUNTING_CLASS_NAME },
      select: { id: true },
    });
    accountingClassId = defaultAccountingClass?.id ?? null;
  }
  if (accountingClassId) {
    const accountingClass = await prisma.accountingClass.findUnique({
      where: { id: accountingClassId },
      select: { id: true },
    });
    if (!accountingClass) return { error: 'Valittu kirjanpitoluokka ei ole käytettävissä.' };
  }

  const slug = slugify(((formData.get('slug') as string) ?? '').trim() || name);
  if (isReservedItemSlug(slug)) {
    return { error: `Slug "${slug}" on varattu järjestelmäsivulle.` };
  }
  const existing = await prisma.item.findUnique({ where: { slug } });
  if (existing && existing.id !== id) {
    return { error: `Slug "${slug}" on jo toisen tuotteen käytössä.` };
  }
  // The new slug must not be another item's old URL either (that redirect would
  // then clash). A past slug of this same item is fine. It becomes live again.
  const aliasOwner = await prisma.itemSlug.findUnique({ where: { slug } });
  if (aliasOwner && aliasOwner.itemId !== id) {
    return { error: `Slug "${slug}" on toisen tuotteen vanha osoite.` };
  }

  const stockRaw = ((formData.get('stock') as string) ?? '').trim();
  const stock = stockRaw === '' ? null : Number(stockRaw);
  if (stock !== null && (!Number.isInteger(stock) || stock < 0)) {
    return {
      error: 'Anna varastomäärä kokonaislukuna tai jätä kenttä tyhjäksi, jos määrää ei rajoiteta.',
    };
  }

  const imageUrl = ((formData.get('imageUrl') as string) ?? '').trim() || null;
  const sortOrder = Number((formData.get('sortOrder') as string) ?? '0') || 0;
  const active = formData.get('active') === 'on';
  const featured = formData.get('featured') === 'on';
  const description = ((formData.get('description') as string) ?? '').trim();
  const notificationEmails = isEvent
    ? [
        ...new Set([
          ...formData
            .getAll('notificationEmails')
            .filter((value): value is string => typeof value === 'string')
            .map((email) => email.trim().toLowerCase())
            .filter(Boolean),
        ]),
      ]
    : [];
  if (notificationEmails.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return { error: 'Tarkista tapahtuman ilmoitusosoitteet.' };
  }

  const variantRows: { name: string | null; priceCents: number; sortOrder: number }[] = [];
  const variantsRaw = ((formData.get('variants') as string) ?? '').trim();
  if (variantsRaw) {
    let parsedVariants: unknown;
    try {
      parsedVariants = JSON.parse(variantsRaw);
    } catch {
      return { error: 'Variaatioiden tiedot ovat virheelliset.' };
    }
    if (!Array.isArray(parsedVariants) || parsedVariants.length === 0) {
      return { error: 'Tuotteella on oltava vähintään yksi hinta.' };
    }
    if (
      parsedVariants.length > 1 &&
      parsedVariants.some((row) => {
        const candidate = row as { name?: unknown };
        return typeof candidate.name !== 'string' || !candidate.name.trim();
      })
    ) {
      return { error: 'Nimeä kaikki variaatiot, kun tuotteella on useampi hinta.' };
    }
    for (const [index, row] of parsedVariants.entries()) {
      const candidate = row as { name?: unknown; price?: unknown };
      const variantName =
        parsedVariants.length === 1
          ? null
          : typeof candidate.name === 'string'
            ? candidate.name.trim().slice(0, 120)
            : null;
      const variantPrice = parseEurosInput(
        typeof candidate.price === 'string' ? candidate.price : '',
      );
      if (variantPrice === null && paymentMode !== 'FREE') {
        return { error: `Anna hinta${variantName ? ` variaatiolle "${variantName}"` : ''}.` };
      }
      variantRows.push({
        name: variantName,
        priceCents: variantPrice ?? 0,
        sortOrder: index,
      });
    }
  }
  if (variantRows.length === 0) return { error: 'Tuotteella on oltava vähintään yksi hinta.' };

  // Checkout questions come as a sectioned schema JSON string. The legacy
  // `questions` field is still accepted as a fallback. Variants are parsed
  // first so a condition referencing a missing variant blocks the save.
  let schema: QuestionSchemaDraft | null = null;
  const schemaRaw = ((formData.get('questionSchema') as string) ?? '').trim();
  if (schemaRaw) {
    const parsed = parseQuestionSchema(
      schemaRaw,
      variantRows.map((variant) => ({ name: variant.name })),
    );
    if (!parsed.ok) return { error: parsed.error };
    schema = parsed.schema;
  }
  // A free event never charges a question surcharge; strip any prices the
  // builder or a stale payload may still carry.
  if (schema && paymentMode === 'FREE') {
    schema = clearQuestionPrices(schema);
  }
  let legacyQuestionRows: ParsedQuestion[] = [];
  if (!schema) {
    const questionsRaw = ((formData.get('questions') as string) ?? '').trim();
    if (questionsRaw) {
      const parsed = parseQuestionDrafts(questionsRaw);
      if (!parsed.ok) return { error: parsed.error };
      legacyQuestionRows = parsed.questions;
    }
  }

  // A free event never persists a price; the variant rows still have to exist.
  if (paymentMode === 'FREE') {
    for (const variant of variantRows) variant.priceCents = 0;
  }

  // An invoiced event with no price would issue a €0 invoice and dead-end the
  // registration; require at least one priced variant.
  if (
    paymentMode === 'INVOICE' &&
    variantRows.every((variant) => variant.priceCents === 0) &&
    !(schema && questionsCanAddPrice(schema.questions))
  ) {
    return { error: 'Laskutettavalla tapahtumalla on oltava hinta.' };
  }

  const data = {
    name,
    slug,
    categoryId,
    accountingClassId,
    stock: isEvent ? null : stock,
    imageUrl,
    sortOrder: isEvent ? existingSortOrder : sortOrder,
    active,
    featured,
    notificationEmails,
    createdByEmail: isEvent ? (existingCreatedByEmail ?? actorEmail) : null,
    description,
    isEvent,
    questionsInitialized: true,
    startsAt,
    endsAt,
    registrationDeadline,
    hidden,
    leaderDiscount,
    paymentMode,
    invoiceSendMode,
    invoiceTermDays,
    invoiceDueDate,
  };

  const after: ItemDiff = {
    name,
    slug,
    description,
    imageUrl,
    stock: isEvent ? null : stock,
    active,
    hidden,
    featured,
    sortOrder: isEvent ? existingSortOrder : sortOrder,
    startsAt,
    endsAt,
    registrationDeadline,
    leaderDiscount,
    paymentMode,
    invoiceSendMode,
    invoiceTermDays,
    invoiceDueDate,
    categoryId,
    accountingClassId,
    priceCents: lowestVariantPrice(variantRows),
  };
  const changes = buildChanges(before, after, ITEM_DIFF_FIELDS);
  const entityType: 'event' | 'item' = isEvent ? 'event' : 'item';
  const action = id
    ? changes.length === 1 && changes[0].field === 'priceCents'
      ? 'item.price_change'
      : isEvent
        ? 'event.update'
        : 'item.update'
    : isEvent
      ? 'event.create'
      : 'item.create';
  const summary = !id
    ? isEvent
      ? `Tapahtuma ${name} luotiin.`
      : `Tuote ${name} luotiin.`
    : action === 'item.price_change'
      ? `${name}-tuotteen hintaa muutettiin.`
      : isEvent
        ? `Tapahtumaa ${name} muokattiin.`
        : `Tuotetta ${name} muokattiin.`;
  const actor = { type: 'USER' as const, email: actorEmail };

  if (id) {
    await prisma.$transaction(async (tx) => {
      // Keep the old slug alive as a redirect; drop any stale alias that equals
      // the new live slug (e.g. this item reclaiming one of its own past slugs).
      await tx.item.update({ where: { id }, data });
      await tx.itemSlug.deleteMany({ where: { slug } });
      if (oldSlug && oldSlug !== slug) {
        await tx.itemSlug.upsert({
          where: { slug: oldSlug },
          create: { slug: oldSlug, itemId: id },
          update: { itemId: id },
        });
      }
      await tx.itemVariant.deleteMany({ where: { itemId: id } });
      if (schema) {
        await persistQuestionSchema(tx, id, schema);
      } else {
        await persistLegacyQuestions(tx, id, legacyQuestionRows);
      }
      if (variantRows.length > 0) {
        await tx.itemVariant.createMany({
          data: variantRows.map((variant) => ({ ...variant, itemId: id })),
        });
      }
      await recordAudit(
        {
          actor,
          action,
          entityType,
          entityId: id,
          entityLabel: name,
          summary,
          changes,
        },
        tx,
      );
    });
  } else {
    await prisma.$transaction(async (tx) => {
      const item = await tx.item.create({
        data: {
          ...data,
          variants: { create: variantRows },
        },
      });
      if (schema) {
        await persistQuestionSchema(tx, item.id, schema);
      } else {
        await persistLegacyQuestions(tx, item.id, legacyQuestionRows);
      }
      await recordAudit(
        {
          actor,
          action,
          entityType,
          entityId: item.id,
          entityLabel: name,
          summary,
          changes,
        },
        tx,
      );
    });
  }

  revalidatePath('/', 'layout');
  redirect(savedRedirect(isEvent ? '/admin/events' : '/admin/items', isEvent ? 'event' : 'item'));
}

export async function hideItem(formData: FormData): Promise<void> {
  if (!isSuperAdmin(await currentRole())) return;
  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return;
  const target = await prisma.item.findUnique({
    where: { id },
    select: { name: true, active: true },
  });
  if (!target) return;
  const actor = await currentActor();
  if (!actor) return;
  await prisma.$transaction(async (tx) => {
    await tx.item.update({ where: { id }, data: { active: false } });
    if (target.active) {
      await recordAudit(
        {
          actor,
          action: 'item.hide',
          entityType: 'item',
          entityId: id,
          entityLabel: target.name,
          summary: `Tuote ${target.name} piilotettiin kaupasta.`,
          changes: [{ field: 'active', before: target.active, after: false }],
        },
        tx,
      );
    }
  });
  revalidatePath('/', 'layout');
}

export async function restoreItem(formData: FormData): Promise<void> {
  if (!isSuperAdmin(await currentRole())) return;
  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return;
  const target = await prisma.item.findUnique({
    where: { id },
    select: { name: true, active: true },
  });
  if (!target) return;
  const actor = await currentActor();
  if (!actor) return;
  await prisma.$transaction(async (tx) => {
    await tx.item.update({ where: { id }, data: { active: true } });
    if (!target.active) {
      await recordAudit(
        {
          actor,
          action: 'item.restore',
          entityType: 'item',
          entityId: id,
          entityLabel: target.name,
          summary: `Tuote ${target.name} palautettiin kauppaan.`,
          changes: [{ field: 'active', before: target.active, after: true }],
        },
        tx,
      );
    }
  });
  revalidatePath('/', 'layout');
}

/** Toggle an event's "unlisted" flag (off the front page, direct link still
 * works). Event admins and superadmins; events only. */
export async function setEventHidden(formData: FormData): Promise<void> {
  if (!isEventAdmin(await currentRole())) return;
  const id = ((formData.get('id') as string) ?? '').trim();
  const hidden = formData.get('hidden') === 'true';
  if (!id) return;
  const target = await prisma.item.findUnique({
    where: { id },
    select: { isEvent: true, name: true, hidden: true },
  });
  if (!target?.isEvent) return;
  const actor = await currentActor();
  if (!actor) return;
  await prisma.$transaction(async (tx) => {
    await tx.item.update({ where: { id }, data: { hidden } });
    if (target.hidden !== hidden) {
      await recordAudit(
        {
          actor,
          action: hidden ? 'event.hide' : 'event.restore',
          entityType: 'event',
          entityId: id,
          entityLabel: target.name,
          summary: hidden
            ? `Tapahtuma ${target.name} piilotettiin.`
            : `Tapahtuma ${target.name} palautettiin.`,
          changes: [{ field: 'hidden', before: target.hidden, after: hidden }],
        },
        tx,
      );
    }
  });
  revalidatePath('/', 'layout');
  revalidatePath('/admin/events');
}

/** Persist the visual order of one homepage category after an admin drag. */
export async function reorderHomepageItems(formData: FormData): Promise<boolean> {
  const role = await currentRole();
  if (!isEventAdmin(role)) return false;

  const categoryId = ((formData.get('categoryId') as string) ?? '').trim();
  let ids: unknown;
  let featuredIds: unknown;
  try {
    ids = JSON.parse((formData.get('itemIds') as string) ?? '[]');
    featuredIds = JSON.parse((formData.get('featuredItemIds') as string) ?? '[]');
  } catch {
    return false;
  }
  if (
    !categoryId ||
    !Array.isArray(ids) ||
    ids.some((id) => typeof id !== 'string') ||
    !Array.isArray(featuredIds) ||
    featuredIds.some((id) => typeof id !== 'string')
  ) {
    return false;
  }
  const itemIds = ids as string[];
  const featuredItemIds = featuredIds as string[];
  if (new Set(itemIds).size !== itemIds.length) return false;
  if (new Set(featuredItemIds).size !== featuredItemIds.length) return false;

  const items = await prisma.item.findMany({
    where: { id: { in: [...new Set([...itemIds, ...featuredItemIds])] } },
    select: { id: true, isEvent: true, featured: true },
  });
  if (items.length !== new Set([...itemIds, ...featuredItemIds]).size) return false;
  if (
    role !== 'SUPERADMIN' &&
    items.some((item) => !item.isEvent && (!item.featured || !featuredItemIds.includes(item.id)))
  ) {
    return false;
  }

  const categoryItems = await prisma.item.findMany({
    where: { id: { in: itemIds }, categoryId },
    select: { id: true },
  });
  if (categoryItems.length !== itemIds.length) return false;

  const actor = await currentActor();
  if (!actor) return false;
  await prisma.$transaction(async (tx) => {
    for (const [index, itemId] of itemIds.entries()) {
      await tx.item.update({ where: { id: itemId }, data: { sortOrder: index } });
    }
    for (const [index, itemId] of featuredItemIds.entries()) {
      await tx.item.update({
        where: { id: itemId },
        data: { featured: true, featuredOrder: index },
      });
    }
    for (const item of items.filter((candidate) => !featuredItemIds.includes(candidate.id))) {
      await tx.item.update({ where: { id: item.id }, data: { featured: false } });
    }
    await recordAudit(
      {
        actor,
        action: 'item.reorder',
        entityType: 'category',
        entityId: categoryId,
        entityLabel: null,
        summary: 'Kategorian tuotteiden järjestystä muutettiin.',
        changes: null,
      },
      tx,
    );
  });
  revalidatePath('/');
  revalidatePath('/admin/storefront');
  revalidatePath('/admin/items');
  revalidatePath('/admin/events');
  return true;
}

// --- Categories -----------------------------------------------------------

export async function saveCategory(
  prev: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  if (!isSuperAdmin(await currentRole()))
    return { error: 'Sinulla ei ole tähän käyttöoikeutta. Kirjaudu sisään.' };

  const id = ((formData.get('id') as string) ?? '').trim() || undefined;
  const name = ((formData.get('name') as string) ?? '').trim();
  if (!name) return { error: 'Anna kategorialle nimi.' };

  const slug = slugify(((formData.get('slug') as string) ?? '').trim() || name);
  const existing = await prisma.category.findUnique({ where: { slug } });
  if (existing && existing.id !== id) {
    return { error: `Slug "${slug}" on jo toisen kategorian käytössä.` };
  }

  const description = ((formData.get('description') as string) ?? '').trim() || null;
  const sortOrder = Number((formData.get('sortOrder') as string) ?? '0') || 0;

  const actor = await currentActor();
  if (!actor) return { error: 'Sinulla ei ole tähän käyttöoikeutta. Kirjaudu sisään.' };

  let before: { name: string; slug: string; description: string | null; sortOrder: number } | null =
    null;
  if (id) {
    const current = await prisma.category.findUnique({
      where: { id },
      select: { slug: true, name: true, description: true, sortOrder: true },
    });
    if (!current) return { error: 'Kategoriaa ei löytynyt.' };
    if (isSystemCategorySlug(current.slug)) {
      return { error: 'Tapahtumat on järjestelmäkategoria, eikä sitä voi muuttaa.' };
    }
    before = {
      name: current.name,
      slug: current.slug,
      description: current.description,
      sortOrder: current.sortOrder,
    };
  }

  await prisma.$transaction(async (tx) => {
    let entityId: string;
    if (id) {
      await tx.category.update({ where: { id }, data: { name, slug, description, sortOrder } });
      entityId = id;
    } else {
      const created = await tx.category.create({
        data: { name, slug, description, sortOrder },
      });
      entityId = created.id;
    }

    await recordAudit(
      {
        actor,
        action: id ? 'category.update' : 'category.create',
        entityType: 'category',
        entityId,
        entityLabel: name,
        summary: id ? `Kategoriaa ${name} muokattiin.` : `Kategoria ${name} luotiin.`,
        changes: buildChanges(before, { name, slug, description, sortOrder }, [
          'name',
          'slug',
          'description',
          'sortOrder',
        ]),
      },
      tx,
    );
  });

  revalidatePath('/', 'layout');
  redirect(savedRedirect('/admin/categories', 'category'));
}

export async function deleteCategory(formData: FormData): Promise<void> {
  if (!isSuperAdmin(await currentRole())) return;

  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return;

  const category = await prisma.category.findUnique({
    where: { id },
    select: { slug: true, name: true },
  });
  if (!category || isSystemCategorySlug(category.slug)) return;

  const itemCount = await prisma.item.count({ where: { categoryId: id } });
  if (itemCount > 0) return; // guarded in the UI by disabling the button

  const actor = await currentActor();
  await prisma.$transaction(async (tx) => {
    await tx.category.delete({ where: { id } });
    if (actor) {
      await recordAudit(
        {
          actor,
          action: 'category.delete',
          entityType: 'category',
          entityId: id,
          entityLabel: category.name,
          summary: `Kategoria ${category.name} poistettiin.`,
          changes: null,
        },
        tx,
      );
    }
  });
  revalidatePath('/', 'layout');
  // Re-render the categories page to reflect the change.
  redirect('/admin/categories');
}

// --- Accounting classes --------------------------------------------------

export async function saveAccountingClass(
  _prev: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  if (!isSuperAdmin(await currentRole())) return { error: 'Ei käyttöoikeutta.' };

  const name = ((formData.get('name') as string) ?? '').trim().slice(0, 120);
  if (!name) return { error: 'Anna kirjanpitoluokalle nimi.' };
  const sortOrder = Number((formData.get('sortOrder') as string) ?? '0') || 0;
  const existing = await prisma.accountingClass.findUnique({ where: { name } });
  if (existing) return { error: 'Tämän niminen kirjanpitoluokka on jo olemassa.' };

  const actor = await currentActor();
  await prisma.$transaction(async (tx) => {
    const created = await tx.accountingClass.create({ data: { name, sortOrder } });
    if (actor) {
      await recordAudit(
        {
          actor,
          action: 'accounting_class.create',
          entityType: 'accounting_class',
          entityId: created.id,
          entityLabel: name,
          summary: `Kirjanpitoluokka ${name} luotiin.`,
          changes: [
            { field: 'name', before: null, after: name },
            { field: 'sortOrder', before: null, after: sortOrder },
          ],
        },
        tx,
      );
    }
  });
  revalidatePath('/admin/accounting-classes');
  return { ok: true };
}

export async function deleteAccountingClass(formData: FormData): Promise<void> {
  if (!isSuperAdmin(await currentRole())) return;
  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return;
  const target = await prisma.accountingClass.findUnique({
    where: { id },
    select: { name: true },
  });
  if (!target) return;
  const itemCount = await prisma.item.count({ where: { accountingClassId: id } });
  const bookingCount = await prisma.kammiBooking.count({ where: { accountingClassId: id } });
  if (itemCount > 0 || bookingCount > 0) return;
  const actor = await currentActor();
  await prisma.$transaction(async (tx) => {
    await tx.accountingClass.delete({ where: { id } });
    if (actor) {
      await recordAudit(
        {
          actor,
          action: 'accounting_class.delete',
          entityType: 'accounting_class',
          entityId: id,
          entityLabel: target.name,
          summary: `Kirjanpitoluokka ${target.name} poistettiin.`,
          changes: null,
        },
        tx,
      );
    }
  });
  revalidatePath('/admin/accounting-classes');
  redirect('/admin/accounting-classes');
}

// --- Discount codes -------------------------------------------------------

export async function saveDiscount(
  prev: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  if (!isSuperAdmin(await currentRole())) return { error: 'Ei käyttöoikeutta. Kirjaudu sisään.' };

  const id = ((formData.get('id') as string) ?? '').trim() || undefined;
  const code = normalizeCode(((formData.get('code') as string) ?? '').trim());
  if (!/^[A-ZÅÄÖ0-9]{2,32}$/.test(code)) {
    return { error: 'Koodi: 2–32 kirjainta tai numeroa (ei välilyöntejä).' };
  }

  const percentOff = Number(((formData.get('percentOff') as string) ?? '').trim());
  if (!Number.isInteger(percentOff) || percentOff < 1 || percentOff > 100) {
    return { error: 'Alennusprosentti on 1–100.' };
  }

  const validUntilRaw = ((formData.get('validUntil') as string) ?? '').trim();
  const validUntil = validUntilRaw ? parseDate(validUntilRaw) : null;
  if (validUntilRaw && !validUntil) return { error: 'Virheellinen päättymispäivä.' };

  const existing = await prisma.discountCode.findUnique({ where: { code } });
  if (existing && existing.id !== id) {
    return { error: `Koodi "${code}" on jo käytössä.` };
  }
  let before: {
    code: string;
    description: string;
    percentOff: number;
    leaderOnly: boolean;
    active: boolean;
    validUntil: Date | null;
  } | null = null;
  if (id) {
    const current = await prisma.discountCode.findUnique({
      where: { id },
      select: {
        code: true,
        description: true,
        percentOff: true,
        leaderOnly: true,
        active: true,
        validUntil: true,
      },
    });
    if (current?.code === 'JOHTAJA') {
      return { error: 'JOHTAJA-koodi on järjestelmäkoodi eikä sitä voi muuttaa.' };
    }
    before = current;
  }

  const data = {
    code,
    description: ((formData.get('description') as string) ?? '').trim(),
    percentOff,
    // JOHTAJA is the only code that is scoped to leader-discount events.
    leaderOnly: code === LEADER_DISCOUNT_CODE,
    active: formData.get('active') === 'on',
    validUntil,
  };

  const actor = await currentActor();
  await prisma.$transaction(async (tx) => {
    let entityId: string;
    if (id) {
      await tx.discountCode.update({ where: { id }, data });
      entityId = id;
    } else {
      const created = await tx.discountCode.create({ data });
      entityId = created.id;
    }
    if (actor) {
      await recordAudit(
        {
          actor,
          action: id ? 'discount.update' : 'discount.create',
          entityType: 'discount',
          entityId,
          entityLabel: code,
          summary: id ? `Alennuskoodia ${code} muokattiin.` : `Alennuskoodi ${code} luotiin.`,
          changes: buildChanges(before, data, [
            'code',
            'description',
            'percentOff',
            'leaderOnly',
            'active',
            'validUntil',
          ]),
        },
        tx,
      );
    }
  });
  revalidatePath('/admin/discounts');
  redirect(savedRedirect('/admin/discounts', 'discount'));
}

export async function deleteDiscount(formData: FormData): Promise<void> {
  if (!isSuperAdmin(await currentRole())) return;
  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return;
  const discount = await prisma.discountCode.findUnique({ where: { id }, select: { code: true } });
  if (!discount || discount.code === 'JOHTAJA') return;
  const actor = await currentActor();
  await prisma.$transaction(async (tx) => {
    await tx.discountCode.delete({ where: { id } });
    if (actor) {
      await recordAudit(
        {
          actor,
          action: 'discount.delete',
          entityType: 'discount',
          entityId: id,
          entityLabel: discount.code,
          summary: `Alennuskoodi ${discount.code} poistettiin.`,
          changes: null,
        },
        tx,
      );
    }
  });
  redirect('/admin/discounts');
}

// --- Orders ---------------------------------------------------------------

export async function cancelOrder(prev: ActionResult, formData: FormData): Promise<ActionResult> {
  if (!isSuperAdmin(await currentRole())) {
    return { error: 'Ei oikeuksia.' };
  }
  const actor = await currentActor();
  if (!actor) return { error: 'Ei oikeuksia.' };
  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return { error: 'Tilausta ei löydy.' };

  // Load order with lines and their items (for stock info)
  const order = await prisma.order.findUnique({
    where: { id },
    include: { lines: { include: { item: { select: { stock: true } } } } },
  });
  if (!order) return { error: 'Tilausta ei löydy.' };
  if (order.status === 'CANCELLED') return { error: 'Tilaus on jo peruttu.' };

  const wasPaid = order.status === 'PAID' || order.status === 'COMPLETED';

  // Transaction: cancel order + restore stock if was paid
  await prisma.$transaction(async (tx) => {
    await tx.order.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });

    if (wasPaid) {
      for (const line of order.lines) {
        if (line.item?.stock !== null && line.item?.stock !== undefined) {
          await tx.item.update({
            where: { id: line.itemId },
            data: { stock: { increment: line.quantity } },
          });
        }
      }
    }

    await recordAudit(
      {
        actor,
        action: 'order.cancel',
        entityType: 'order',
        entityId: id,
        entityLabel: shortOrderId(id),
        summary: `Tilaus ${shortOrderId(id)} peruttiin.`,
        changes: [{ field: 'status', before: order.status, after: 'CANCELLED' }],
      },
      tx,
    );
  });

  // Send cancellation email (fire-and-forget via trySendEmail)
  trySendEmail('order cancellation', () => sendOrderCancellationEmail(id));

  revalidatePath('/admin');
  revalidatePath('/admin/orders');
  return { ok: true };
}

export async function refundOrder(prev: ActionResult, formData: FormData): Promise<ActionResult> {
  if (!isSuperAdmin(await currentRole())) {
    return { error: 'Ei oikeuksia.' };
  }
  const actor = await currentActor();
  if (!actor) return { error: 'Ei oikeuksia.' };
  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return { error: 'Tilausta ei löydy.' };

  const order = await prisma.order.findUnique({
    where: { id },
    select: {
      status: true,
      paidAt: true,
      totalCents: true,
      stripeSessionId: true,
      refundedAt: true,
    },
  });
  if (!order) return { error: 'Tilausta ei löydy.' };
  if (order.refundedAt) return { error: 'Maksu on jo palautettu.' };
  if (order.status !== 'CANCELLED') return { error: 'Peruuta tilaus ennen maksun palautusta.' };
  if (!order.paidAt) return { error: 'Tilausta ei ole maksettu.' };
  if (order.totalCents <= 0) return { error: 'Ei palautettavaa.' };
  if (!order.stripeSessionId) return { error: 'Maksun palautus pitää käsitellä ylläpidossa.' };

  const result = await refundOrderPayment(id);
  if (!result.ok) return { error: result.error ?? 'Palautus epäonnistui.' };

  const refundedAt = new Date();
  try {
    await prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id }, data: { refundedAt } });
      await tx.participant.updateMany({
        where: { orderLine: { orderId: id } },
        data: { refundedAt },
      });
      await recordAudit(
        {
          actor,
          action: 'order.refund',
          entityType: 'order',
          entityId: id,
          entityLabel: shortOrderId(id),
          summary: `Tilaus ${shortOrderId(id)} hyvitettiin (${formatCents(order.totalCents)}).`,
          changes: [{ field: 'refundedAt', before: null, after: refundedAt }],
        },
        tx,
      );
    });
  } catch (error) {
    await reportError('Palautuksen kirjaaminen epäonnistui:', error);
    return { error: 'Maksu palautettiin, mutta kirjausta ei voitu tallentaa. Tarkista tilaus.' };
  }

  revalidatePath('/admin');
  revalidatePath('/admin/orders');
  return { ok: true };
}

export async function markOrderPaidAction(
  prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  if (!isSuperAdmin(await currentRole())) {
    return { error: 'Ei oikeuksia.' };
  }
  const actor = await currentActor();
  if (!actor) return { error: 'Ei oikeuksia.' };
  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return { error: 'Tilausta ei löydy.' };

  const order = await prisma.order.findUnique({
    where: { id },
    select: { status: true, invoiceAccessToken: true, invoiceNumber: true },
  });
  if (!order) return { error: 'Tilausta ei löytynyt.' };
  if (order.invoiceAccessToken == null && order.invoiceNumber == null) {
    return { error: 'Ei laskullinen tilaus.' };
  }
  if (['PAID', 'COMPLETED', 'CANCELLED'].includes(order.status)) {
    return { ok: true, message: 'Tilaus on jo maksettu.' };
  }

  let newlyPaid: boolean;
  try {
    newlyPaid = await markOrderPaid(id, null);
  } catch (err) {
    await reportError('Tilauksen merkitseminen maksetuksi epäonnistui:', err);
    return { error: 'Tilausta ei voitu merkitä maksetuksi. Yritä uudelleen.' };
  }
  if (!newlyPaid) {
    return { ok: true, message: 'Tilaus on jo maksettu.' };
  }

  try {
    await recordAudit({
      actor,
      action: 'order.paid',
      entityType: 'order',
      entityId: id,
      entityLabel: shortOrderId(id),
      summary: `Tilaus ${shortOrderId(id)} merkittiin maksetuksi käsin.`,
      changes: [
        { field: 'status', before: 'RECEIVED', after: 'PAID' },
        { field: 'paidAt', before: null, after: new Date() },
      ],
    });
  } catch (err) {
    await reportError('Audit order.paid epäonnistui:', err);
  }

  await trySendEmail(`order receipt ${id}`, () => sendOrderReceiptEmail(id));
  await trySendEmail(`new-order notice ${id}`, () => sendNewOrderAdminEmail(id));

  revalidatePath('/admin');
  revalidatePath('/admin/orders');
  return { ok: true, message: 'Tilaus merkitty maksetuksi.' };
}

export async function cancelRegistrant(
  prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  if (!isSuperAdmin(await currentRole())) {
    return { error: 'Ei oikeuksia.' };
  }
  const actor = await currentActor();
  if (!actor) return { error: 'Ei oikeuksia.' };
  const participantId = ((formData.get('participantId') as string) ?? '').trim();
  const orderId = ((formData.get('orderId') as string) ?? '').trim();
  if (!participantId || !orderId) return { error: 'Puuttuvat tiedot.' };

  const result = await cancelParticipantRegistration(participantId, { refund: false, orderId });
  if (!result.ok) return { error: result.error ?? 'Peruminen epäonnistui.' };

  try {
    await recordAudit({
      actor,
      action: 'event.registration_cancel',
      entityType: 'order',
      entityId: orderId,
      entityLabel: shortOrderId(orderId),
      summary: `Ilmoittautuminen peruttiin (${shortOrderId(orderId)}).`,
      changes: null,
    });
  } catch (err) {
    await reportError('Audit event.registration_cancel epäonnistui:', err);
  }

  revalidatePath('/admin/events');
  revalidatePath('/admin');
  revalidatePath('/admin/orders');
  return { ok: true };
}

export async function refundRegistrant(
  prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  if (!isSuperAdmin(await currentRole())) {
    return { error: 'Ei oikeuksia.' };
  }
  const actor = await currentActor();
  if (!actor) return { error: 'Ei oikeuksia.' };
  const participantId = ((formData.get('participantId') as string) ?? '').trim();
  if (!participantId) return { error: 'Puuttuvat tiedot.' };

  const result = await refundParticipantPayment(participantId);
  if (!result.ok) return { error: result.error ?? 'Palautus epäonnistui.' };

  const participant = await prisma.participant.findUnique({
    where: { id: participantId },
    select: { orderLine: { select: { orderId: true } } },
  });
  const orderId = participant?.orderLine.orderId ?? null;

  try {
    await recordAudit({
      actor,
      action: 'event.registration_refund',
      entityType: 'order',
      entityId: orderId,
      entityLabel: orderId ? shortOrderId(orderId) : null,
      summary: `Osallistumismaksu palautettiin (${formatCents(result.refundedCents)}).`,
      changes: [{ field: 'refundedCents', before: 0, after: result.refundedCents }],
    });
  } catch (err) {
    await reportError('Audit event.registration_refund epäonnistui:', err);
  }

  revalidatePath('/admin/events');
  revalidatePath('/admin');
  revalidatePath('/admin/orders');
  return { ok: true };
}

export async function sendEventInvoices(
  prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  if (!isEventAdmin(await currentRole())) {
    return { error: 'Sinulla ei ole tähän käyttöoikeutta. Kirjaudu sisään.' };
  }
  const actor = await currentActor();
  if (!actor) return { error: 'Sinulla ei ole tähän käyttöoikeutta. Kirjaudu sisään.' };

  const eventId = ((formData.get('eventId') as string) ?? '').trim();
  if (!eventId) return { error: 'Tapahtumaa ei löytynyt.' };

  const event = await prisma.item.findUnique({
    where: { id: eventId },
    select: { id: true, name: true, isEvent: true, paymentMode: true },
  });
  if (!event?.isEvent || event.paymentMode !== 'INVOICE') {
    return { error: 'Tapahtumaa ei löytynyt.' };
  }

  if (!isInvoicePaymentConfigured(await getInvoiceSettings())) {
    return { error: 'Täytä ensin laskutusasetukset (Asetukset → Laskutus).' };
  }

  const candidates = await prisma.order.findMany({
    where: {
      status: 'RECEIVED',
      lines: { some: { itemId: eventId } },
      invoiceAccessToken: { not: null },
    },
    select: {
      id: true,
      email: true,
      status: true,
      invoiceAccessToken: true,
      invoiceSentAt: true,
    },
    orderBy: { createdAt: 'asc' },
  });
  const orders = candidates.filter(isInvoicePending);
  if (orders.length === 0) {
    return { ok: true, message: 'Ei lähetettäviä laskuja.' };
  }

  const now = new Date();
  let sent = 0;
  let failed = 0;
  for (const order of orders) {
    if (!order.email) {
      failed += 1;
      continue;
    }
    const outcome = await createEventInvoice(order.id, { now });
    if (!outcome.ok) {
      failed += 1;
      continue;
    }
    try {
      await sendEventInvoiceEmail(order.id);
      await prisma.order.update({
        where: { id: order.id },
        data: { invoiceSentAt: new Date() },
      });
      sent += 1;
    } catch (err) {
      await reportError('Tapahtumalaskun lähetys epäonnistui:', err);
      failed += 1;
    }
  }

  try {
    await recordAudit({
      actor,
      action: 'event.invoice_batch_send',
      entityType: 'event',
      entityId: eventId,
      entityLabel: event.name,
      summary: `Lähetettiin ${sent} laskua tapahtumalle ${event.name}${
        failed ? ` (${failed} epäonnistui)` : ''
      }.`,
      changes: null,
    });
  } catch (err) {
    await reportError('Audit event.invoice_batch_send epäonnistui:', err);
  }

  revalidatePath(`/admin/events/${eventId}/registrants`);
  revalidatePath('/admin/events');
  revalidatePath('/admin');

  const message =
    failed === 0 ? `${sent} laskua lähetetty` : `${sent} lähetetty, ${failed} epäonnistui`;
  return { ok: failed === 0, message };
}
