import { NextResponse, type NextRequest } from 'next/server';

// Forwards the request path so the root layout can mark the active nav link.
export function middleware(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set('x-pathname', request.nextUrl.pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Pages only. Skip API routes (they enforce their own auth), Next internals,
  // and static assets.
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|icon.svg).*)'],
};
