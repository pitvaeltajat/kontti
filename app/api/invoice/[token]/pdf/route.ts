import { buildOrderInvoice } from '@/lib/invoiceDocuments';

export const runtime = 'nodejs';

/** The customer's invoice PDF, regenerated on demand from the order's access token. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invoice = await buildOrderInvoice({ invoiceAccessToken: token });
  if (!invoice) return new Response('Laskua ei löytynyt.', { status: 404 });
  return pdfResponse(invoice.pdf, invoice.invoiceNumber);
}

function pdfResponse(pdf: Uint8Array, invoiceNumber: string) {
  return new Response(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="lasku-${invoiceNumber.replace(/[^\w-]/g, '')}.pdf"`,
    },
  });
}
