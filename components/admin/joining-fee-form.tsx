'use client';

import { useActionState } from 'react';
import { retryJoiningFeeInvoice, sendJoiningFeeInvoice } from '@/lib/actions/joiningFee';
import type { ActionResult } from '@/lib/actions/admin';
import { Button } from '@/components/ui/button';
import { Field, FormError } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { LoadingPill } from '@/components/ui/loading-pill';
import { useToast } from '@/components/ui/toast';

type State = ActionResult & { name?: string; email?: string };

export function JoiningFeeForm() {
  const toast = useToast();
  const [state, action, pending] = useActionState(
    async (prev: State, formData: FormData): Promise<State> => {
      const result = await sendJoiningFeeInvoice(prev, formData);
      if (result.ok) {
        toast.success('Lasku lähetetty', { description: result.message });
        return result;
      }
      // React resets the form after an action; keep what was typed on an error.
      return {
        ...result,
        name: String(formData.get('name') ?? ''),
        email: String(formData.get('email') ?? ''),
      };
    },
    {},
  );

  return (
    <form action={action} className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4">
      <Field label="Liittyneen nimi" htmlFor="joining-name" required className="min-w-60 flex-1">
        <Input
          id="joining-name"
          name="name"
          autoComplete="off"
          maxLength={120}
          defaultValue={state.name}
          required
        />
      </Field>
      <Field
        label="Laskutussähköposti"
        htmlFor="joining-email"
        required
        className="min-w-60 flex-1"
      >
        <Input
          id="joining-email"
          name="email"
          type="email"
          autoComplete="off"
          defaultValue={state.email}
          required
        />
      </Field>
      <Button type="submit" variant="cta" disabled={pending}>
        {pending ? <LoadingPill className="bg-current/25" /> : 'Lähetä lasku'}
      </Button>
      <FormError className="basis-full text-sm">{state.error}</FormError>
    </form>
  );
}

export function RetryJoiningFeeForm({ orderId }: { orderId: string }) {
  const toast = useToast();
  const [, action, pending] = useActionState(async (prev: ActionResult, formData: FormData) => {
    const result = await retryJoiningFeeInvoice(prev, formData);
    if (result.ok) toast.success(result.message ?? 'Lasku lähetetty');
    else toast.error(result.error ?? 'Lähetys epäonnistui');
    return result;
  }, {});

  return (
    <form action={action}>
      <input type="hidden" name="id" value={orderId} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        Lähetä uudelleen
      </Button>
    </form>
  );
}
