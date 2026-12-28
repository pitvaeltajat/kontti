import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ send: vi.fn(), create: vi.fn(), deleteMany: vi.fn() }));

vi.mock('@/lib/prisma', () => ({
  prisma: { emailLog: { create: m.create, deleteMany: m.deleteMany } },
}));
vi.mock('@aws-sdk/client-ses', () => ({
  SESClient: class {
    send = m.send;
  },
  SendEmailCommand: class {},
  SendRawEmailCommand: class {},
}));

import { sendEmail } from '@/lib/emails/ses-client';
import { GET } from '@/app/api/cron/pruneEmailLog/route';

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv('KAUPPA_SES_FROM_EMAIL', 'from@example.com');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('sendEmail logging', () => {
  it.each([
    ['plain', undefined],
    ['raw', [{ filename: 'a.pdf', content: Buffer.from('x'), contentType: 'application/pdf' }]],
  ])('records the SES message id (%s)', async (_kind, attachments) => {
    m.send.mockResolvedValue({ MessageId: 'ses-1' });
    await sendEmail(['a@example.com', 'b@example.com'], 'Hei', '<p>salaisuus</p>', attachments);
    expect(m.create).toHaveBeenCalledExactlyOnceWith({
      data: {
        recipients: 'a@example.com, b@example.com',
        subject: '[PitVa] Hei',
        messageId: 'ses-1',
      },
    });
  });

  it('records a failure and still throws it to the caller', async () => {
    m.send.mockRejectedValue(new Error('SES down'));
    await expect(sendEmail('a@example.com', 'Hei', '')).rejects.toThrow('SES down');
    expect(m.create).toHaveBeenCalledExactlyOnceWith({
      data: { recipients: 'a@example.com', subject: '[PitVa] Hei', error: 'Error: SES down' },
    });
  });

  it('does not fail a sent mail when the log write fails', async () => {
    m.send.mockResolvedValue({ MessageId: 'ses-1' });
    m.create.mockRejectedValue(new Error('db down'));
    await expect(sendEmail('a@example.com', 'Hei', '')).resolves.toBeUndefined();
    expect(m.send).toHaveBeenCalledTimes(1);
  });
});

describe('pruneEmailLog', () => {
  const call = (auth?: string) =>
    GET(new Request('http://x', { headers: auth ? { authorization: auth } : {} }));

  it('rejects a wrong or unconfigured secret', async () => {
    vi.stubEnv('CRON_SECRET', 's');
    expect((await call('Bearer nope')).status).toBe(401);
    vi.stubEnv('CRON_SECRET', '');
    expect((await call('Bearer ')).status).toBe(401);
    expect(m.deleteMany).not.toHaveBeenCalled();
  });

  it('deletes only rows older than 90 days', async () => {
    vi.stubEnv('CRON_SECRET', 's');
    m.deleteMany.mockResolvedValue({ count: 2 });
    const res = await call('Bearer s');
    expect(await res.json()).toEqual({ deleted: 2 });
    const cutoff: Date = m.deleteMany.mock.calls[0][0].where.createdAt.lt;
    expect(Math.round((Date.now() - cutoff.getTime()) / 86_400_000)).toBe(90);
  });
});
