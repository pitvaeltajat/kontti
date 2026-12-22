'use client';

import { useActionState, useRef, useState, type ReactNode } from 'react';
import { sendPaymentReminders } from '@/lib/actions/paymentReminders';
import type { ActionResult } from '@/lib/actions/admin';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';

export function PaymentRemindersForm({
  canSend,
  children,
}: {
  canSend: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const [, action, pending] = useActionState(async (prev: ActionResult, formData: FormData) => {
    const result = await sendPaymentReminders(prev, formData);
    setOpen(false);
    if (result.ok) toast.success(result.message ?? 'Muistutukset lähetetty');
    else toast.error(result.error ?? 'Lähetys epäonnistui');
    return result;
  }, {});

  return (
    <form ref={formRef} action={action} className="space-y-4">
      {children}
      {canSend && (
        <Button type="button" variant="cta" onClick={() => setOpen(true)} disabled={pending}>
          Lähetä valitut muistutukset
        </Button>
      )}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Lähetä muistutukset"
        description="Valituista laskuista lähtee muistutus sähköpostiin. Maksut haetaan ensin Holvista, ja jo maksetut ohitetaan. Lähetystä ei voi perua."
        confirmLabel="Lähetä muistutukset"
        cancelLabel="Peruuta"
        onConfirm={() => formRef.current?.requestSubmit()}
        pending={pending}
      />
    </form>
  );
}
