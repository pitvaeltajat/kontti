'use client';

import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function Error({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      <AlertTriangle className="mt-px size-4 shrink-0" aria-hidden="true" />
      <div className="flex flex-col items-start gap-2">
        <span>Sivun lataus epäonnistui. Yritä hetken kuluttua uudelleen.</span>
        {error.digest && (
          <span className="text-xs text-destructive/80">Virhekoodi: {error.digest}</span>
        )}
        <Button variant="outline" size="sm" onClick={retry}>
          Yritä uudelleen
        </Button>
      </div>
    </div>
  );
}
