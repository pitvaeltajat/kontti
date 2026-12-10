import type { Metadata } from 'next';
import { CheckCircle2, Clock } from 'lucide-react';
import { ButtonLink } from '@/components/ui/button-link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Kiitos varauksesta' };

export default async function KammiThanksPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  const { status } = await searchParams;
  const free = status === 'free';
  const pending = status === 'pending';
  const invoice = status === 'invoice';

  const title = free
    ? 'Varaus vahvistettu'
    : pending || invoice
      ? 'Varaus vastaanotettu'
      : 'Maksu onnistui';

  const copy = free
    ? 'Pitkäjärven Vaeltajien jäsenen varaus on maksuton. Avainkaapin koodi ja ohjeet on lähetetty sähköpostiisi.'
    : pending
      ? 'Kämppäisäntä vahvistaa varauksen pian. Saat vahvistuksen ja ovikoodin sähköpostiisi.'
      : invoice
        ? 'Lasku on lähetetty sähköpostiisi. Varaus vahvistuu, kun lasku on maksettu.'
        : 'Varaus on vahvistettu. Avainkaapin koodi ja ohjeet on lähetetty sähköpostiisi.';

  return (
    <div className="container flex justify-center py-12">
      <Card className="w-full max-w-xl">
        <CardHeader className="items-center text-center">
          {pending || invoice ? (
            <Clock className="size-12 text-primary" />
          ) : (
            <CheckCircle2 className="size-12 text-success" />
          )}
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-4 text-center">
          <p className="text-sm text-muted-foreground">{copy}</p>
          <ButtonLink href="/kammi" variant="cta">
            Takaisin varauskalenteriin
          </ButtonLink>
        </CardContent>
      </Card>
    </div>
  );
}
