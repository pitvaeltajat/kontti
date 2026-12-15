import { reportError } from '@/lib/reportError';
import type { Metadata } from 'next';
import { requireSuperAdmin } from '@/lib/admin-guard';
import { kammiCalendarConfigured } from '@/lib/googleCalendar';
import { loadKammiPaceBookings } from '@/lib/kammiPaceData';
import { computePace, PACE_MONTHS, type PaceGroup, type PaceTable } from '@/lib/kammiPace';
import { Card } from '@/components/ui/card';
import { KammiPaceChart } from '@/components/admin/kammi-pace-chart';

export const metadata: Metadata = { title: 'Kammin varaustahti' };
export const dynamic = 'force-dynamic';

const GROUPS: { group: PaceGroup; title: string }[] = [
  { group: 'all', title: 'Kaikki varaukset' },
  { group: 'pitva', title: 'PitVa' },
  { group: 'other', title: 'Ulkopuoliset' },
];

const fmt = (n: number) => n.toLocaleString('fi-FI', { maximumFractionDigits: 1 });

function PaceTableView({ table }: { table: PaceTable }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-right text-sm tabular-nums">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th className="py-1 pr-3 text-left font-medium">Kuukausi</th>
            {table.years.map((s) => (
              <th key={s.year} className="px-2 py-1 font-medium">
                {s.year}
              </th>
            ))}
            <th className="px-2 py-1 font-medium">Aiempien ka.</th>
          </tr>
        </thead>
        <tbody>
          {PACE_MONTHS.map((label, i) => (
            <tr key={label} className="border-t">
              <td className="py-1 pr-3 text-left">{label}</td>
              {table.years.map((s) => (
                <td key={s.year} className="px-2 py-1">
                  {s.points[i] ?? <span className="text-muted-foreground">–</span>}
                </td>
              ))}
              <td className="px-2 py-1 text-muted-foreground">{fmt(table.average[i])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function KammiPacePage() {
  await requireSuperAdmin();
  const now = new Date();
  const currentYear = Number(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Helsinki', year: 'numeric' }).format(now),
  );

  if (!kammiCalendarConfigured()) {
    return <p className="text-sm text-muted-foreground">Kammin kalenteria ei ole määritetty.</p>;
  }

  let bookings;
  try {
    bookings = await loadKammiPaceBookings(now);
  } catch (err) {
    await reportError('Kammin varaustahdin lataus epäonnistui:', err);
    return (
      <p className="text-sm text-destructive">
        Kammin kalenteria ei voitu lukea. Yritä hetken kuluttua uudelleen.
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Kammin varaustahti</h1>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
          Montako varausta kullekin vuodelle on kertynyt kuukausittain. Varaus lasketaan sille
          vuodelle, jolloin vierailu alkaa, siitä hetkestä kun se tehtiin. Ennakko = edellisen
          vuoden puolella tehdyt varaukset. Vuoden päätyttyä jälkikäteen kirjattuja varauksia ei
          lasketa. Tiedot tulevat Kammin varauskalenterista; PitVa = varauksen taho tai otsikko
          mainitsee PitVan. Koronavuodet 2021–2022 on jätetty pois vertailusta.
        </p>
      </div>

      {GROUPS.map(({ group, title }) => {
        const table = computePace(bookings, group, now);
        return (
          <Card key={group} className="space-y-4 p-5">
            <h2 className="text-base font-semibold">{title}</h2>
            <KammiPaceChart table={table} currentYear={currentYear} />
            <PaceTableView table={table} />
          </Card>
        );
      })}
    </div>
  );
}
