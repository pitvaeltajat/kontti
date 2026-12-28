import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { reportError } from '@/lib/reportError';

export const dynamic = 'force-dynamic';

const RETENTION_DAYS = 90;

/** Daily (vercel.json): delete EmailLog rows past retention; they hold personal data. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }
  try {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const { count } = await prisma.emailLog.deleteMany({ where: { createdAt: { lt: cutoff } } });
    return NextResponse.json({ deleted: count });
  } catch (err) {
    await reportError('Sähköpostilokin siivous epäonnistui:', err);
    return NextResponse.json({ message: 'Failed to prune the email log' }, { status: 500 });
  }
}
