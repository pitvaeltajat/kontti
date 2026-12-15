import type { Metadata } from 'next';
import { ConsentSettingsButton } from '@/components/analytics/consent-settings-button';

export const metadata: Metadata = { title: 'Evästeet ja analytiikka' };

export default function TietosuojaPage() {
  return (
    <div className="container py-8">
      <div className="max-w-2xl">
        <h1 className="text-2xl font-bold">Evästeet ja analytiikka</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Tämä sivu kertoo, miten Kontti käyttää evästeitä ja analytiikkaa.
        </p>

        <section className="mt-6">
          <h2 className="text-lg font-semibold">Analytiikka</h2>
          <p className="mt-2 text-sm leading-relaxed text-foreground/90">
            Kontti käyttää Google Analytics -analytiikkaa Google Tag Managerin kautta ymmärtääkseen,
            miten sivustoa käytetään. Analytiikkaevästeet asetetaan vain, jos hyväksyt ne. Voit
            muuttaa valintaasi milloin tahansa.
          </p>
        </section>

        <section className="mt-6 border-t pt-6">
          <h2 className="text-lg font-semibold">Mitä tietoja kerätään</h2>
          <p className="mt-2 text-sm leading-relaxed text-foreground/90">
            Analytiikka kerää tietoa muun muassa vierailluista sivuista, laitteesta ja selaimesta
            sekä likimääräisestä sijainnista. Emme lähetä analytiikkaan nimeäsi,
            sähköpostiosoitettasi tai muita suoria tunnistetietoja.
          </p>
        </section>

        <section className="mt-6 border-t pt-6">
          <h2 className="text-lg font-semibold">Muuta valintaa</h2>
          <p className="mt-2 text-sm leading-relaxed text-foreground/90">
            Voit avata evästeasetukset uudelleen ja muuttaa valintaasi milloin tahansa.
          </p>
          <p className="mt-[0.85rem]">
            <ConsentSettingsButton />
          </p>
        </section>

        <section className="mt-6 border-t pt-6">
          <h2 className="text-lg font-semibold">Yhteystiedot</h2>
          <p className="mt-2 text-sm leading-relaxed text-foreground/90">
            Kysymyksiä tietosuojasta? Ota yhteyttä:{' '}
            <a
              href="mailto:info@pitkajarvenvaeltajat.fi"
              className="text-primary underline underline-offset-2 hover:decoration-2"
            >
              info@pitkajarvenvaeltajat.fi
            </a>
          </p>
        </section>
      </div>
    </div>
  );
}
