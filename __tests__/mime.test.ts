import { describe, expect, it } from 'vitest';
import { buildRawEmail, type EmailAttachment } from '@/lib/emails/ses-client';

const attachment: EmailAttachment = {
  filename: 'lasku-PITVA-2026-0001.pdf',
  content: Buffer.from('%PDF-1.7 fake invoice'),
  contentType: 'application/pdf',
};

describe('buildRawEmail', () => {
  it('builds a multipart/mixed body with an HTML part and an attachment part', () => {
    const html = '<p>Hei äö</p>';
    const mime = buildRawEmail({
      from: 'kontti@example.fi',
      to: ['maija@example.fi'],
      subject: 'Lasku PITVA-2026-0001',
      html,
      attachments: [attachment],
    });

    expect(mime).toContain('multipart/mixed');
    expect(mime).toContain('text/html; charset="UTF-8"');
    expect(mime).toContain(`filename="${attachment.filename}"`);
    // Base64 parts are wrapped every 76 characters, so compare against the
    // message with all whitespace removed.
    const unwrapped = mime.replace(/\s+/g, '');
    expect(unwrapped).toContain(Buffer.from(html, 'utf8').toString('base64'));
    expect(unwrapped).toContain(attachment.content.toString('base64'));
  });

  it('RFC 2047-encodes a Finnish subject so it survives', () => {
    const mime = buildRawEmail({
      from: 'kontti@example.fi',
      to: ['maija@example.fi'],
      subject: 'Lasku ää',
      html: '<p>x</p>',
    });

    expect(mime).toContain('Subject: =?UTF-8?B?');
    expect(mime).not.toContain('Subject: Lasku ää');
  });

  it('works without attachments', () => {
    const mime = buildRawEmail({
      from: 'kontti@example.fi',
      to: ['maija@example.fi'],
      subject: 'Hei',
      html: '<p>x</p>',
    });
    expect(mime).toContain('multipart/mixed');
    expect(mime).not.toContain('Content-Disposition: attachment');
  });
});
