import { sendEmail } from '@/lib/emails/ses-client';
import { renderEmail, escapeHtml } from '@/lib/emails/layout';

// ponytail: per-instance throttle; a burst across many instances can still
// send one mail each. Move to a DB/KV-backed throttle if that gets noisy.
const THROTTLE_MS = 15 * 60 * 1000;
const lastSent = new Map<string, number>();

/** Whether a report for `label` may be mailed now; records the send. */
export function shouldMail(label: string, now = Date.now()): boolean {
  const last = lastSent.get(label);
  if (last != null && now - last < THROTTLE_MS) return false;
  lastSent.set(label, now);
  return true;
}

export function renderErrorReport(
  label: string,
  error: unknown,
): { subject: string; html: string } {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error && error.stack ? error.stack : '';
  return {
    subject: `Virhe: ${label}`.slice(0, 150),
    html: renderEmail(`
      <h1>Kontissa tapahtui virhe</h1>
      <div class="info-box"><strong>${escapeHtml(label)}</strong><br>${escapeHtml(message)}</div>
      <p>Aika: ${new Date().toISOString()}</p>
      ${stack ? `<pre style="white-space:pre-wrap;font-size:12px">${escapeHtml(stack)}</pre>` : ''}
      <p>Saman virheen toistot 15 minuutin sisällä eivät lähetä uutta viestiä.</p>
    `),
  };
}

/**
 * Log an error and mail it to ERROR_REPORT_EMAIL (throttled per label).
 * Never throws: it runs inside catch blocks whose callers must carry on.
 */
export async function reportError(label: string, error?: unknown): Promise<void> {
  console.error(label, error);
  const to = process.env.ERROR_REPORT_EMAIL;
  if (!to || process.env.NODE_ENV !== 'production' || !shouldMail(label)) return;
  try {
    const { subject, html } = renderErrorReport(label, error);
    await sendEmail(to, subject, html, undefined, { replyTo: null });
  } catch (mailError) {
    console.error('Virheraportin lähetys epäonnistui:', mailError);
  }
}
