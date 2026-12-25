import type { Prisma } from '@prisma/client';
import { AppError } from '../common/errors';

/** Serialises everything that charges or settles one registration payment (same lock markPaid takes). */
export async function lockPayment(tx: Prisma.TransactionClient, paymentId: number): Promise<void> {
  await tx.$queryRaw`SELECT id FROM registration_payments WHERE id = ${paymentId} FOR UPDATE`;
}

/**
 * Refuses (409 PAYMENT_IN_PROGRESS) while a gateway attempt on the payment has no outcome yet (in flight, or its outcome
 * is unknown until reconcile resolves it) and, with `blockApproved`, while an approved charge is not yet settled. Call it
 * under `lockPayment` so two requests with different Idempotency-Keys can never both charge.
 */
export async function assertNoLiveCharge(tx: Prisma.TransactionClient, paymentId: number, blockApproved: boolean): Promise<void> {
  const live = await tx.gatewayTransaction.findFirst({
    where: { registrationPaymentId: paymentId, OR: [{ approvalStatus: null }, ...(blockApproved ? [{ approvalStatus: 'APPROVED' }] : [])] },
    select: { id: true },
  });
  if (live) throw new AppError(409, 'PAYMENT_IN_PROGRESS', 'A payment for this registration is still being processed. Please wait a few minutes and check your payment history before trying again.');
}
