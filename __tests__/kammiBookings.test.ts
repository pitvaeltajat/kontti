import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  accountingClassUpsert,
  settingsUpsert,
  bookingFindMany,
  bookingUpdateMany,
  bookingCreate,
  bookingFindUnique,
  bookingUpdate,
  fetchKammiBusyRanges,
  createKammiEvent,
  deleteKammiEvent,
} = vi.hoisted(() => ({
  accountingClassUpsert: vi.fn(),
  settingsUpsert: vi.fn(),
  bookingFindMany: vi.fn(),
  bookingUpdateMany: vi.fn(),
  bookingCreate: vi.fn(),
  bookingFindUnique: vi.fn(),
  bookingUpdate: vi.fn(),
  fetchKammiBusyRanges: vi.fn(),
  createKammiEvent: vi.fn(),
  deleteKammiEvent: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {
    accountingClass: { upsert: accountingClassUpsert },
    kammiSettings: { upsert: settingsUpsert },
    kammiBooking: {
      findMany: bookingFindMany,
      updateMany: bookingUpdateMany,
      create: bookingCreate,
      findUnique: bookingFindUnique,
      update: bookingUpdate,
    },
  },
}));

vi.mock('@/lib/googleCalendar', () => ({
  fetchKammiBusyRanges,
  createKammiEvent,
  deleteKammiEvent,
}));

import { createKammiHold } from '@/lib/kammiBookings';

const settings = {
  id: 'singleton',
  active: true,
  weekendScoutCents: 20000,
  weekendOtherCents: 30000,
  weekdayScoutCents: 5000,
  weekdayOtherCents: 10000,
  minNights: 1,
  maxNights: 14,
  accountingClassId: 'income-3500',
};

const input = {
  startISO: '2027-01-29',
  endISO: '2027-01-31',
  tier: 'OTHER' as const,
  email: 'varaaja@example.com',
  name: 'Testi Varaaja',
  phone: null,
  organization: null,
  eventInfo: null,
  hostQuestions: null,
  billingEmail: null,
  requestKey: 'test-request-key-1234',
  termsAccepted: true,
};

describe('createKammiHold', () => {
  beforeEach(() => {
    accountingClassUpsert.mockResolvedValue({ id: 'income-3500' });
    settingsUpsert.mockResolvedValue(settings);
    bookingFindMany.mockResolvedValue([]);
    bookingUpdateMany.mockResolvedValue({ count: 0 });
    fetchKammiBusyRanges.mockResolvedValue([]);
    createKammiEvent.mockResolvedValue(null);
    deleteKammiEvent.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it('replays the existing booking when the request key insert races', async () => {
    const existing = { id: 'b1', requestKey: input.requestKey, status: 'PENDING' };
    bookingCreate.mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }));
    bookingFindUnique.mockResolvedValue(existing);

    const result = await createKammiHold(input);

    expect(result).toEqual({ ok: true, booking: existing, replayed: true });
    expect(bookingFindUnique).toHaveBeenCalledWith({ where: { requestKey: input.requestKey } });
  });

  it('rethrows the unique-constraint error when no booking is found for the request key', async () => {
    const error = Object.assign(new Error('dup'), { code: 'P2002' });
    bookingCreate.mockRejectedValue(error);
    bookingFindUnique.mockResolvedValue(null);

    await expect(createKammiHold(input)).rejects.toBe(error);
  });

  it('returns a friendly error when the exclusion constraint rejects the dates', async () => {
    bookingCreate.mockRejectedValue(new Error('KammiBooking_no_overlap constraint violated'));

    const result = await createKammiHold(input);

    expect(result).toEqual({
      ok: false,
      error: 'Joku ehti varata valitut päivät. Valitse toiset päivät.',
    });
    expect(bookingFindUnique).not.toHaveBeenCalled();
  });
});
