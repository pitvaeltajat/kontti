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

/**
 * True when an invoice can actually be paid: the seller details are present and
 * the troop's own bank account (IBAN) is configured. Self-issued invoices print
 * these details, so without an IBAN there is nowhere to send the money.
 */
export function isInvoicePaymentConfigured(
  settings: { legalName: string; businessId: string; iban: string } | null,
): boolean {
  return isInvoiceSettingsConfigured(settings) && Boolean(settings?.iban.trim());
}
