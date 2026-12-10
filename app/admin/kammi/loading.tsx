import { Skeleton } from '@/components/ui/skeleton';

export default function AdminKammiLoading() {
  return (
    <div aria-busy="true">
      <div className="mb-6 flex items-center gap-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-5 w-20" />
      </div>
      <div className="space-y-3">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="rounded-lg border bg-card p-4 shadow-sm">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="mt-2 h-4 w-2/3" />
          </div>
        ))}
      </div>
    </div>
  );
}
