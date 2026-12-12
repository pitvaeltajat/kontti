'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useToast } from '@/components/ui/toast';

export function CopyReferenceButton({ value }: { value: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      toast.success('Viitenumero kopioitu', { description: value });
    } catch {
      toast.error('Kopiointi ei onnistunut', {
        description: `Kopioi viitenumero käsin: ${value}`,
      });
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      className="inline-flex items-center gap-1 font-sans text-xs font-semibold text-primary hover:underline"
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      <span>Kopioi</span>
    </button>
  );
}
