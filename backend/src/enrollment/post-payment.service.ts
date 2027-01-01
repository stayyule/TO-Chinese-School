import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { addDays, comparePacific, fromDbDate, toDbDate } from '../common/pacific-date';
import { OutboxService } from '../mail/outbox.service';
import { PostPaymentService } from '../payments/post-payment';
import { REGISTRATION_CONTACT, TEXT_BOOK_MANAGER, WEB_SITE_SUPPORT, classNoticeVars, displayName, opsAlert, receiptVars, type PaymentMethodText } from '../payments/payment-mail';
import { personalEmailAddress } from '../people/personal-email';
import { PrismaService } from '../prisma/prisma.service';
import { AssignmentService } from './assignment.service';

const RETRY_BATCH = 50;

const className = (c: { chineseName: string | null; englishName: string | null } | null | undefined): string | null => (c ? `${c.chineseName ?? ''}(${c.englishName ?? ''})` : null);

/** What happens in the paying transaction: class assignment, the registered flag, and the notices queued for sending. */
@Injectable()
export class EnrollmentPostPaymentService extends PostPaymentService {
  private readonly log = new Logger(EnrollmentPostPaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly assignment: AssignmentService,
    private readonly outbox: OutboxService,
  ) {
    super();
  }

  async run(tx: Prisma.TransactionClient, paymentId: number, gatewayTransactionId: number | null = null): Promise<void> {
    const payment = await tx.registrationPayment.findUniqueOrThrow({ where: { id: paymentId }, include: { studentFeePayments: { orderBy: { id: 'asc' }, include: { student: true } } } });
    const schoolYearId = payment.schoolYearId as number;
    const today = this.clock.today();
    const now = this.clock.now();
    for (const fee of payment.studentFeePayments) {
      const studentId = fee.studentId as number;
      const flag = await tx.studentStatusFlag.findFirst({ where: { studentId, schoolYearId }, orderBy: { id: 'asc' } });
      // Already registered: leave them be. Except when this payment is assignment_pending: settlement marked its students
      // registered (so they cannot be registered or charged twice) before placing them, and the retry places them now.
      if (flag?.registered && !payment.assignmentPending) continue;
      // A retry must not bring back a student who has withdrawn since the payment.
      if (payment.assignmentPending && (await tx.withdrawalRecord.findFirst({ where: { studentId, schoolYearId, createdAt: { gte: payment.paidAt ?? payment.updatedAt ?? now } }, select: { id: true } })) && !flag?.registered) continue;
      await this.assignment.assignFromPreference(tx, studentId, schoolYearId, today);
      const data = { registered: true, lastStatusChangeDate: toDbDate(today), updatedAt: now };
      if (flag) await tx.studentStatusFlag.update({ where: { id: flag.id }, data });
      else await tx.studentStatusFlag.create({ data: { ...data, studentId, schoolYearId, createdAt: now } });
    }

    const students = [];
    for (const fee of payment.studentFeePayments) {
      const assignment = await tx.studentClassAssignment.findFirst({ where: { studentId: fee.studentId as number, schoolYearId }, include: { schoolClass: true } });
      students.push({
        name: fee.student ? displayName(fee.student) : 'Student',
        totalInCents: (fee.registrationFeeInCents ?? 0) + (fee.tuitionInCents ?? 0) + (fee.bookChargeInCents ?? 0) + fee.electiveClassFeeInCents,
        className: className(assignment?.schoolClass),
      });
    }
    const date = today as string;
    await this.queueReceipt(tx, payment.paidById, paymentId, gatewayTransactionId, {
      date,
      students,
      pvaInCents: payment.pvaDueInCents ?? 0,
      cccaInCents: payment.cccaDueInCents ?? 0,
      totalInCents: payment.grandTotalInCents ?? 0,
    });

    const year = await tx.schoolYear.findUniqueOrThrow({ where: { id: schoolYearId }, select: { startDate: true } });
    if (year.startDate && comparePacific(addDays(today, 1), fromDbDate(year.startDate)) >= 0) {
      await this.outbox.enqueue(tx, 'text_book_notification', TEXT_BOOK_MANAGER, classNoticeVars(date, students));
      if (comparePacific(today, fromDbDate(year.startDate)) > 0) await this.outbox.enqueue(tx, 'registration_staff_notification', REGISTRATION_CONTACT, classNoticeVars(date, students));
    }
  }

  async notifyElective(tx: Prisma.TransactionClient, paymentId: number, studentId: number, gatewayTransactionId: number): Promise<void> {
    const [payment, student, gateway] = await Promise.all([
      tx.registrationPayment.findUniqueOrThrow({ where: { id: paymentId }, select: { paidById: true } }),
      tx.person.findUniqueOrThrow({ where: { id: studentId } }),
      tx.gatewayTransaction.findUniqueOrThrow({ where: { id: gatewayTransactionId }, select: { amountInCents: true } }),
    ]);
    const amount = gateway.amountInCents ?? 0;
    await this.queueReceipt(tx, payment.paidById, paymentId, gatewayTransactionId, {
      date: this.clock.today() as string,
      students: [{ name: displayName(student), totalInCents: amount }],
      pvaInCents: 0,
      cccaInCents: 0,
      totalInCents: amount,
    });
  }

  /** Best effort: an alert that cannot be queued is logged, never thrown into the payment flow. */
  async alertOps(tx: Prisma.TransactionClient | null, reason: string, context: Record<string, string | number>): Promise<void> {
    try {
      const { template, vars } = opsAlert(reason, context);
      await this.outbox.enqueue(tx ?? this.prisma, template, WEB_SITE_SUPPORT, vars);
    } catch (e) {
      this.log.error(`Could not queue ops alert ${reason}: ${(e as Error).message}`);
    }
  }

  private async queueReceipt(
    tx: Prisma.TransactionClient,
    payerId: number | null,
    paymentId: number,
    gatewayTransactionId: number | null,
    body: { date: string; students: Array<{ name: string; totalInCents: number }>; pvaInCents: number; cccaInCents: number; totalInCents: number },
  ): Promise<void> {
    const payer = payerId === null ? null : await tx.person.findUnique({ where: { id: payerId }, include: { address: true } });
    const to = payer ? await personalEmailAddress(tx, payer.id, payer.address) : null;
    if (!payer || !to) {
      await this.audit.record({ action: 'mail.receipt_skipped_no_address', targetType: 'registration_payment', targetId: paymentId }, tx);
      return;
    }
    await this.outbox.enqueue(tx, 'payment_confirmation', to, receiptVars({ ...body, payerName: displayName(payer), payment: await this.paymentMethod(tx, paymentId, gatewayTransactionId) }));
  }

  private async paymentMethod(tx: Prisma.TransactionClient, paymentId: number, gatewayTransactionId: number | null): Promise<PaymentMethodText> {
    const gateway = gatewayTransactionId
      ? await tx.gatewayTransaction.findUnique({ where: { id: gatewayTransactionId } })
      : await tx.gatewayTransaction.findFirst({ where: { registrationPaymentId: paymentId, approvalStatus: 'APPROVED' }, orderBy: { id: 'desc' } });
    if (gateway) return { kind: 'gateway', cardType: gateway.creditCardType, lastDigits: gateway.creditCardLastDigits, referenceNumber: gateway.referenceNumber };
    const inPerson = await tx.inPersonRegistrationTransaction.findFirst({ where: { registrationPaymentId: paymentId }, orderBy: { id: 'desc' }, include: { recordedBy: true } });
    if (inPerson) return { kind: 'in_person', method: inPerson.paymentMethod, checkNumber: inPerson.checkNumber, recordedBy: inPerson.recordedBy ? displayName(inPerson.recordedBy) : null };
    return { kind: 'none' };
  }

  /** Completes payments that were paid but could not be assigned (`assignment_pending`); a failing payment is retried next run. */
  async retryPending(): Promise<{ fixed: number }> {
    const pending = await this.prisma.registrationPayment.findMany({ where: { paid: true, assignmentPending: true }, select: { id: true }, orderBy: { id: 'asc' }, take: RETRY_BATCH });
    let fixed = 0;
    for (const { id } of pending) {
      try {
        await this.prisma.$transaction(async (tx) => {
          await this.run(tx, id);
          await tx.registrationPayment.update({ where: { id }, data: { assignmentPending: false, updatedAt: this.clock.now() } });
          await this.audit.record({ action: 'enrollment.retry_completed', targetType: 'registration_payment', targetId: id }, tx);
        });
        fixed++;
      } catch (e) {
        this.log.error(`Assignment retry failed for payment ${id}: ${(e as Error).message}`);
      }
    }
    return { fixed };
  }
}
