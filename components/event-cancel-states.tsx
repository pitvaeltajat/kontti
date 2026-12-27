import { AlertTriangle, Link2, Mail, XCircle } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import { formatCents } from '@/lib/money';
import type { CancelMode, CancelParticipantView } from '@/lib/event-cancel';

const SUPPORT_EMAIL = 'info@pitkajarvenvaeltajat.fi';

function SupportLink() {
  return (
    <a
      href={`mailto:${SUPPORT_EMAIL}`}
      className={cn(buttonVariants({ variant: 'outline' }))}
    >
      Ota yhteyttä ylläpitoon
    </a>
  );
}

/** Unknown, expired or already-consumed cancellation link. */
export function CancelLinkExpired() {
  return (
    <div className="container flex justify-center py-12">
      <Card className="w-full max-w-md">
        <CardHeader className="items-center text-center">
          <Link2 className="size-12 text-warning" />
          <CardTitle>Peruutuslinkki ei ole enää voimassa</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-4 text-center">
          <p className="text-sm text-muted-foreground">
            Tämä peruutuslinkki on vanhentunut tai ilmoittautuminen on jo peruttu.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <ButtonLink href="/" variant="cta">
              Takaisin etusivulle
            </ButtonLink>
            <SupportLink />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** The registration deadline has passed; self-service is closed. */
export function CancelAfterDeadline() {
  return (
    <div className="container flex justify-center py-12">
      <Card className="w-full max-w-md">
        <CardHeader className="items-center text-center">
          <AlertTriangle className="size-12 text-warning" />
          <CardTitle>Peruutusaika on päättynyt</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-4 text-center">
          <p className="text-sm text-muted-foreground">
            Ilmoittautumisen peruutusaika on päättynyt. Ota yhteyttä ylläpitoon, niin käsittelemme
            asian.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <ButtonLink href="/" variant="cta">
              Takaisin etusivulle
            </ButtonLink>
            <SupportLink />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** No Stripe refund path and no self-issued invoice: the admin handles it. */
export function CancelAdminRequired() {
  return (
    <div className="container flex justify-center py-12">
      <Card className="w-full max-w-md">
        <CardHeader className="items-center text-center">
          <Mail className="size-12 text-warning" />
          <CardTitle>Peruutus hoidetaan ylläpidossa</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-center gap-4 text-center">
          <p className="text-sm text-muted-foreground">
            Tämän ilmoittautumisen peruutus ja mahdollinen hyvitys hoidetaan ylläpidossa. Ota
            yhteyttä sähköpostitse.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <ButtonLink href="/" variant="cta">
              Takaisin etusivulle
            </ButtonLink>
            <SupportLink />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/** The whole registration is cancelled. */
export function CancelDone({
  mode,
  eventName,
  dates,
  participants,
  refundedCents,
}: {
  mode: CancelMode;
  eventName: string;
  dates: string;
  participants: CancelParticipantView[];
  refundedCents: number;
}) {
  const invoice = mode === 'invoice';
  return (
    <div className="container flex justify-center py-12">
      <Card className="w-full max-w-2xl">
        <CardHeader className="items-center text-center">
          <XCircle className="size-12 text-muted-foreground" />
          <CardTitle>Ilmoittautuminen on peruttu</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="rounded-md border p-4 text-sm">
            <p className="font-semibold">{eventName}</p>
            {dates && <p className="text-muted-foreground">{dates}</p>}
            {participants.length > 0 && (
              <div className="mt-2 space-y-1">
                <p className="font-medium">Osallistujat</p>
                <ul className="space-y-1">
                  {participants.map((participant) => (
                    <li key={participant.id}>
                      <span className="text-muted-foreground line-through">
                        {participant.name}
                        {participant.cancelled && (
                          <span className="ml-1 no-underline">(peruttu)</span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="mt-2 text-lg font-bold">Yhteensä {formatCents(refundedCents)}</p>
          </div>

          <p className="text-sm text-muted-foreground">
            {invoice
              ? `Lasku hyvitetään ylläpidossa. Ota tarvittaessa yhteyttä: ${SUPPORT_EMAIL}.`
              : `Maksu ${formatCents(refundedCents)} palautetaan maksukortille. Palautus näkyy tililläsi muutaman arkipäivän kuluessa.`}
          </p>
          <ButtonLink href="/" variant="outline" className="w-full">
            Takaisin etusivulle
          </ButtonLink>
        </CardContent>
      </Card>
    </div>
  );
}
