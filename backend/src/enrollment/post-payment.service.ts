import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { toDbDate } from '../common/pacific-date';
import { PostPaymentService } from '../payments/post-payment';
import { PrismaService } from '../prisma/prisma.service';
import { AssignmentService } from './assignment.service';

const RETRY_BATCH = 50;

/** What happens in the paying transaction: class assignment and the registered flag for each student of the payment. */
@Injectable()
export class EnrollmentPostPaymentService extends PostPaymentService {
  private readonly log = new Logger(EnrollmentPostPaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly assignment: AssignmentService,
  ) {
    super();
  }

  async run(tx: Prisma.TransactionClient, paymentId: number): Promise<void> {
    const payment = await tx.registrationPayment.findUniqueOrThrow({ where: { id: paymentId }, include: { studentFeePayments: { orderBy: { id: 'asc' } } } });
    const schoolYearId = payment.schoolYearId as number;
    const today = this.clock.today();
    const now = this.clock.now();
    for (const fee of payment.studentFeePayments) {
      const studentId = fee.studentId as number;
      const flag = await tx.studentStatusFlag.findFirst({ where: { studentId, schoolYearId }, orderBy: { id: 'asc' } });
      if (flag?.registered) continue;
      await this.assignment.assignFromPreference(tx, studentId, schoolYearId, today);
      const data = { registered: true, lastStatusChangeDate: toDbDate(today), updatedAt: now };
      if (flag) await tx.studentStatusFlag.update({ where: { id: flag.id }, data });
      else await tx.studentStatusFlag.create({ data: { ...data, studentId, schoolYearId, createdAt: now } });
    }
  }

  /** Mail for an elective payment is queued by Task 10. */
  async notifyElective(): Promise<void> {}

  /** Ops alert mail is queued by Task 10. */
  async alertOps(): Promise<void> {}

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
