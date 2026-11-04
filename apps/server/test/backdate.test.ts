import { afterAll, beforeAll, expect, it } from 'vitest';
import { istDate } from '@kph/core';
import { makeHarness } from './harness.js';

let h: Awaited<ReturnType<typeof makeHarness>>;
beforeAll(async () => (h = await makeHarness()));
afterAll(async () => h.close());

const daysAgo = (n: number) => istDate(new Date(Date.now() - n * 86_400_000));

it('admin can enter an old bill and an old payment with their real dates', async () => {
  const admin = await h.loginAs('admin');
  const p = await h.product();
  const [c] = await h.app<{ id: number }[]>`insert into customers (name) values (${'Old ' + h.tag}) returning id`;
  const { createPartyLedger } = await import('../src/services/ledger.js');
  const ledger = await createPartyLedger(h.app as never, 'customer', c!.id, 'Old ' + h.tag, 0);
  await h.app`update customers set ledger_id = ${ledger} where id = ${c!.id}`;

  const d = daysAgo(3);
  const bill = await admin.post('/api/invoices', { paymentMode: 'credit', customerId: c!.id, billDate: d, lines: [{ productId: p, qtyMilli: 1000, discountBp: 0 }] });
  expect(bill.status).toBe(200);
  const [inv] = await h.app<{ invoice_date: string; vdate: string }[]>`
    select si.invoice_date::text, v.vdate::text from sales_invoices si join vouchers v on v.id = si.voucher_id where si.id = ${bill.body.id}`;
  expect(inv).toEqual({ invoice_date: d, vdate: d });

  const pay = await admin.post('/api/receipts', { customerId: c!.id, mode: 'cash', amountPaise: 1000, date: daysAgo(1) });
  expect(pay.status).toBe(200);
  const [r] = await h.app<{ receipt_date: string }[]>`select receipt_date::text from receipts where number = ${pay.body.number}`;
  expect(r!.receipt_date).toBe(daysAgo(1));
});

it('counter staff cannot back-date, and nobody can date a bill in the future', async () => {
  const counter = await h.loginAs('counter');
  const admin = await h.loginAs('admin');
  const p = await h.product();
  const line = [{ productId: p, qtyMilli: 1000, discountBp: 0 }];
  expect((await counter.post('/api/invoices', { paymentMode: 'cash', billDate: daysAgo(2), lines: line })).status).toBe(403);
  expect((await counter.post('/api/invoices', { paymentMode: 'cash', billDate: istDate(), lines: line })).status).toBe(200);
  expect((await admin.post('/api/invoices', { paymentMode: 'cash', billDate: daysAgo(-2), lines: line })).body.code).toBe('FUTURE_DATE');
});
