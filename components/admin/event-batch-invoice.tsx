'use client';

import { useActionState, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Send } from 'lucide-react';
import { sendEventInvoices, type ActionResult } from '@/lib/actions/admin';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useToast } from '@/components/ui/toast';

export function EventBatchInvoice({
  eventId,
  pendingCount,
  dueDateLabel,
}: {
  eventId: string;
  pendingCount: number;
  dueDateLabel?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const toast = useToast();
  const router = useRouter();

  const [state, action, pending] = useActionState(
    async (prev: ActionResult, formData: FormData) => {
      const result = await sendEventInvoices(prev, formData);
      if (result.ok) {
        setOpen(false);
        toast.success(result.message ?? 'Laskut lähetetty');
        router.refresh();
      } else {
        toast.error(result.message ?? result.error ?? 'Laskujen lähetys epäonnistui');
      }
      return result;
    },
    {},
  );

  if (pendingCount === 0) {
    return (
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-dashed bg-card px-5 py-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold">Ei lähetettäviä laskuja</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Kaikki ilmoittautumiset on jo laskutettu. Uudet ilmoittautumiset kerääntyvät tähän.
          </p>
        </div>
        <Button variant="secondary" disabled>
          Lähetä laskut (0)
        </Button>
      </div>
    );
  }

  const invoicesLabel = `${pendingCount} ${pendingCount === 1 ? 'lasku' : 'laskua'}`;

  return (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-l-[3px] border-primary/25 border-l-primary bg-primary/5 px-5 py-4">
      <div className="min-w-0">
        <p className="text-sm font-semibold">Laskujen erälähetys</p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {pendingCount} ilmoittautumista odottaa laskua. Laskut luodaan ja lähetetään
          sähköpostiin nyt, ja kaikille tulee sama eräpäivä.
        </p>
      </div>
      <Button variant="cta" onClick={() => setOpen(true)}>
        <Send /> Lähetä laskut ({pendingCount})
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Lähetä laskut"
        description={`Lähetetään ${invoicesLabel} sähköpostiin. Kaikille tulee sama eräpäivä${
          dueDateLabel ? ` (${dueDateLabel})` : ''
        }. Tätä ei voi perua.`}
        confirmLabel={`Lähetä laskut (${pendingCount})`}
        cancelLabel="Peruuta"
        onConfirm={() => formRef.current?.requestSubmit()}
        pending={pending}
        error={state.message ?? state.error}
      >
        <form ref={formRef} action={action}>
          <input type="hidden" name="eventId" value={eventId} />
        </form>
      </ConfirmDialog>
    </div>
  );
}
