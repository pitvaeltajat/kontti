import { beforeEach, describe, expect, it, vi } from 'vitest';

const { requireSuperAdmin, buildKammiInvoice, buildOrderInvoice } = vi.hoisted(() => ({
  requireSuperAdmin: vi.fn(),
  buildKammiInvoice: vi.fn(),
  buildOrderInvoice: vi.fn(),
}));
vi.mock('@/lib/admin-guard', () => ({ requireSuperAdmin }));
vi.mock('@/lib/invoiceDocuments', () => ({ buildKammiInvoice, buildOrderInvoice }));

import { GET } from '@/app/admin/invoices/[kind]/[id]/route';

const get = (kind: string, id: string) =>
  GET(new Request('http://localhost'), { params: Promise.resolve({ kind, id }) });

describe('GET /admin/invoices/[kind]/[id]', () => {
  beforeEach(() => vi.resetAllMocks());

  it('refuses before building anything when the guard rejects', async () => {
    requireSuperAdmin.mockRejectedValue(new Error('NEXT_REDIRECT'));
    await expect(get('kammi', 'b1')).rejects.toThrow('NEXT_REDIRECT');
    expect(buildKammiInvoice).not.toHaveBeenCalled();
  });

  it('serves the Kammi invoice PDF inline', async () => {
    buildKammiInvoice.mockResolvedValue({
      pdf: new Uint8Array([37, 80, 68, 70]),
      booking: { invoiceNumber: '2026-0005' },
    });
    const res = await get('kammi', 'b1');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/pdf');
    expect(res.headers.get('Content-Disposition')).toContain('lasku-2026-0005.pdf');
  });

  it('404s for a booking without an invoice or an unknown kind', async () => {
    buildKammiInvoice.mockResolvedValue({
      pdf: new Uint8Array(),
      booking: { invoiceNumber: null },
    });
    expect((await get('kammi', 'b1')).status).toBe(404);
    expect((await get('nope', 'x')).status).toBe(404);
  });
});
