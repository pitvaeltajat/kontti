import { afterEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format } from 'date-fns';
import { fi } from 'date-fns/locale';

const { create } = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock('@/lib/prisma', () => ({ prisma: { auditLog: { create } } }));
vi.mock('@/lib/session', () => ({ getSession: vi.fn() }));

import {
  ACTION_CATEGORY_LABEL,
  AUDIT_ACTIONS,
  ENTITY_LABELS,
  actionCategory,
  actionLabel,
  actionsForCategory,
  buildChanges,
  entityHref,
  formatAuditValue,
  shortOrderId,
  type AuditCategory,
} from '@/lib/audit';
import { formatCents } from '@/lib/money';
import { recordAudit } from '@/lib/audit-record';

const CATEGORIES: AuditCategory[] = [
  'orders',
  'events',
  'items',
  'categories',
  'discounts',
  'users',
  'kammi',
  'settings',
  'holvi',
];

// Holvi actions are added to the taxonomy ahead of the flows that emit them
// (stage 1b wires only holvi.connect); the rest land in later stages.
const RESERVED_ACTIONS = new Set([
  'holvi.disconnect',
  'holvi.payment_match',
  'holvi.payment_dismiss',
  'holvi.reconcile',
]);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function collectSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...collectSourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
  }
  return files;
}

// The taxonomy module itself lists every action, so exclude it: this must find
// each key referenced from a real call site.
const CALL_SITE_SOURCE = ['lib', 'app']
  .flatMap((dir) => collectSourceFiles(join(ROOT, dir)))
  .filter((file) => !file.endsWith(join('lib', 'audit.ts')))
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');

afterEach(() => create.mockReset());

describe('audit taxonomy', () => {
  it('gives every action a non-empty label and a valid category', () => {
    for (const meta of Object.values(AUDIT_ACTIONS)) {
      expect(meta.label.length).toBeGreaterThan(0);
      expect(CATEGORIES).toContain(meta.category);
    }
  });

  it('labels every category', () => {
    for (const category of CATEGORIES) {
      expect(ACTION_CATEGORY_LABEL[category]).toBeTruthy();
    }
  });

  it('round-trips actionCategory, actionLabel and actionsForCategory', () => {
    for (const category of CATEGORIES) {
      const actions = actionsForCategory(category);
      expect(actions.length).toBeGreaterThan(0);
      for (const action of actions) {
        expect(actionCategory(action)).toBe(category);
        expect(actionLabel(action)).toBe(AUDIT_ACTIONS[action].label);
      }
    }
  });

  it('falls back for unknown actions', () => {
    expect(actionCategory('nope.nope')).toBeNull();
    expect(actionLabel('nope.nope')).toBe('nope.nope');
  });

  it('includes the homepage reorder action', () => {
    expect(AUDIT_ACTIONS['item.reorder']).toEqual({
      label: 'Järjestys muutettu',
      category: 'items',
    });
  });

  it('shares the label between order.cancel and order.cancelled', () => {
    expect(actionLabel('order.cancel')).toBe('Tilaus peruttu');
    expect(actionLabel('order.cancelled')).toBe('Tilaus peruttu');
  });

  it('labels every entity type', () => {
    for (const label of Object.values(ENTITY_LABELS)) {
      expect(label.length).toBeGreaterThan(0);
    }
  });

  it('references every action from at least one call site', () => {
    const missing = Object.keys(AUDIT_ACTIONS).filter(
      (action) => !RESERVED_ACTIONS.has(action) && !CALL_SITE_SOURCE.includes(`'${action}'`),
    );
    expect(missing).toEqual([]);
  });
});

describe('buildChanges', () => {
  it('keeps only changed fields', () => {
    const changes = buildChanges(
      { name: 'Vanha', priceCents: 1000, active: true },
      { name: 'Uusi', priceCents: 1000, active: false },
      ['name', 'priceCents', 'active'],
    );
    expect(changes).toEqual([
      { field: 'name', before: 'Vanha', after: 'Uusi' },
      { field: 'active', before: true, after: false },
    ]);
  });

  it('uses before:null for newly set values', () => {
    const changes = buildChanges(null, { status: 'RECEIVED', totalCents: 4500 }, [
      'status',
      'totalCents',
    ]);
    expect(changes).toEqual([
      { field: 'status', before: null, after: 'RECEIVED' },
      { field: 'totalCents', before: null, after: 4500 },
    ]);
  });

  it('omits unchanged fields', () => {
    expect(buildChanges({ a: 1 }, { a: 1 }, ['a'])).toEqual([]);
  });

  it('compares arrays by value', () => {
    expect(buildChanges({ tags: ['a'] }, { tags: ['a'] }, ['tags'])).toEqual([]);
    expect(buildChanges({ tags: ['a'] }, { tags: ['a', 'b'] }, ['tags'])).toEqual([
      { field: 'tags', before: ['a'], after: ['a', 'b'] },
    ]);
  });

  it('redacts secret fields and never stores the raw value', () => {
    const changes = buildChanges({ keycode: '1234' }, { keycode: '5678' }, ['keycode'], {
      secretFields: ['keycode'],
    });
    expect(changes).toEqual([{ field: 'keycode', before: null, after: 'changed' }]);
    expect(JSON.stringify(changes)).not.toContain('5678');
  });

  it('omits an unchanged secret field', () => {
    expect(
      buildChanges({ keycode: '1234' }, { keycode: '1234' }, ['keycode'], {
        secretFields: ['keycode'],
      }),
    ).toEqual([]);
  });
});

describe('formatAuditValue', () => {
  it('formats money fields with formatCents', () => {
    expect(formatAuditValue('priceCents', 3500)).toBe(formatCents(3500));
    expect(formatAuditValue('totalCents', 4500)).toBe(formatCents(4500));
  });

  it('formats known status and role enums in Finnish', () => {
    expect(formatAuditValue('status', 'RECEIVED')).toBe('Vastaanotettu');
    expect(formatAuditValue('status', 'CANCELLED')).toBe('Peruttu');
    expect(formatAuditValue('status', 'PENDING')).toBe('Maksu odottaa');
    expect(formatAuditValue('status', 'CONFIRMED')).toBe('Vahvistettu');
    expect(formatAuditValue('role', 'SUPERADMIN')).toBe('Pääylläpitäjä');
    expect(formatAuditValue('role', 'EVENT_ADMIN')).toBe('Tapahtumavastaava');
    expect(formatAuditValue('role', 'USER')).toBe('Käyttäjä');
  });

  it('formats booleans as Kyllä / Ei', () => {
    expect(formatAuditValue('active', true)).toBe('Kyllä');
    expect(formatAuditValue('active', false)).toBe('Ei');
  });

  it('formats ISO date strings with date-fns', () => {
    const iso = '2026-11-30T08:52:00.000Z';
    expect(formatAuditValue('paidAt', iso)).toBe(
      format(new Date(iso), 'd.M.yyyy HH:mm', { locale: fi }),
    );
    expect(formatAuditValue('paidAt', iso)).not.toBe(iso);
  });

  it('formats date-only strings without a time or a day shift', () => {
    expect(formatAuditValue('validUntil', '2026-11-30')).toBe('30.11.2026');
  });

  it('renders secrets and the literal "changed" as muutettu', () => {
    expect(formatAuditValue('keycode', '1234')).toBe('muutettu');
    expect(formatAuditValue('status', 'changed')).toBe('muutettu');
  });

  it('renders null and undefined as an em dash', () => {
    expect(formatAuditValue('status', null)).toBe('—');
    expect(formatAuditValue('status', undefined)).toBe('—');
  });

  it('falls back to String for unknown values', () => {
    expect(formatAuditValue('name', 'PitVa-huivi')).toBe('PitVa-huivi');
    expect(formatAuditValue('stock', 12)).toBe('12');
  });
});

describe('entityHref', () => {
  it('links entities that have an admin page', () => {
    expect(entityHref('order', 'order1', 'order.refund')).toBe('/admin/orders');
    expect(entityHref('item', 'item1', 'item.update')).toBe('/admin/items/item1');
    expect(entityHref('event', 'event1', 'event.update')).toBe('/admin/events/event1');
    expect(entityHref('kammi_booking', 'booking1', 'kammi.booking_confirmed')).toBe(
      '/admin/kammi/booking1',
    );
    expect(entityHref('category', 'cat1', 'category.update')).toBe('/admin/categories');
    expect(entityHref('discount', 'disc1', 'discount.update')).toBe('/admin/discounts');
    expect(entityHref('user', 'user1', 'user.role_change')).toBe('/admin/users');
    expect(entityHref('accounting_class', 'ac1', 'accounting_class.create')).toBe(
      '/admin/accounting-classes',
    );
  });

  it('resolves settings targets from the action code', () => {
    expect(entityHref('settings', null, 'settings.invoice_update')).toBe(
      '/admin/settings/laskutus',
    );
    expect(entityHref('settings', null, 'kammi.settings_update')).toBe('/admin/kammi/settings');
    expect(entityHref('settings', null, 'settings.site_update')).toBe('/admin/settings');
  });

  it('returns null without an id', () => {
    expect(entityHref('item', null, 'item.update')).toBeNull();
    expect(entityHref('order', null, 'order.refund')).toBeNull();
  });
});

describe('shortOrderId', () => {
  it('keeps the last 8 characters, uppercased and prefixed', () => {
    expect(shortOrderId('clx1234567890abcdef')).toBe('#90ABCDEF');
  });
});

describe('recordAudit', () => {
  it('writes the row shape for a USER actor with changes', async () => {
    create.mockResolvedValue({});
    await recordAudit({
      actor: { type: 'USER', email: 'admin@example.com' },
      action: 'item.update',
      entityType: 'item',
      entityId: 'item1',
      entityLabel: 'Pipo',
      summary: 'Tuotetta Pipo muokattiin.',
      changes: [{ field: 'name', before: 'Vanha', after: 'Uusi' }],
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toEqual({
      data: {
        actorType: 'USER',
        actorEmail: 'admin@example.com',
        action: 'item.update',
        entityType: 'item',
        entityId: 'item1',
        entityLabel: 'Pipo',
        summary: 'Tuotetta Pipo muokattiin.',
        changes: [{ field: 'name', before: 'Vanha', after: 'Uusi' }],
      },
    });
  });

  it('stores actorEmail null and Prisma.DbNull for empty changes on a non-USER actor', async () => {
    create.mockResolvedValue({});
    await recordAudit({
      actor: { type: 'STRIPE' },
      action: 'order.paid',
      entityType: 'order',
      summary: 'Maksu vastaanotettu.',
      changes: [],
    });

    const data = create.mock.calls[0][0].data;
    expect(data.actorType).toBe('STRIPE');
    expect(data.actorEmail).toBeNull();
    expect(data.entityId).toBeNull();
    expect(data.entityLabel).toBeNull();
    expect(data.changes).toBe(Prisma.DbNull);
  });

  it('writes through the provided transaction client', async () => {
    const txCreate = vi.fn().mockResolvedValue({});
    await recordAudit(
      {
        actor: { type: 'SYSTEM' },
        action: 'user.restore',
        entityType: 'user',
        summary: 'Käyttäjä palautettiin.',
      },
      { auditLog: { create: txCreate } } as unknown as Prisma.TransactionClient,
    );

    expect(txCreate).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
  });
});
