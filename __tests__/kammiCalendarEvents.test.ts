import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/googleAuth', () => ({ getGoogleAccessToken: async () => 'token' }));

import { fetchKammiCalendarEvents } from '@/lib/googleCalendar';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('fetchKammiCalendarEvents', () => {
  it('returns the checkout day as endISO and skips cancelled events', async () => {
    vi.stubEnv('KAMMI_CALENDAR_ID', 'cal');
    const created = '2026-01-01T00:00:00Z';
    vi.stubGlobal('fetch', async () =>
      Response.json({
        items: [
          // Fri–Sun by hand: Google's all-day end is the exclusive Monday.
          {
            id: 'a',
            created,
            summary: 'Sudet',
            start: { date: '2027-01-15' },
            end: { date: '2027-01-18' },
          },
          {
            id: 'b',
            created,
            status: 'cancelled',
            start: { date: '2027-01-20' },
            end: { date: '2027-01-21' },
          },
        ],
      }),
    );
    const events = await fetchKammiCalendarEvents('2027-01-01', '2027-02-01');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ id: 'a', startISO: '2027-01-15', endISO: '2027-01-17' });
  });
});
