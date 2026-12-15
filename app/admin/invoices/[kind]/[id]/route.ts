import { requireSuperAdmin } from '@/lib/admin-guard';
import { buildKammiInvoice, buildOrderInvoice } from '@/lib/invoiceDocuments';

export const runtime = 'nodejs';

/** Admin view of an issued invoice PDF: /admin/invoices/order/<id> or /admin/invoices/kammi/<id>. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ kind: string; id: string }> },
) {
  await requireSuperAdmin(); // route handlers skip the admin layout guard
  const { kind, id } = await params;
  const invoice =
    kind === 'order'
      ? await buildOrderInvoice({ id })
      : kind === 'kammi'
        ? await buildKammiInvoice(id)
        : null;
  const number =
    invoice && 'order' in invoice ? invoice.order.invoiceNumber : invoice?.booking.invoiceNumber;
  if (!invoice || !number) return new Response('Laskua ei löytynyt.', { status: 404 });
  return new Response(Buffer.from(invoice.pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="lasku-${number.replace(/[^\w-]/g, '')}.pdf"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
