import type { Instrumentation } from 'next';

/** Mail uncaught server errors (render, route, action) to ERROR_REPORT_EMAIL. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { reportError } = await import('@/lib/reportError');
  await reportError(`${request.method} ${context.routePath} (${context.routeType})`, err);
};
