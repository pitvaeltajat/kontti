import type { Metadata } from 'next';
import { requireSuperAdmin } from '@/lib/admin-guard';
import { getSession } from '@/lib/session';
import { getInvoiceSettings } from '@/lib/invoiceSettings';
import { InvoiceSettingsForm } from '@/components/admin/invoice-settings-form';

export const metadata: Metadata = { title: 'Laskutus' };

export default async function AdminInvoiceSettingsPage() {
  await requireSuperAdmin();
  const session = await getSession();
  const settings = await getInvoiceSettings();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Laskutus</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Laskuttajan tiedot ja laskun asetukset. Nämä tiedot tulostuvat asiakkaille lähetettävään
          laskuun.
        </p>
      </div>
      <InvoiceSettingsForm
        settings={{
          legalName: settings?.legalName ?? '',
          businessId: settings?.businessId ?? '',
          vatStatus: settings?.vatStatus ?? '',
          address: settings?.address ?? '',
          postal: settings?.postal ?? '',
          email: settings?.email ?? '',
          phone: settings?.phone ?? '',
          website: settings?.website ?? '',
          vatNote: settings?.vatNote ?? '',
          termDays: settings?.termDays ?? 14,
          footer: settings?.footer ?? '',
          iban: settings?.iban ?? '',
          bic: settings?.bic ?? '',
          accountHolder: settings?.accountHolder ?? '',
        }}
        currentUserEmail={session?.user?.email ?? ''}
        recordUpdatedAt={settings?.updatedAt.toISOString() ?? null}
      />
    </div>
  );
}
