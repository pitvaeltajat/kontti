'use client';

import { useState, useSyncExternalStore } from 'react';
import { Copy, Share2 } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FormError } from '@/components/ui/field';
import { HoldCountdown } from '@/components/hold-countdown';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingPill } from '@/components/ui/loading-pill';
import { useToast } from '@/components/ui/toast';

export function KammiPayment({
  token,
  name,
  start,
  end,
  nights,
  total,
  holdExpiresAt,
}: {
  token: string;
  name: string;
  start: string;
  end: string;
  nights: number;
  total: string;
  holdExpiresAt?: string | null;
}) {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { success } = useToast();
  const url = useSyncExternalStore(
    () => () => {},
    () => window.location.href,
    () => '',
  );
  const message = `Hei! Kammin varaus ${start}–${end} (${nights} yötä) on tehty nimellä ${name}. Hinta on ${total}. Voit maksaa varauksen tästä: ${url}`;
  async function share() {
    if (navigator.share) await navigator.share({ title: 'Kammin maksu', text: message, url });
    else {
      await navigator.clipboard.writeText(message);
      success('Linkki kopioitu', { description: 'Voit lähettää sen maksajalle.' });
    }
  }
  async function pay() {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/kammi/payment/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() || undefined }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setError(data.error ?? 'Maksua ei voitu aloittaa.');
        return;
      }
      window.location.assign(data.url);
    } catch {
      setError('Yhteysvirhe. Yritä uudelleen.');
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="container flex justify-center py-12">
      <Card className="w-full max-w-xl">
        <CardHeader className="items-center text-center">
          <Share2 className="size-12 text-primary" />
          <CardTitle>Kammin maksu</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="rounded-md border p-4 text-sm">
            <p className="font-semibold">Kammi</p>
            <p>
              {start} – {end} ({nights} yötä)
            </p>
            <p className="mt-2">Varaaja: {name}</p>
            <p className="mt-2 text-lg font-bold">{total}</p>
          </div>
          {/* Payer-separated holds are indefinite (holdExpiresAt: null), so the
              countdown only appears if a hold deadline is ever set. */}
          {holdExpiresAt ? (
            <HoldCountdown expiresAt={holdExpiresAt} />
          ) : (
            <p className="text-sm text-muted-foreground">
              Varaus on pidossa maksua varten. Jaa tämä maksuohje maksajalle. Varaus pysyy voimassa,
              kunnes se maksetaan tai ylläpito peruu sen.
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <Button variant="outline" className="sm:col-span-2" onClick={share}>
              <Share2 className="size-4" /> Jaa maksuohje
            </Button>
            <Button
              variant="outline"
              onClick={async () => {
                await navigator.clipboard.writeText(url);
                success('Linkki kopioitu', { description: 'Voit lähettää sen maksajalle.' });
              }}
            >
              <Copy className="size-4" /> Kopioi linkki
            </Button>
            <a
              className={buttonVariants({ variant: 'outline' })}
              href={`mailto:?subject=${encodeURIComponent('Kammin maksu')}&body=${encodeURIComponent(message)}`}
            >
              Lähetä sähköpostilla
            </a>
          </div>
          <div className="space-y-3 border-t pt-4">
            <div className="space-y-1.5">
              <Label htmlFor="kammi-payer-email">Maksajan sähköposti (valinnainen)</Label>
              <Input
                id="kammi-payer-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="maksaja@example.com"
              />
            </div>
            <Button variant="cta" className="w-full" onClick={pay} disabled={loading}>
              {loading ? <LoadingPill className="bg-current/25" /> : 'Maksa nyt'}
            </Button>
          </div>
          <FormError className="rounded-md bg-destructive/10 px-3 py-2 text-sm">{error}</FormError>
        </CardContent>
      </Card>
    </div>
  );
}
