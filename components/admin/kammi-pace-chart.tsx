import type { PaceTable } from '@/lib/kammiPace';

const W = 640;
const H = 260;
const PAD = { top: 12, right: 12, bottom: 28, left: 32 };
const SHORT = [
  'Enn.',
  'tam',
  'hel',
  'maa',
  'huh',
  'tou',
  'kes',
  'hei',
  'elo',
  'syy',
  'lok',
  'mar',
  'jou',
];

/**
 * Cumulative pace lines: the current year bold, last year in the CTA colour,
 * older years faint, the average of completed years dashed. Server-rendered SVG.
 */
export function KammiPaceChart({ table, currentYear }: { table: PaceTable; currentYear: number }) {
  const max = Math.max(
    1,
    ...table.average,
    ...table.years.flatMap((s) => s.points.filter((p): p is number => p != null)),
  );
  const yMax = Math.ceil(max / 5) * 5;
  const x = (i: number) => PAD.left + (i / 12) * (W - PAD.left - PAD.right);
  const y = (v: number) => PAD.top + (1 - v / yMax) * (H - PAD.top - PAD.bottom);
  const path = (pts: (number | null)[]) =>
    pts
      .map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`))
      .filter(Boolean)
      .map((p, i) => `${i ? 'L' : 'M'}${p}`)
      .join(' ');

  const style = (year: number) =>
    year === currentYear
      ? { stroke: 'var(--color-primary)', width: 3, opacity: 1 }
      : year === currentYear - 1
        ? { stroke: 'var(--color-cta)', width: 2, opacity: 1 }
        : year > currentYear
          ? { stroke: 'var(--color-primary)', width: 2, opacity: 0.5 }
          : { stroke: 'var(--color-muted-foreground)', width: 1.25, opacity: 0.35 };

  const ticks = Array.from({ length: 6 }, (_, i) => (yMax / 5) * i);
  // Draw faint lines first so the highlighted ones sit on top.
  const ordered = [...table.years].sort((a, b) => style(a.year).width - style(b.year).width);

  return (
    <figure>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full"
        role="img"
        aria-label="Kertyneet varaukset kuukausittain"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(t)}
              y2={y(t)}
              stroke="var(--color-border)"
            />
            <text
              x={PAD.left - 6}
              y={y(t) + 4}
              textAnchor="end"
              fontSize="10"
              fill="var(--color-muted-foreground)"
            >
              {t}
            </text>
          </g>
        ))}
        {SHORT.map((m, i) => (
          <text
            key={m}
            x={x(i)}
            y={H - 8}
            textAnchor="middle"
            fontSize="10"
            fill="var(--color-muted-foreground)"
          >
            {m}
          </text>
        ))}
        <path
          d={path(table.average)}
          fill="none"
          stroke="var(--color-foreground)"
          strokeWidth={1.5}
          strokeDasharray="5 4"
        />
        {ordered.map((s) => {
          const st = style(s.year);
          const last = s.points.reduce<number>((acc, v, i) => (v == null ? acc : i), -1);
          return (
            <g key={s.year} opacity={st.opacity}>
              <path
                d={path(s.points)}
                fill="none"
                stroke={st.stroke}
                strokeWidth={st.width}
                strokeLinejoin="round"
              />
              {last >= 0 && s.year >= currentYear - 1 && (
                <circle cx={x(last)} cy={y(s.points[last]!)} r={st.width + 1} fill={st.stroke} />
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {table.years
          .filter((s) => s.year >= currentYear - 1)
          .map((s) => (
            <span key={s.year} className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-0.5 w-4"
                style={{ background: style(s.year).stroke, opacity: style(s.year).opacity }}
              />
              {s.year}
            </span>
          ))}
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-4 border-t border-dashed border-foreground" />
          Aiempien ka. ({table.averageYears.at(-1)}–{table.averageYears[0]})
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4 bg-muted-foreground opacity-35" />
          Vanhemmat vuodet
        </span>
      </figcaption>
    </figure>
  );
}
