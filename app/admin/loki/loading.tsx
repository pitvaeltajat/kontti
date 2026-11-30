import { Skeleton } from '@/components/ui/skeleton';

export default function Loading() {
  return (
    <div>
      <div className="mb-6 flex items-center justify-between gap-3">
        <Skeleton className="h-8 w-40" />
        <div className="flex gap-2">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-8 w-24" />
        </div>
      </div>
      <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
        <table aria-busy="true" className="w-full min-w-[640px] text-left text-sm">
          <caption className="sr-only">Loki, ladataan</caption>
          <thead>
            <tr className="border-b text-xs uppercase text-muted-foreground">
              <th scope="col" className="w-11 px-4 py-3">
                <span className="sr-only">Laajenna</span>
              </th>
              <th scope="col" className="px-4 py-3 font-normal">
                Aika
              </th>
              <th scope="col" className="px-4 py-3 font-normal">
                Tekijä
              </th>
              <th scope="col" className="px-4 py-3 font-normal">
                Toiminto
              </th>
              <th scope="col" className="px-4 py-3 font-normal">
                Kohde
              </th>
              <th scope="col" className="px-4 py-3 font-normal">
                Yhteenveto
              </th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 3 }, (_, index) => (
              <tr key={index} className="border-b last:border-0">
                <td className="px-4 py-3" />
                <td className="px-4 py-3">
                  <Skeleton className="h-3 w-28" />
                </td>
                <td className="px-4 py-3">
                  <Skeleton className="h-3 w-36" />
                </td>
                <td className="px-4 py-3">
                  <Skeleton className="h-3 w-32" />
                </td>
                <td className="px-4 py-3">
                  <Skeleton className="h-3 w-28" />
                </td>
                <td className="px-4 py-3">
                  <Skeleton className="h-3 w-56" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
