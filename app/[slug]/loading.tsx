import { Skeleton } from '@/components/ui/skeleton';

/** Item and event detail page: breadcrumb, image, then title, price, buttons. */
export default function Loading() {
  return (
    <div className="container py-8" aria-busy="true">
      <Skeleton className="mb-6 h-4 w-48" />
      <div className="grid gap-8 md:grid-cols-2">
        <Skeleton className="aspect-square w-full rounded-md md:max-w-xl" />
        <div>
          <Skeleton className="h-4 w-24" />
          <Skeleton className="mt-2 h-8 w-3/4" />
          <Skeleton className="mt-4 h-9 w-32" />
          <div className="mt-5 space-y-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
          <Skeleton className="mt-6 h-11 w-full sm:w-56" />
          <Skeleton className="mt-8 h-28 w-full rounded-lg" />
        </div>
      </div>
    </div>
  );
}
