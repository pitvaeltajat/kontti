import { NextResponse } from 'next/server';
import { reportError } from '@/lib/reportError';
import { reconcileHolviPayments } from '@/lib/holviReconcile';

export const dynamic = 'force-dynamic';

/**
 * Daily Holvi reconciliation (scheduled in vercel.json). Reads incoming Holvi
 * transactions, matches Kontti-format references to open invoices and marks
 * those orders paid; every other payment is ignored. `?dryRun=1` reports what a
 * run would change without writing.
 *
 * Vercel Cron calls it with `Authorization: Bearer $CRON_SECRET`.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }

  const dryRun = new URL(request.url).searchParams.get('dryRun') === '1';

  try {
    const result = await reconcileHolviPayments({ dryRun });
    return NextResponse.json({ message: 'Holvi reconciliation completed', ...result });
  } catch (error) {
    await reportError('Holvi reconciliation error:', error);
    return NextResponse.json({ message: 'Failed to reconcile Holvi payments' }, { status: 500 });
  }
}
