import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/session.guard';
import { AuditService } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { cents } from '../common/cents';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { CheckoutService, type PaymentRow, type QuoteItem } from './checkout.service';
import type { PayDto } from './dto/pay.dto';
import type { PaymentView } from './dto/views';
import type { ChargeResult } from './gateway/payment-gateway';
import { PaymentGateway } from './gateway/payment-gateway';
import { IdempotencyService } from './idempotency.service';
import { assertNoLiveCharge, lockPayment } from './live-charge';
import { PaymentSettlementService } from './payment-settlement.service';
import { PostPaymentService } from './post-payment';

export interface PayResultView {
  result: 'PAID' | 'DECLINED' | 'ERROR' | 'PENDING' | 'AMOUNT_CHANGED' | 'NO_CHARGE';
  payment: PaymentView;
  message: string | null;
}

const DECLINED_MESSAGE = 'The payment was declined by the bank. Please use a different card or contact the registration office.';
const ERROR_MESSAGE = 'An error occurred while processing the payment. Please try again later or contact support.';
const PENDING_MESSAGE = 'We could not confirm the result of the payment. Please do not pay again; check your payment history in a few minutes or contact support.';
const CHANGED_MESSAGE = 'The amount due has changed since you last viewed it. Please review the new amount and confirm again.';

/** Online payment of one registration payment (old Student::RegistrationController#submit_payment, non-elective path). */
@Injectable()
export class PayService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly checkout: CheckoutService,
    private readonly gateway: PaymentGateway,
    private readonly idempotency: IdempotencyService,
    private readonly settlement: PaymentSettlementService,
    private readonly post: PostPaymentService,
  ) {}

  pay(user: AuthUser, paymentId: number, dto: PayDto, key: string): Promise<{ status: number; body: PayResultView }> {
    return this.idempotency
      .run(user.id, key, IdempotencyService.hash({ paymentId, token: dto.token, expected: dto.expectedTotalInCents }), () => this.doPay(user, paymentId, dto))
      .then((r) => ({ status: r.status, body: r.body }));
  }

  private async doPay(user: AuthUser, paymentId: number, { token, expectedTotalInCents }: PayDto): Promise<{ status: number; body: PayResultView }> {
    const p = await this.checkout.ownPayment(user, paymentId); // 404 for "not yours"
    const view = async (result: PayResultView['result'], message: string | null = null): Promise<PayResultView> => ({ result, message, payment: await this.checkout.get(user, paymentId) });
    if (p.paid) return { status: 200, body: await view('PAID') };

    const studentIds = p.studentFeePayments.map((f) => f.studentId as number);
    const registered = await this.prisma.studentStatusFlag.count({ where: { schoolYearId: p.schoolYearId, studentId: { in: studentIds }, registered: true } });
    if (registered > 0) throw new AppError(422, 'STUDENT_ALREADY_REGISTERED', 'At least one student of this payment has already registered');

    if (await this.refreshAmounts(user, p)) return { status: 409, body: await view('AMOUNT_CHANGED', CHANGED_MESSAGE) };

    const fresh = await this.prisma.registrationPayment.findUniqueOrThrow({ where: { id: paymentId }, select: { grandTotalInCents: true } });
    const total = fresh.grandTotalInCents ?? 0;
    if (total < 0) {
      await this.post.alertOps(null, 'negative_total', { paymentId, totalInCents: total });
      throw new AppError(422, 'NEGATIVE_TOTAL', 'The amount due is negative; please contact the registration office');
    }
    if (total !== expectedTotalInCents) return { status: 409, body: await view('AMOUNT_CHANGED', CHANGED_MESSAGE) };
    if (total === 0) {
      await this.settlement.settleApproved(paymentId, null, null, { id: user.id, username: user.username });
      return { status: 200, body: await view('NO_CHARGE') };
    }

    // Under the payment lock: no second charge while another attempt is open or approved but unsettled (any key, any tab).
    const now = this.clock.now();
    const row = await this.prisma.$transaction(async (tx) => {
      await lockPayment(tx, paymentId);
      if ((await tx.registrationPayment.findUniqueOrThrow({ where: { id: paymentId }, select: { paid: true } })).paid) return null;
      await assertNoLiveCharge(tx, paymentId, true);
      return tx.gatewayTransaction.create({ data: { registrationPaymentId: paymentId, amountInCents: total, createdAt: now, updatedAt: now } });
    });
    if (row === null) return { status: 200, body: await view('PAID') };
    let result: ChargeResult;
    try {
      result = await this.gateway.charge({ token, amountInCents: cents(total), orderId: row.id });
    } catch (e) {
      await this.prisma.gatewayTransaction.update({ where: { id: row.id }, data: { errorMessage: `GATEWAY_EXCEPTION: ${(e as Error).message}`.slice(0, 255), updatedAt: this.clock.now() } });
      await this.post.alertOps(null, 'gateway_exception', { paymentId, gatewayTransactionId: row.id });
      return { status: 200, body: await view('PENDING', PENDING_MESSAGE) }; // the gateway may have charged: unknown until reconcile
    }
    if (result.outcome === 'APPROVED') {
      await this.settlement.settleApproved(paymentId, row.id, result, { id: user.id, username: user.username });
      return { status: 200, body: await view('PAID') };
    }
    await this.settlement.recordOutcome(row.id, result);
    await this.audit.record({ action: `payments.${result.outcome === 'DECLINED' ? 'declined' : 'error'}`, actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'registration_payment', targetId: paymentId, meta: { gatewayTransactionId: row.id, amountInCents: total } });
    if (result.outcome === 'DECLINED') return { status: 200, body: await view('DECLINED', DECLINED_MESSAGE) };
    await this.post.alertOps(null, 'gateway_error', { paymentId, gatewayTransactionId: row.id, outcome: result.outcome });
    return { status: 200, body: await view('ERROR', ERROR_MESSAGE) };
  }

  /** Recomputes the amounts from the stored choices; rewrites the rows and returns true when anything changed. */
  private async refreshAmounts(user: AuthUser, p: PaymentRow): Promise<boolean> {
    const prefs = await this.prisma.registrationPreference.findMany({
      where: { schoolYearId: p.schoolYearId, studentId: { in: p.studentFeePayments.map((f) => f.studentId as number) } },
      orderBy: { id: 'asc' },
    });
    const items: QuoteItem[] = p.studentFeePayments.map((f) => {
      const pref = prefs.find((x) => x.studentId === f.studentId);
      if (!pref || pref.gradeId === null || pref.schoolClassType === null) throw new AppError(422, 'PREFERENCE_MISSING', 'The registration choices for this payment are missing; please start the registration again');
      return { studentId: f.studentId as number, gradeId: pref.gradeId, schoolClassType: pref.schoolClassType, electiveClassId: pref.electiveClassId ?? null };
    });
    const { fees, dues, grandTotal } = await this.checkout.quote(p.paidById as number, p.schoolYearId as number, items, p.id);
    const unchanged =
      grandTotal === (p.grandTotalInCents ?? 0) &&
      dues.pva === (p.pvaDueInCents ?? 0) &&
      dues.ccca === (p.cccaDueInCents ?? 0) &&
      fees.every((f, i) => f.total === p.studentFeePayments[i].registrationFeeInCents! + p.studentFeePayments[i].tuitionInCents! + p.studentFeePayments[i].bookChargeInCents! + p.studentFeePayments[i].electiveClassFeeInCents);
    if (unchanged) return false;
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      for (const [i, f] of fees.entries()) {
        await tx.studentFeePayment.update({
          where: { id: p.studentFeePayments[i].id },
          data: {
            registrationFeeInCents: f.registrationFee, tuitionInCents: f.tuition, bookChargeInCents: f.bookCharge, electiveClassFeeInCents: f.electiveClassFee,
            earlyRegistration: f.flags.earlyRegistration, preKDiscount: f.flags.preKDiscount, multipleChildDiscount: f.flags.multipleChildDiscount,
            prorate75: f.flags.prorate75, staffDiscount: f.flags.staffDiscount, instructorDiscount: f.flags.instructorDiscount, updatedAt: now,
          },
        });
      }
      await tx.registrationPayment.update({ where: { id: p.id }, data: { pvaDueInCents: dues.pva, cccaDueInCents: dues.ccca, grandTotalInCents: grandTotal, updatedAt: now } });
      await this.audit.record({ action: 'payments.amount_changed', actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'registration_payment', targetId: p.id, meta: { fromInCents: p.grandTotalInCents, toInCents: grandTotal } }, tx);
    });
    return true;
  }
}
