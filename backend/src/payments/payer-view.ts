import type { Person } from '@prisma/client';
import { toPaymentView, type PaymentRow } from './checkout.service';
import type { PaymentView } from './dto/views';

export type InPersonPaymentView = PaymentView & { payer: { id: number; englishName: string | null; chineseName: string | null } | null };

/** A payment view plus who paid (for the accounting lists and reports). */
export function withPayer(p: PaymentRow & { paidBy: Person | null }): InPersonPaymentView {
  return {
    ...toPaymentView(p),
    payer: p.paidBy
      ? { id: p.paidBy.id, englishName: [p.paidBy.englishFirstName, p.paidBy.englishLastName].filter(Boolean).join(' ') || null, chineseName: p.paidBy.chineseName }
      : null,
  };
}
