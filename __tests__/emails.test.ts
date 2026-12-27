import { describe, expect, it } from 'vitest';
import {
  renderEventCancellationLinkEmail,
  renderOrderReceiptEmail,
  type OrderEmailData,
} from '@/lib/emails';

const base: OrderEmailData = {
  id: 'clabc12345678',
  name: 'Maija Meikäläinen',
  email: 'maija@example.com',
  totalCents: 3200,
  lines: [
    {
      name: 'PitVa-huivi',
      quantity: 2,
      priceCents: 1600,
      answers: [{ prompt: 'Koko', answer: 'M' }],
    },
  ],
};

describe('renderOrderReceiptEmail', () => {
  it('shows the line, the answer and the total, and the short order number', () => {
    const { subject, html } = renderOrderReceiptEmail(base);
    expect(subject).toContain('#12345678'); // last 8 of the id, upper-cased
    expect(html).toContain('PitVa-huivi × 2');
    expect(html).toContain('Koko: M');
    expect(html).toContain('32,00'); // 2 × 16,00 total
  });

  it('shows event participants, their answers and their prices', () => {
    const { html } = renderOrderReceiptEmail({
      ...base,
      lines: [
        {
          name: 'Johtajistoretki',
          quantity: 2,
          priceCents: 1600,
          answers: [],
          participants: [
            { name: 'Aatu', answers: [{ prompt: 'Ikä', answer: '12' }], priceCents: 1500 },
          ],
        },
      ],
    });
    expect(html).toContain('Osallistuja: Aatu');
    expect(html).toContain('Ikä: 12');
    expect(html).toContain('Osallistuja: Aatu — 15,00');
  });

  it('totals an event line from participant prices, not unit × quantity', () => {
    const { html } = renderOrderReceiptEmail({
      ...base,
      totalCents: 2500,
      lines: [
        {
          name: 'Johtajistoretki',
          quantity: 2,
          priceCents: 1600,
          answers: [],
          participants: [
            { name: 'Aatu', answers: [], priceCents: 1000 },
            { name: 'Bertta', answers: [], priceCents: 1500 },
          ],
        },
      ],
    });
    expect(html).toContain('25,00');
    expect(html).not.toContain('32,00');
  });

  it('formats array and dietary answers through formatAnswer', () => {
    const { html } = renderOrderReceiptEmail({
      ...base,
      lines: [
        {
          name: 'Leiri',
          quantity: 1,
          priceCents: 100,
          answers: [
            { prompt: 'Lisävarusteet', answer: ['Pipo', 'Kassi'] },
            { prompt: 'Ruokavalio', answer: { chips: ['Kasvis'], text: 'Ei pähkinöitä' } },
          ],
        },
      ],
    });
    expect(html).toContain('Lisävarusteet: Pipo, Kassi');
    expect(html).toContain('Ruokavalio: Kasvis — Ei pähkinöitä');
  });

  it('escapes HTML in buyer-supplied text so it cannot inject markup', () => {
    const { html } = renderOrderReceiptEmail({
      ...base,
      name: '<script>x</script>',
      lines: [{ name: '<b>bad</b>', quantity: 1, priceCents: 100, answers: [] }],
    });
    expect(html).not.toContain('<script>x</script>');
    expect(html).not.toContain('<b>bad</b>');
    expect(html).toContain('&lt;b&gt;bad&lt;/b&gt;');
  });

  it('links to the order page for an event order and never leaks the payment token', () => {
    const { html } = renderOrderReceiptEmail({
      ...base,
      orderAccessToken: 'access-token-1',
      lines: [
        {
          name: 'Johtajistoretki',
          quantity: 1,
          priceCents: 1000,
          isEvent: true,
          answers: [],
          participants: [{ name: 'Aatu', answers: [], priceCents: 1000 }],
        },
      ],
    });
    expect(html).toContain('/event-payment/access-token-1');
    expect(html.match(/\/event-payment\//g)).toHaveLength(1);
    expect(html).not.toContain('paymentToken');
  });

  it('does not link to the order page for a shop-only order', () => {
    const { html } = renderOrderReceiptEmail({ ...base, orderAccessToken: 'access-token-1' });
    expect(html).not.toContain('/event-payment/');
  });
});

describe('renderEventCancellationLinkEmail', () => {
  const data = {
    orderId: 'clabc12345678',
    eventName: 'Johtajistoretki',
    dates: '1.–3.1.2027',
    participants: ['Aatu'],
    cancellationUrl: 'https://kontti.example/event-payment/cancel-token',
  };

  it('renders the reusable cancellation link with Stripe refund wording', () => {
    const { subject, html } = renderEventCancellationLinkEmail({ ...data, mode: 'stripe' });
    expect(subject).toContain('#12345678');
    expect(html).toContain('https://kontti.example/event-payment/cancel-token');
    expect(html).toContain('alkuperäiselle maksutavalle');
    expect(html).toContain('Johtajistoretki');
  });

  it('uses invoice-credit wording for an invoice-paid registration', () => {
    const { html } = renderEventCancellationLinkEmail({ ...data, mode: 'invoice' });
    expect(html).toContain('hyvittää laskun');
    expect(html).not.toContain('alkuperäiselle maksutavalle');
  });
});
