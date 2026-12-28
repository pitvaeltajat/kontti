import { SESClient, SendEmailCommand, SendRawEmailCommand } from '@aws-sdk/client-ses';
import { prisma } from '@/lib/prisma';

// Mirrors klapi's utils/emails/ses-client.ts. In local dev (USE_LOCAL_SES=true)
// it points at aws-ses-v2-local so no real mail is sent; in production it uses
// the KAUPPA_AWS_* credentials. kontti sends from its own verified identity but
// via the same AWS account/region klapi uses.
const isLocal = process.env.USE_LOCAL_SES === 'true';

const ses = new SESClient({
  region: process.env.KAUPPA_AWS_REGION || 'eu-north-1',
  ...(isLocal
    ? {
        endpoint: 'http://localhost:8005',
        credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
      }
    : {
        credentials: {
          accessKeyId: process.env.KAUPPA_AWS_ACCESS_KEY_ID || '',
          secretAccessKey: process.env.KAUPPA_AWS_SECRET_ACCESS_KEY || '',
        },
      }),
});

/**
 * Replies to any kontti mail go to the cabin host, who answers booking and
 * order questions. Pass `replyTo: null` to send without one (error reports).
 */
export function defaultReplyTo(): string {
  return process.env.KAMMI_HOST_EMAIL || 'paavali.keppo@pitkajarvenvaeltajat.fi';
}

/** Every kontti mail subject carries this tag, applied in one place. */
export const SUBJECT_PREFIX = '[PitVa] ';

/** The SES hard limit for a raw (MIME) message, including attachments. */
const SES_MAX_RAW_BYTES = 10 * 1024 * 1024;

export type EmailAttachment = { filename: string; content: Buffer; contentType: string };

function wrapBase64(base64: string): string {
  return base64.match(/.{1,76}/g)?.join('\r\n') ?? '';
}

/** RFC 2047 B-encoding so Finnish characters survive in the subject header. */
function encodeSubject(subject: string): string {
  return `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
}

function safeFilename(filename: string): string {
  return filename.replace(/["\r\n]/g, '');
}

/**
 * Build a `multipart/mixed` MIME message: one base64 HTML part plus one base64
 * part per attachment. Kept pure (no SES client) so it can be unit-tested.
 */
export function buildRawEmail(opts: {
  from: string;
  to: string[];
  subject: string;
  html: string;
  attachments?: EmailAttachment[];
  replyTo?: string | null;
}): string {
  const boundary = `----=_Kontti_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
  // Header injection guard: a stored address must never smuggle CR/LF into the
  // raw MIME headers. Strip them and drop any address that still has one.
  const from = opts.from.replace(/[\r\n]/g, '');
  const to = opts.to
    .map((address) => address.replace(/[\r\n]/g, ''))
    .filter((address) => address.length > 0 && !/[\r\n]/.test(address));
  const replyTo = opts.replyTo?.replace(/[\r\n]/g, '');
  const lines: string[] = [
    `From: ${from}`,
    `To: ${to.join(', ')}`,
    ...(replyTo ? [`Reply-To: ${replyTo}`] : []),
    `Subject: ${encodeSubject(opts.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(Buffer.from(opts.html, 'utf8').toString('base64')),
  ];

  for (const attachment of opts.attachments ?? []) {
    lines.push(
      `--${boundary}`,
      `Content-Type: ${attachment.contentType}; name="${safeFilename(attachment.filename)}"`,
      `Content-Disposition: attachment; filename="${safeFilename(attachment.filename)}"`,
      'Content-Transfer-Encoding: base64',
      '',
      wrapBase64(attachment.content.toString('base64')),
    );
  }

  lines.push(`--${boundary}--`, '');
  return lines.join('\r\n');
}

/** Record a send attempt. Never throws: logging must not affect the mail. */
async function logEmail(data: {
  recipients: string;
  subject: string;
  messageId?: string;
  error?: string;
}): Promise<void> {
  try {
    await prisma.emailLog.create({ data });
  } catch (err) {
    // Not reportError: that sends mail, which would land back here.
    console.error('Sähköpostilokin kirjoitus epäonnistui:', err);
  }
}

/** Send one email through SES and record the outcome in EmailLog. */
export async function sendEmail(
  to: string | string[],
  subject: string,
  html: string,
  attachments?: EmailAttachment[],
  opts: { replyTo?: string | null } = {},
): Promise<void> {
  const toAddresses = (Array.isArray(to) ? to : [to]).filter(Boolean);
  if (toAddresses.length === 0) return;

  const taggedSubject = subject.startsWith(SUBJECT_PREFIX)
    ? subject
    : `${SUBJECT_PREFIX}${subject}`;
  const entry = { recipients: toAddresses.join(', '), subject: taggedSubject };

  let messageId: string | undefined;
  try {
    ({ MessageId: messageId } = await deliver(toAddresses, taggedSubject, html, attachments, opts));
  } catch (err) {
    const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    await logEmail({ ...entry, error: error.slice(0, 1000) });
    throw err;
  }
  await logEmail({ ...entry, messageId });
}

async function deliver(
  toAddresses: string[],
  taggedSubject: string,
  html: string,
  attachments: EmailAttachment[] | undefined,
  opts: { replyTo?: string | null },
) {
  const from = process.env.KAUPPA_SES_FROM_EMAIL || process.env.AWS_SES_FROM_EMAIL;
  if (!from) throw new Error('KAUPPA_SES_FROM_EMAIL is not set');

  const replyTo = opts.replyTo === undefined ? defaultReplyTo() : opts.replyTo;

  if (attachments && attachments.length > 0) {
    const raw = Buffer.from(
      buildRawEmail({ from, to: toAddresses, subject: taggedSubject, html, attachments, replyTo }),
    );
    if (raw.byteLength > SES_MAX_RAW_BYTES) {
      throw new Error('Email attachments exceed the SES 10 MB raw-message limit');
    }
    const rawCommand = new SendRawEmailCommand({
      RawMessage: { Data: raw },
      Source: from,
      Destinations: toAddresses,
    });
    return ses.send(rawCommand);
  }

  const command = new SendEmailCommand({
    Destination: { ToAddresses: toAddresses },
    Message: {
      Body: { Html: { Charset: 'UTF-8', Data: html } },
      Subject: { Charset: 'UTF-8', Data: taggedSubject },
    },
    Source: from,
    ...(replyTo ? { ReplyToAddresses: [replyTo] } : {}),
  });
  return ses.send(command);
}
