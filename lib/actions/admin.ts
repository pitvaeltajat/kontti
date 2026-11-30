'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { getUserRole, isEventAdmin, isSuperAdmin, type Role } from '@/lib/admin';
import { isReservedItemSlug, slugify } from '@/lib/slug';
import { parseEurosInput } from '@/lib/money';
import { parseQuestionDrafts } from '@/lib/questions';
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
import { sendOrderCancellationEmail } from '@/lib/emails/orderEmails';
import { trySendEmail } from '@/lib/emails';
import { getInvoiceSettings, isInvoiceSettingsConfigured } from '@/lib/invoiceSettings';

export type ActionResult = { error?: string; ok?: boolean };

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

  const id = ((formData.get('id') as string) ?? '').trim();
  const role = (formData.get('role') as string) ?? '';
  if (!id || (role !== 'SUPERADMIN' && role !== 'EVENT_ADMIN' && role !== 'USER')) return;

  // Never demote yourself. There would be no one left to promote you back.
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target || target.email === adminEmail) return;

  await prisma.user.update({ where: { id }, data: { role } });
  revalidatePath('/admin/users');
  redirect(savedRedirect('/admin/users', 'role'));
}

// --- Items ----------------------------------------------------------------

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
  const name = ((formData.get('name') as string) ?? '').trim();
  if (!name) return { error: 'Anna tuotteelle nimi.' };

  // Events and products use separate admin flows. Event admins can only use
  // the event flow; superadmins create products unless the event flow marks
  // the submission explicitly.
  const isEvent = !isSuperAdmin(role) || formData.get('eventMode') === 'on';

  let oldSlug: string | null = null;
  let existingSortOrder = 0;
  let existingCreatedByEmail: string | null = null;
  if (id) {
    const current = await prisma.item.findUnique({
      where: { id },
      select: { slug: true, isEvent: true, sortOrder: true, createdByEmail: true },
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
    return { error: 'IlmoDL ei voi olla tapahtuman alkamisen jälkeen.' };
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
    if (!isInvoiceSettingsConfigured(settings)) {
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

  // Checkout questions come as a JSON string; an empty array clears them.
  let questionRows: { prompt: string; type: string; required: boolean; options: string[] }[] = [];
  const questionsRaw = ((formData.get('questions') as string) ?? '').trim();
  if (questionsRaw) {
    const parsed = parseQuestionDrafts(questionsRaw);
    if (!parsed.ok) return { error: parsed.error };
    questionRows = parsed.questions;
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

  // A free event never persists a price; the variant rows still have to exist.
  if (paymentMode === 'FREE') {
    for (const variant of variantRows) variant.priceCents = 0;
  }

  // An invoiced event with no price would issue a €0 invoice and dead-end the
  // registration; require at least one priced variant.
  if (paymentMode === 'INVOICE' && variantRows.every((variant) => variant.priceCents === 0)) {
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
    startsAt,
    endsAt,
    registrationDeadline,
    hidden,
    leaderDiscount,
    paymentMode,
    invoiceTermDays,
    invoiceDueDate,
  };

  if (id) {
    // Keep the old slug alive as a redirect; drop any stale alias that equals
    // the new live slug (e.g. this item reclaiming one of its own past slugs).
    const aliasOps: Prisma.PrismaPromise<unknown>[] = [
      prisma.itemSlug.deleteMany({ where: { slug } }),
    ];
    if (oldSlug && oldSlug !== slug) {
      aliasOps.push(
        prisma.itemSlug.upsert({
          where: { slug: oldSlug },
          create: { slug: oldSlug, itemId: id },
          update: { itemId: id },
        }),
      );
    }
    await prisma.$transaction([
      prisma.item.update({ where: { id }, data }),
      ...aliasOps,
      prisma.itemQuestion.deleteMany({ where: { itemId: id } }),
      prisma.itemVariant.deleteMany({ where: { itemId: id } }),
      ...(questionRows.length === 0
        ? []
        : [
            prisma.itemQuestion.createMany({
              data: questionRows.map((q, index) => ({
                itemId: id,
                prompt: q.prompt,
                type: q.type as 'TEXT' | 'NUMBER' | 'RADIO' | 'CHECKBOX',
                required: q.required,
                options: q.options,
                sortOrder: index,
              })),
            }),
          ]),
      ...(variantRows.length === 0
        ? []
        : [
            prisma.itemVariant.createMany({
              data: variantRows.map((variant) => ({ ...variant, itemId: id })),
            }),
          ]),
    ]);
  } else {
    const item = await prisma.item.create({
      data: {
        ...data,
        questions: {
          create: questionRows.map((q, index) => ({
            prompt: q.prompt,
            type: q.type as 'TEXT' | 'NUMBER' | 'RADIO' | 'CHECKBOX',
            required: q.required,
            options: q.options,
            sortOrder: index,
          })),
        },
        variants: { create: variantRows },
      },
    });
    void item;
  }

  revalidatePath('/', 'layout');
  redirect(savedRedirect(isEvent ? '/admin/events' : '/admin/items', isEvent ? 'event' : 'item'));
}

export async function hideItem(formData: FormData): Promise<void> {
  if (!isSuperAdmin(await currentRole())) return;
  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return;
  await prisma.item.update({ where: { id }, data: { active: false } });
  revalidatePath('/', 'layout');
}

export async function restoreItem(formData: FormData): Promise<void> {
  if (!isSuperAdmin(await currentRole())) return;
  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return;
  await prisma.item.update({ where: { id }, data: { active: true } });
  revalidatePath('/', 'layout');
}

/** Toggle an event's "unlisted" flag (off the front page, direct link still
 * works). Event admins and superadmins; events only. */
export async function setEventHidden(formData: FormData): Promise<void> {
  if (!isEventAdmin(await currentRole())) return;
  const id = ((formData.get('id') as string) ?? '').trim();
  const hidden = formData.get('hidden') === 'true';
  if (!id) return;
  const target = await prisma.item.findUnique({ where: { id }, select: { isEvent: true } });
  if (!target?.isEvent) return;
  await prisma.item.update({ where: { id }, data: { hidden } });
  revalidatePath('/', 'layout');
  revalidatePath('/admin/events');
}

/** Persist the visual order of one homepage category after an admin drag. */
export async function reorderHomepageItems(formData: FormData): Promise<void> {
  const role = await currentRole();
  if (!isEventAdmin(role)) return;

  const categoryId = ((formData.get('categoryId') as string) ?? '').trim();
  let ids: unknown;
  let featuredIds: unknown;
  try {
    ids = JSON.parse((formData.get('itemIds') as string) ?? '[]');
    featuredIds = JSON.parse((formData.get('featuredItemIds') as string) ?? '[]');
  } catch {
    return;
  }
  if (
    !categoryId ||
    !Array.isArray(ids) ||
    ids.some((id) => typeof id !== 'string') ||
    !Array.isArray(featuredIds) ||
    featuredIds.some((id) => typeof id !== 'string')
  ) {
    return;
  }
  const itemIds = ids as string[];
  const featuredItemIds = featuredIds as string[];
  if (new Set(itemIds).size !== itemIds.length) return;
  if (new Set(featuredItemIds).size !== featuredItemIds.length) return;

  const items = await prisma.item.findMany({
    where: { id: { in: [...new Set([...itemIds, ...featuredItemIds])] } },
    select: { id: true, isEvent: true, featured: true },
  });
  if (items.length !== new Set([...itemIds, ...featuredItemIds]).size) return;
  if (
    role !== 'SUPERADMIN' &&
    items.some((item) => !item.isEvent && (!item.featured || !featuredItemIds.includes(item.id)))
  ) {
    return;
  }

  const categoryItems = await prisma.item.findMany({
    where: { id: { in: itemIds }, categoryId },
    select: { id: true },
  });
  if (categoryItems.length !== itemIds.length) return;

  await prisma.$transaction([
    ...itemIds.map((itemId, index) =>
      prisma.item.update({ where: { id: itemId }, data: { sortOrder: index } }),
    ),
    ...featuredItemIds.map((itemId, index) =>
      prisma.item.update({
        where: { id: itemId },
        data: { featured: true, featuredOrder: index },
      }),
    ),
    ...items
      .filter((item) => !featuredItemIds.includes(item.id))
      .map((item) => prisma.item.update({ where: { id: item.id }, data: { featured: false } })),
  ]);
  revalidatePath('/');
  revalidatePath('/admin/items');
  revalidatePath('/admin/events');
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

  if (id) {
    const current = await prisma.category.findUnique({ where: { id }, select: { slug: true } });
    if (!current) return { error: 'Kategoriaa ei löytynyt.' };
    if (isSystemCategorySlug(current.slug)) {
      return { error: 'Tapahtumat on järjestelmäkategoria, eikä sitä voi muuttaa.' };
    }
    await prisma.category.update({ where: { id }, data: { name, slug, description, sortOrder } });
  } else {
    await prisma.category.create({ data: { name, slug, description, sortOrder } });
  }

  revalidatePath('/', 'layout');
  redirect(savedRedirect('/admin/categories', 'category'));
}

export async function deleteCategory(formData: FormData): Promise<void> {
  if (!isSuperAdmin(await currentRole())) return;

  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return;

  const category = await prisma.category.findUnique({ where: { id }, select: { slug: true } });
  if (!category || isSystemCategorySlug(category.slug)) return;

  const itemCount = await prisma.item.count({ where: { categoryId: id } });
  if (itemCount > 0) return; // guarded in the UI by disabling the button

  await prisma.category.delete({ where: { id } });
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

  await prisma.accountingClass.create({ data: { name, sortOrder } });
  revalidatePath('/admin/accounting-classes');
  return { ok: true };
}

export async function deleteAccountingClass(formData: FormData): Promise<void> {
  if (!isSuperAdmin(await currentRole())) return;
  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return;
  const itemCount = await prisma.item.count({ where: { accountingClassId: id } });
  const bookingCount = await prisma.kammiBooking.count({ where: { accountingClassId: id } });
  if (itemCount > 0 || bookingCount > 0) return;
  await prisma.accountingClass.delete({ where: { id } });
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
  if (id) {
    const current = await prisma.discountCode.findUnique({ where: { id }, select: { code: true } });
    if (current?.code === 'JOHTAJA') {
      return { error: 'JOHTAJA-koodi on järjestelmäkoodi eikä sitä voi muuttaa.' };
    }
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

  if (id) {
    await prisma.discountCode.update({ where: { id }, data });
  } else {
    await prisma.discountCode.create({ data });
  }
  revalidatePath('/admin/discounts');
  redirect(savedRedirect('/admin/discounts', 'discount'));
}

export async function deleteDiscount(formData: FormData): Promise<void> {
  if (!isSuperAdmin(await currentRole())) return;
  const id = ((formData.get('id') as string) ?? '').trim();
  if (!id) return;
  const discount = await prisma.discountCode.findUnique({ where: { id }, select: { code: true } });
  if (!discount || discount.code === 'JOHTAJA') return;
  await prisma.discountCode.delete({ where: { id } });
  redirect('/admin/discounts');
}

// --- Orders ---------------------------------------------------------------

export async function cancelOrder(prev: ActionResult, formData: FormData): Promise<ActionResult> {
  if (!isSuperAdmin(await currentRole())) {
    return { error: 'Ei oikeuksia.' };
  }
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
  });

  // Send cancellation email (fire-and-forget via trySendEmail)
  trySendEmail('order cancellation', () => sendOrderCancellationEmail(id));

  revalidatePath('/admin');
  return { ok: true };
}

export async function refundOrder(prev: ActionResult, formData: FormData): Promise<ActionResult> {
  if (!isSuperAdmin(await currentRole())) {
    return { error: 'Ei oikeuksia.' };
  }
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

  try {
    await prisma.$transaction([
      prisma.order.update({ where: { id }, data: { refundedAt: new Date() } }),
      prisma.participant.updateMany({
        where: { orderLine: { orderId: id } },
        data: { refundedAt: new Date() },
      }),
    ]);
  } catch (error) {
    console.error('Palautuksen kirjaaminen epäonnistui:', error);
    return { error: 'Maksu palautettiin, mutta kirjausta ei voitu tallentaa. Tarkista tilaus.' };
  }

  revalidatePath('/admin');
  return { ok: true };
}

export async function cancelRegistrant(
  prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  if (!isSuperAdmin(await currentRole())) {
    return { error: 'Ei oikeuksia.' };
  }
  const participantId = ((formData.get('participantId') as string) ?? '').trim();
  const orderId = ((formData.get('orderId') as string) ?? '').trim();
  if (!participantId || !orderId) return { error: 'Puuttuvat tiedot.' };

  const result = await cancelParticipantRegistration(participantId, { refund: false, orderId });
  if (!result.ok) return { error: result.error ?? 'Peruminen epäonnistui.' };

  revalidatePath('/admin/events');
  revalidatePath('/admin');
  return { ok: true };
}

export async function refundRegistrant(
  prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  if (!isSuperAdmin(await currentRole())) {
    return { error: 'Ei oikeuksia.' };
  }
  const participantId = ((formData.get('participantId') as string) ?? '').trim();
  if (!participantId) return { error: 'Puuttuvat tiedot.' };

  const result = await refundParticipantPayment(participantId);
  if (!result.ok) return { error: result.error ?? 'Palautus epäonnistui.' };

  revalidatePath('/admin/events');
  revalidatePath('/admin');
  return { ok: true };
}
