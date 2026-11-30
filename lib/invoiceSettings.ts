import { prisma } from '@/lib/prisma';

/** The singleton invoice settings row, or null if it has never been saved. */
export async function getInvoiceSettings() {
  return prisma.invoiceSettings.findUnique({ where: { id: 'singleton' } });
}

/** True when the minimum seller details needed to issue an invoice are present. */
export function isInvoiceSettingsConfigured(
  settings: { legalName: string; businessId: string } | null,
): boolean {
  return Boolean(settings?.legalName.trim() && settings?.businessId.trim());
}
