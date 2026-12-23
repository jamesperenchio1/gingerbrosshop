import { describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { listPromotionCodes } from '../../api/_lib/admin/coupons';
import { getInvoiceDetail } from '../../api/_lib/admin/invoices';
import { listPayouts } from '../../api/_lib/admin/ops';
import { getSubscriptionDetail } from '../../api/_lib/admin/subscriptions';

describe('Stripe reporting fields', () => {
  it('handles both expanded and unexpanded promotion coupons', async () => {
    const data = ['co_1', { id: 'co_2', name: 'Summer' }].map(coupon => ({
      created: 1, promotion: { type: 'coupon', coupon },
    }));
    const stripe = { promotionCodes: { list: async () => ({ data }) } } as unknown as Stripe;
    const result = await listPromotionCodes(stripe);
    expect(result.promotionCodes).toMatchObject([
      { couponId: 'co_1', couponName: null }, { couponId: 'co_2', couponName: 'Summer' },
    ]);
  });

  it('reads the settled payment, invoice parent, taxes and deleted customer', async () => {
    const invoice = {
      created: 1, status: 'paid', customer: { deleted: true, id: 'cus_test' },
      total_taxes: [{ amount: 700 }, { amount: 300 }],
      parent: { subscription_details: { subscription: 'sub_test' } },
      payments: { data: [
        { status: 'canceled', payment: { payment_intent: 'pi_old' } },
        { status: 'paid', payment: { payment_intent: 'pi_paid' } },
      ] },
    };
    const stripe = { invoices: { retrieve: async () => invoice } } as unknown as Stripe;
    expect(await getInvoiceDetail(stripe, 'in_test')).toMatchObject({
      paid: true, tax: 1000, customerEmail: null, subscriptionId: 'sub_test', paymentIntentId: 'pi_paid',
    });
  });

  it('uses the reversal reference on payouts', async () => {
    const data = [{ created: 1, reversed_by: 'po_reversal' }];
    const stripe = { payouts: { list: async () => ({ data }) } } as unknown as Stripe;
    expect((await listPayouts(stripe)).payouts[0].reversed).toBe(true);
  });

  it('reads expanded subscription discounts', async () => {
    const sub = { items: { data: [] }, discounts: [{ source: { coupon: { id: 'co', percent_off: 15 } } }] };
    const stripe = { subscriptions: { retrieve: async () => sub } } as unknown as Stripe;
    expect((await getSubscriptionDetail(stripe, 'sub_test')).discount).toMatchObject({ couponId: 'co', percentOff: 15 });
  });
});
