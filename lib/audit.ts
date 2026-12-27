// Pure audit-log taxonomy and formatting helpers. No Prisma or session import
// so this module stays client-safe; the write path lives in lib/audit-record.ts.

import { formatCents } from '@/lib/money';
import { formatDate, formatDateTime } from '@/lib/dates';

export type AuditActorType = 'USER' | 'SYSTEM' | 'STRIPE' | 'CUSTOMER';

export type AuditActor =
  { type: 'USER'; email: string } | { type: 'SYSTEM' } | { type: 'STRIPE' } | { type: 'CUSTOMER' };

export type AuditChange = { field: string; before: unknown; after: unknown };

export type AuditCategory =
  | 'orders'
  | 'events'
  | 'items'
  | 'categories'
  | 'discounts'
  | 'users'
  | 'kammi'
  | 'settings'
  | 'holvi';

export type AuditEntityType =
  | 'order'
  | 'event'
  | 'item'
  | 'category'
  | 'discount'
  | 'user'
  | 'kammi_booking'
  | 'accounting_class'
  | 'question_template'
  | 'settings'
  | 'holvi_connection'
  | 'holvi_payment';

/** The action taxonomy: dotted code -> Finnish label + filter category. */
export const AUDIT_ACTIONS: Record<string, { label: string; category: AuditCategory }> = {
  'order.created': { label: 'Tilaus luotu', category: 'orders' },
  'order.paid': { label: 'Maksu vastaanotettu', category: 'orders' },
  'order.cancelled': { label: 'Tilaus peruttu', category: 'orders' },
  'order.cancel': { label: 'Tilaus peruttu', category: 'orders' },
  'order.refund': { label: 'Maksu palautettu', category: 'orders' },
  'order.payment_cancelled': { label: 'Tapahtumamaksu peruttu', category: 'orders' },
  'order.receipt_email_set': { label: 'Kuittisähköposti asetettu', category: 'orders' },
  'order.joining_fee_invoice': { label: 'Liittymismaksu laskutettu', category: 'orders' },
  'order.payment_reminder': { label: 'Maksumuistutus lähetetty', category: 'orders' },

  'event.create': { label: 'Tapahtuma luotu', category: 'events' },
  'event.update': { label: 'Tapahtuma muokattu', category: 'events' },
  'event.hide': { label: 'Tapahtuma piilotettu', category: 'events' },
  'event.restore': { label: 'Tapahtuma palautettu', category: 'events' },
  'event.registration_cancel': { label: 'Ilmoittautuminen peruttu', category: 'events' },
  'event.registration_refund': { label: 'Osallistumismaksu palautettu', category: 'events' },
  'event.invoice_batch_send': { label: 'Laskut lähetetty', category: 'events' },
  'event.cancellation_link_requested': { label: 'Peruutuslinkki pyydetty', category: 'events' },
  'event.self_service_cancel': { label: 'Itsepalveluperuutus', category: 'events' },
  'event.self_service_refund': { label: 'Itsepalvelupalautus', category: 'events' },
  'event.self_service_invoice_credit_requested': {
    label: 'Laskun hyvitys pyydetty',
    category: 'events',
  },
  'event.self_service_refund_failed': { label: 'Itsepalvelupalautus epäonnistui', category: 'events' },
  'event.self_service_order_cancelled': {
    label: 'Tilaus peruttu itsepalveluna',
    category: 'events',
  },

  'item.create': { label: 'Tuote luotu', category: 'items' },
  'item.update': { label: 'Tuote muokattu', category: 'items' },
  'item.price_change': { label: 'Hinta muutettu', category: 'items' },
  'item.hide': { label: 'Tuote piilotettu', category: 'items' },
  'item.restore': { label: 'Tuote palautettu', category: 'items' },
  'item.reorder': { label: 'Järjestys muutettu', category: 'items' },

  'category.create': { label: 'Kategoria luotu', category: 'categories' },
  'category.update': { label: 'Kategoria muokattu', category: 'categories' },
  'category.delete': { label: 'Kategoria poistettu', category: 'categories' },

  'discount.create': { label: 'Alennuskoodi luotu', category: 'discounts' },
  'discount.update': { label: 'Alennuskoodi muokattu', category: 'discounts' },
  'discount.delete': { label: 'Alennuskoodi poistettu', category: 'discounts' },

  'user.role_change': { label: 'Rooli vaihdettu', category: 'users' },
  'user.deactivate': { label: 'Käyttäjä poistettu käytöstä', category: 'users' },
  'user.restore': { label: 'Käyttäjä palautettu', category: 'users' },
  'user.rename': { label: 'Nimi päivitetty', category: 'users' },

  'kammi.booking_created': { label: 'Varaus luotu', category: 'kammi' },
  'kammi.booking_confirmed': { label: 'Varaus vahvistettu', category: 'kammi' },
  'kammi.booking_cancelled': { label: 'Varaus peruttu', category: 'kammi' },
  'kammi.payment_reminder': { label: 'Maksumuistutus lähetetty', category: 'kammi' },
  'kammi.settings_update': { label: 'Kammi-asetukset muutettu', category: 'kammi' },

  'settings.site_update': { label: 'Etusivun banneri muutettu', category: 'settings' },
  'settings.invoice_update': { label: 'Laskutusasetukset muutettu', category: 'settings' },
  'accounting_class.create': { label: 'Kirjanpitoluokka luotu', category: 'settings' },
  'accounting_class.delete': { label: 'Kirjanpitoluokka poistettu', category: 'settings' },

  'question_template.create': { label: 'Kysymyssarja luotu', category: 'settings' },
  'question_template.update': { label: 'Kysymyssarja muokattu', category: 'settings' },
  'question_template.delete': { label: 'Kysymyssarja poistettu', category: 'settings' },

  'holvi.connect': { label: 'Holvi-tili yhdistetty', category: 'holvi' },
  'holvi.disconnect': { label: 'Holvi-yhteys katkaistu', category: 'holvi' },
  'holvi.payment_match': { label: 'Maksu täsmäytetty', category: 'holvi' },
  'holvi.payment_dismiss': { label: 'Maksu hylätty', category: 'holvi' },
  'holvi.reconcile': { label: 'Maksut täsmäytetty', category: 'holvi' },
};

export const ACTION_CATEGORY_LABEL: Record<AuditCategory, string> = {
  orders: 'Tilaukset',
  events: 'Tapahtumat',
  items: 'Tuotteet',
  categories: 'Kategoriat',
  discounts: 'Alennukset',
  users: 'Käyttäjät',
  kammi: 'Kammi',
  settings: 'Asetukset',
  holvi: 'Holvi',
};

export const ENTITY_LABELS: Record<AuditEntityType, string> = {
  order: 'Tilaus',
  event: 'Tapahtuma',
  item: 'Tuote',
  category: 'Kategoria',
  discount: 'Alennuskoodi',
  user: 'Käyttäjä',
  kammi_booking: 'Varaus',
  accounting_class: 'Kirjanpitoluokka',
  question_template: 'Kysymyssarja',
  settings: 'Asetukset',
  holvi_connection: 'Holvi-yhteys',
  holvi_payment: 'Holvi-maksu',
};

/** Finnish names for the fields that may appear in a change diff. */
export const fieldLabels: Record<string, string> = {
  status: 'Tila',
  priceCents: 'Hinta',
  name: 'Nimi',
  role: 'Rooli',
  active: 'Näkyvissä',
  hidden: 'Piilotettu',
  stock: 'Varasto',
  percentOff: 'Alennus',
  validUntil: 'Voimassa asti',
  email: 'Sähköposti',
  deletedAt: 'Poistettu käytöstä',
  deletedBySync: 'Synkronoinnin tekemä',
  paymentMode: 'Maksutapa',
  invoiceSendMode: 'Laskujen lähetys',
  termDays: 'Maksuaika (pv)',
  categoryId: 'Kategoria',
  accountingClassId: 'Kirjanpitoluokka',
  startsAt: 'Alkaa',
  endsAt: 'Päättyy',
  totalCents: 'Summa',
  refundedCents: 'Palautettu',
  refundedAt: 'Hyvitetty',
  paidAt: 'Maksettu',
  keycode: 'Ovikoodi (salainen)',
  title: 'Otsikko',
  description: 'Kuvaus',
  questionCount: 'Kysymysten määrä',
  iban: 'IBAN',
  bic: 'BIC',
  accountHolder: 'Saajan nimi',
};

/** Values that must never be written to the log; recorded as "changed". */
export const SECRET_FIELDS: ReadonlySet<string> = new Set([
  'keycode',
  'paymentToken',
  'paymentAccessToken',
  'orderAccessToken',
  'cancellationToken',
  'invoiceAccessToken',
  'stripeSessionId',
  'stripeInvoiceId',
  'stripeCustomerId',
  'checkoutKey',
  'requestKey',
  'iban',
  'bic',
  'refreshToken',
  'accessToken',
  'refreshTokenEnc',
  'accessTokenEnc',
]);

/** Finnish labels for the status/role enums that appear in diffs. */
const ENUM_LABELS: Record<string, string> = {
  RECEIVED: 'Vastaanotettu',
  PAID: 'Maksettu',
  COMPLETED: 'Maksettu',
  CANCELLED: 'Peruttu',
  PENDING: 'Maksu odottaa',
  AWAITING_CONFIRMATION: 'Odottaa vahvistusta',
  CONFIRMED: 'Vahvistettu',
  SUPERADMIN: 'Pääylläpitäjä',
  EVENT_ADMIN: 'Tapahtumavastaava',
  USER: 'Käyttäjä',
  INSTANT: 'Verkkomaksu',
  FREE: 'Maksuton',
  INVOICE: 'Lasku',
  IMMEDIATE: 'Heti',
  BATCH: 'Erälähetyksenä',
  SCOUT: 'Partiotoiminta',
  OTHER: 'Muu',
  PITVA: 'PitVan käyttöön',
};

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

export function actionCategory(action: string): AuditCategory | null {
  return AUDIT_ACTIONS[action]?.category ?? null;
}

export function actionLabel(action: string): string {
  return AUDIT_ACTIONS[action]?.label ?? action;
}

export function actionsForCategory(category: AuditCategory): string[] {
  return Object.entries(AUDIT_ACTIONS)
    .filter(([, meta]) => meta.category === category)
    .map(([action]) => action);
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Diff only the allow-listed `fields`. Unchanged fields are omitted; a secret
 * field is recorded as `{ before: null, after: 'changed' }` and never as its
 * raw value. This is the PII guard.
 */
export function buildChanges<T extends Record<string, unknown>>(
  before: T | null,
  after: T,
  fields: (keyof T)[],
  options?: { secretFields?: string[] },
): AuditChange[] {
  const secretFields = options?.secretFields ?? [];
  const changes: AuditChange[] = [];

  for (const field of fields) {
    const key = String(field);
    const beforeValue = before ? before[field] : null;
    const afterValue = after[field];
    if (valuesEqual(beforeValue, afterValue)) continue;

    if (secretFields.includes(key)) {
      changes.push({ field: key, before: null, after: 'changed' });
    } else {
      changes.push({ field: key, before: beforeValue ?? null, after: afterValue ?? null });
    }
  }

  return changes;
}

export function formatAuditValue(field: string, value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (SECRET_FIELDS.has(field) || value === 'changed') return 'muutettu';
  if (typeof value === 'number' && field.endsWith('Cents')) return formatCents(value);
  if (typeof value === 'boolean') return value ? 'Kyllä' : 'Ei';
  if (typeof value === 'string') {
    if (DATE_ONLY_RE.test(value)) {
      return formatDate(new Date(`${value}T00:00:00`));
    }
    if (ISO_DATE_RE.test(value)) return formatDateTime(new Date(value));
    if (ENUM_LABELS[value]) return ENUM_LABELS[value];
  }
  return String(value);
}

export function entityHref(
  entityType: string,
  entityId: string | null,
  action: string,
): string | null {
  if (entityType === 'settings') {
    if (action === 'settings.invoice_update') return '/admin/settings/laskutus';
    if (action === 'kammi.settings_update') return '/admin/kammi/settings';
    return '/admin/settings';
  }
  if (!entityId) return null;

  switch (entityType) {
    case 'order':
      return '/admin/orders';
    case 'event':
      return `/admin/events/${entityId}`;
    case 'item':
      return `/admin/items/${entityId}`;
    case 'category':
      return '/admin/categories';
    case 'discount':
      return '/admin/discounts';
    case 'user':
      return '/admin/users';
    case 'kammi_booking':
      return `/admin/kammi/${entityId}`;
    case 'accounting_class':
      return '/admin/accounting-classes';
    case 'question_template':
      return '/admin/question-templates';
    default:
      return null;
  }
}

export function shortOrderId(id: string): string {
  return `#${id.slice(-8).toUpperCase()}`;
}
