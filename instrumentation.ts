import type { Instrumentation } from 'next';

/**
 * Show server-rendered times in Finnish time. Vercel runs in UTC and reserves
 * the TZ env var, so set it here; Node picks up the change at runtime.
 */
export function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') process.env.TZ = 'Europe/Helsinki';
}

/** Mail uncaught server errors (render, route, action) to ERROR_REPORT_EMAIL. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { reportError } = await import('@/lib/reportError');
  await reportError(`${request.method} ${context.routePath} (${context.routeType})`, err);
};
