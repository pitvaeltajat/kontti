import { Skeleton } from '@/components/ui/skeleton';

export default function AdminKammiBookingLoading() {
  return (
    <div aria-busy="true" className="max-w-3xl">
      <div className="mb-6">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="mt-2 h-8 w-56" />
      </div>
      <div className="rounded-lg border bg-card p-5 shadow-sm">
        <div className="flex items-center justify-between border-b pb-4">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-5 w-20" />
        </div>
        <div className="grid gap-x-6 gap-y-4 pt-5 sm:grid-cols-2">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="space-y-2">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-4 w-32" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
