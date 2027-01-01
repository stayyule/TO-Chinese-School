import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { PrismaService } from '../prisma/prisma.service';
import type { ChargeResult } from './gateway/payment-gateway';
import { PostPaymentService } from './post-payment';

export interface Actor {
  id: number;
  username: string | null;
}

const clip = (s: string | null): string | null => (s === null ? null : s.slice(0, 255));

/** Writes gateway outcomes and turns an approved charge into a paid payment (shared by pay and reconcile). */
@Injectable()
export class PaymentSettlementService {
  private readonly log = new Logger(PaymentSettlementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly post: PostPaymentService,
  ) {}

  private gatewayData(r: ChargeResult): Prisma.GatewayTransactionUpdateInput {
    return {
      approvalStatus: r.outcome === 'HELD' ? 'ERROR' : r.outcome,
      approvalCode: r.approvalCode,
      referenceNumber: r.referenceNumber,
      errorMessage: r.outcome === 'APPROVED' ? null : r.outcome === 'HELD' ? 'HELD_FOR_REVIEW' : clip(r.message ?? r.outcome),
      creditCardType: r.cardType,
      creditCardLastDigits: r.lastDigits,
      responseDump: r.raw,
      updatedAt: this.clock.now(),
    };
  }

  /** Records a non-approved outcome (declined, error, held). */
  async recordOutcome(gatewayId: number, r: ChargeResult, db: Prisma.TransactionClient = this.prisma): Promise<void> {
    await db.gatewayTransaction.update({ where: { id: gatewayId }, data: this.gatewayData(r) });
  }

  /** An approved charge (none when the total is zero: `gatewayId` and `r` are null) marks its payment paid. */
  async settleApproved(paymentId: number, gatewayId: number | null, r: ChargeResult | null, actor?: Actor): Promise<void> {
    await this.markPaid(paymentId, { gatewayId, r, actor, auditAction: 'payments.paid' });
    // markPaid already alerted when a charge landed on a payment that was paid before.
  }

  /**
   * Marks the payment paid, assigns classes and queues notices in one transaction (after recording the gateway outcome,
   * or running `inside`, e.g. the in-person transaction row). If that transaction fails, the money is still recorded and
   * the payment marked paid with `assignment_pending`, so a payment received is never lost; the assignment job retries.
   * Returns alreadyPaid = true (and records only the gateway outcome) when the payment was paid before.
   */
  async markPaid(
    paymentId: number,
    opts: { gatewayId?: number | null; r?: ChargeResult | null; actor?: Actor; auditAction: string; inside?: (tx: Prisma.TransactionClient) => Promise<void> },
  ): Promise<{ alreadyPaid: boolean }> {
    const { gatewayId = null, r = null, actor } = opts;
    let alreadyPaid = false;
    const attempt = (assignmentFailed: boolean): Promise<void> =>
      this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM registration_payments WHERE id = ${paymentId} FOR UPDATE`;
        const payment = await tx.registrationPayment.findUniqueOrThrow({ where: { id: paymentId }, select: { paid: true, grandTotalInCents: true } });
        if (gatewayId !== null && r !== null) await tx.gatewayTransaction.update({ where: { id: gatewayId }, data: this.gatewayData(r) });
        alreadyPaid = payment.paid;
        if (payment.paid) return;
        if (opts.inside) await opts.inside(tx);
        await tx.registrationPayment.update({ where: { id: paymentId }, data: { paid: true, paidAt: this.clock.now(), updatedAt: this.clock.now(), assignmentPending: assignmentFailed } });
        if (!assignmentFailed) await this.post.run(tx, paymentId, gatewayId);
        else await this.markRegistered(tx, paymentId); // paid students count as registered even while their class is pending
        await this.audit.record(
          {
            action: opts.auditAction,
            actorUserId: actor?.id,
            actorUsername: actor?.username ?? undefined,
            targetType: 'registration_payment',
            targetId: paymentId,
            meta: { gatewayTransactionId: gatewayId, amountInCents: payment.grandTotalInCents, assignmentPending: assignmentFailed },
          },
          tx,
        );
      });
    try {
      await attempt(false);
    } catch (e) {
      this.log.error(`Post-payment step failed for payment ${paymentId}: ${(e as Error).message}`);
      await attempt(true);
      await this.post.alertOps(null, 'assignment_failed', { paymentId });
    }
    if (alreadyPaid && gatewayId !== null) await this.post.alertOps(null, 'possible_duplicate_charge', { paymentId, gatewayTransactionId: gatewayId });
    return { alreadyPaid };
  }

  private async markRegistered(tx: Prisma.TransactionClient, paymentId: number): Promise<void> {
    const payment = await tx.registrationPayment.findUniqueOrThrow({ where: { id: paymentId }, select: { schoolYearId: true, studentFeePayments: { select: { studentId: true } } } });
    const now = this.clock.now();
    for (const { studentId } of payment.studentFeePayments) {
      if (studentId === null || payment.schoolYearId === null) continue;
      const flag = await tx.studentStatusFlag.findFirst({ where: { studentId, schoolYearId: payment.schoolYearId }, orderBy: { id: 'asc' } });
      if (flag) await tx.studentStatusFlag.update({ where: { id: flag.id }, data: { registered: true, updatedAt: now } });
      else await tx.studentStatusFlag.create({ data: { studentId, schoolYearId: payment.schoolYearId, registered: true, createdAt: now, updatedAt: now } });
    }
  }
}
