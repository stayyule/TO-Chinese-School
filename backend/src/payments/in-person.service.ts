import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/session.guard';
import { AuditService } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolYearLookup } from '../school-year/school-year.lookup';
import { PAYMENT_INCLUDE, toPaymentView } from './checkout.service';
import { withPayer, type InPersonPaymentView } from './payer-view';
import type { RecordInPersonDto } from './dto/record-in-person.dto';
import type { PaymentView } from './dto/views';
import { assertNoLiveCharge, lockPayment } from './live-charge';
import { PaymentSettlementService } from './payment-settlement.service';

export type { InPersonPaymentView } from './payer-view';

const notFound = (): AppError => new AppError(404, 'NOT_FOUND', 'Payment not found');

/** The accounting officer's side of "pay in person" (old Accounting::InPersonRegistrationPaymentsController). */
@Injectable()
export class InPersonService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly lookup: SchoolYearLookup,
    private readonly settlement: PaymentSettlementService,
  ) {}

  /** Unpaid requests of current and future school years, skipping payments with a student who already registered. */
  async list(): Promise<InPersonPaymentView[]> {
    const years = (await this.lookup.currentAndFuture()).map((y) => y.id);
    const rows = await this.prisma.registrationPayment.findMany({
      where: { paid: false, requestInPerson: true, schoolYearId: { in: years } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      include: { ...PAYMENT_INCLUDE, paidBy: true },
    });
    const registered = await this.prisma.studentStatusFlag.findMany({ where: { registered: true, schoolYearId: { in: years } }, select: { studentId: true, schoolYearId: true } });
    const key = (studentId: number | null, yearId: number | null): string => `${studentId}/${yearId}`;
    const done = new Set(registered.map((f) => key(f.studentId, f.schoolYearId)));
    return rows
      .filter((p) => !p.studentFeePayments.some((f) => done.has(key(f.studentId, p.schoolYearId))))
      .map(withPayer);
  }

  async record(user: AuthUser, id: number, dto: RecordInPersonDto): Promise<PaymentView> {
    const checkNumber = dto.checkNumber?.trim() || null;
    if (dto.paymentMethod === 'Check' && checkNumber === null) throw new AppError(422, 'VALIDATION_ERROR', 'Validation failed', { checkNumber: 'REQUIRED' });
    const p = await this.prisma.registrationPayment.findUnique({ where: { id }, include: PAYMENT_INCLUDE });
    if (!p) throw notFound();
    if (p.paid) throw new AppError(409, 'PAYMENT_ALREADY_PAID', 'This payment has already been paid');
    if (!p.requestInPerson) throw new AppError(409, 'PAYMENT_NOT_REQUESTED', 'The parent has not asked to pay this registration in person');
    const registered = await this.prisma.studentStatusFlag.count({ where: { schoolYearId: p.schoolYearId, registered: true, studentId: { in: p.studentFeePayments.map((f) => f.studentId as number) } } });
    if (registered > 0) throw new AppError(409, 'STUDENT_ALREADY_REGISTERED', 'At least one student of this payment has already registered');
    // An online charge in flight or approved-but-unsettled means the family is already paying: do not take cash as well.
    await this.prisma.$transaction(async (tx) => {
      await lockPayment(tx, id);
      await assertNoLiveCharge(tx, id, true);
    });

    const now = this.clock.now();
    const { alreadyPaid } = await this.settlement.markPaid(id, {
      actor: { id: user.id, username: user.username },
      auditAction: 'payments.in_person_recorded',
      inside: async (tx) => {
        await tx.inPersonRegistrationTransaction.create({
          data: { registrationPaymentId: id, recordedById: user.personId, paymentMethod: dto.paymentMethod, checkNumber: dto.paymentMethod === 'Check' ? checkNumber : null, note: dto.note?.trim() || null, createdAt: now, updatedAt: now },
        });
      },
    });
    if (alreadyPaid) throw new AppError(409, 'PAYMENT_ALREADY_PAID', 'This payment has already been paid');
    return toPaymentView(await this.prisma.registrationPayment.findUniqueOrThrow({ where: { id }, include: PAYMENT_INCLUDE }));
  }

  async remove(user: AuthUser, id: number): Promise<void> {
    const p = await this.prisma.registrationPayment.findUnique({ where: { id }, include: PAYMENT_INCLUDE });
    if (!p) throw notFound();
    if (p.paid || p.gatewayTransactions.length > 0) throw new AppError(409, 'PAYMENT_PROCESSED', 'This payment has already been processed and cannot be removed');
    await this.prisma.$transaction(async (tx) => {
      await tx.studentFeePayment.deleteMany({ where: { registrationPaymentId: id } });
      await tx.registrationPayment.delete({ where: { id } });
      await this.audit.record({ action: 'payments.in_person_removed', actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'registration_payment', targetId: id }, tx);
    });
  }
}
