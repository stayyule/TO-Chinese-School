import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/session.guard';
import { AuditService } from '../audit/audit.service';
import { cents } from '../common/cents';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { comparePacific, fromDbDate } from '../common/pacific-date';
import { FeeContextService } from '../fees/fee-context.service';
import { PrismaService } from '../prisma/prisma.service';
import type { ElectivePaymentDto } from './dto/elective-payment.dto';
import { PaymentGateway, type ChargeResult } from './gateway/payment-gateway';
import { IdempotencyService } from './idempotency.service';
import { assertNoLiveCharge, lockPayment } from './live-charge';
import { PaymentSettlementService } from './payment-settlement.service';
import { PostPaymentService } from './post-payment';

export interface ElectivePayResultView {
  result: 'PAID' | 'DECLINED' | 'ERROR' | 'PENDING';
  paid: Array<{ studentId: number; amount: number }>;
  message: string | null;
}

export interface ElectiveOptionsView {
  fee: number;
  students: Array<{ studentId: number; englishName: string | null; chineseName: string | null; electiveClasses: Array<{ id: number; name: string }> }>;
}

const AP_GRADES = ['9', '10', '11'];
const AP_ELECTIVE = 'Chinese AP';
const DEFAULT_MAX_SIZE = 25;
const invalidChoice = (m: string): AppError => new AppError(422, 'INVALID_CHOICE', m);

/** Elective-only registration for an already registered student (old submit_payment with register_elective_class_only = 'Y'). */
@Injectable()
export class ElectivePaymentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly feeContext: FeeContextService,
    private readonly gateway: PaymentGateway,
    private readonly idempotency: IdempotencyService,
    private readonly settlement: PaymentSettlementService,
    private readonly post: PostPaymentService,
  ) {}

  pay(user: AuthUser, dto: ElectivePaymentDto, key: string): Promise<{ status: number; body: ElectivePayResultView }> {
    const hash = IdempotencyService.hash({ schoolYearId: dto.schoolYearId, items: dto.items, token: dto.token, expected: dto.expectedTotalInCents });
    return this.idempotency.run(user.id, key, hash, () => this.doPay(user, dto)).then((r) => ({ status: r.status, body: r.body }));
  }

  private async doPay(user: AuthUser, dto: ElectivePaymentDto): Promise<{ status: number; body: ElectivePayResultView }> {
    const { studentId, electiveClassId } = dto.items[0];
    if (user.personId === null) throw new AppError(404, 'NOT_FOUND', 'Student not found');
    const family = await this.feeContext.loadFamily(user.personId, dto.schoolYearId);
    if (!family.studentIds.includes(studentId)) throw new AppError(404, 'NOT_FOUND', 'Student not found');
    const feeRow = await this.prisma.studentFeePayment.findFirst({
      where: { studentId, registrationPayment: { paid: true, schoolYearId: dto.schoolYearId } },
      orderBy: { id: 'desc' },
    });
    if (!feeRow || !family.registeredStudentIds.includes(studentId)) throw new AppError(422, 'STUDENT_NOT_REGISTERED', 'The student is not registered for this school year');
    const paymentId = feeRow.registrationPaymentId as number;

    const current = await this.prisma.studentClassAssignment.findFirst({ where: { studentId, schoolYearId: dto.schoolYearId }, select: { electiveClassId: true } });
    if (current?.electiveClassId != null || (feeRow.electiveClassFeeInCents ?? 0) > 0) throw new AppError(422, 'ELECTIVE_ALREADY_CHOSEN', 'The student already has an elective class this school year');
    const leaving = await this.prisma.withdrawRequestDetail.findFirst({ where: { studentId, electiveClassOnly: { not: 'Y' }, withdrawRequest: { schoolYearId: dto.schoolYearId, statusCode: 'P' } }, select: { id: true } });
    if (leaving) throw new AppError(422, 'WITHDRAWAL_PENDING', 'A withdrawal request for this student is waiting for approval');
    if (await this.yearIsOver(dto.schoolYearId)) throw invalidChoice('The school year is over');
    await this.checkElective(studentId, electiveClassId, dto.schoolYearId);
    const year = await this.feeContext.loadYear(dto.schoolYearId);
    const amount = year.electiveClassFee;
    if (amount !== dto.expectedTotalInCents) throw new AppError(409, 'AMOUNT_CHANGED', 'The elective class fee has changed. Please review it and confirm again.');

    const now = this.clock.now();
    const row = await this.prisma.$transaction(async (tx) => {
      await lockPayment(tx, paymentId);
      await assertNoLiveCharge(tx, paymentId, false); // the payment itself is paid; only an unfinished attempt blocks
      return tx.gatewayTransaction.create({ data: { registrationPaymentId: paymentId, amountInCents: amount, createdAt: now, updatedAt: now } });
    });
    let result: ChargeResult;
    try {
      result = await this.gateway.charge({ token: dto.token, amountInCents: cents(amount), orderId: row.id });
    } catch (e) {
      await this.prisma.gatewayTransaction.update({ where: { id: row.id }, data: { errorMessage: `GATEWAY_EXCEPTION: ${(e as Error).message}`.slice(0, 255), updatedAt: this.clock.now() } });
      await this.post.alertOps(null, 'gateway_exception', { paymentId, gatewayTransactionId: row.id });
      return { status: 200, body: { result: 'PENDING', paid: [], message: 'We could not confirm the result of the payment. Please do not pay again; contact support if it is not resolved shortly.' } };
    }
    if (result.outcome !== 'APPROVED') {
      await this.settlement.recordOutcome(row.id, result);
      if (result.outcome === 'DECLINED') return { status: 200, body: { result: 'DECLINED', paid: [], message: 'The payment was declined by the bank. Please use a different card or contact the registration office.' } };
      await this.post.alertOps(null, 'gateway_error', { paymentId, gatewayTransactionId: row.id, outcome: result.outcome });
      return { status: 200, body: { result: 'ERROR', paid: [], message: 'An error occurred while processing the payment. Please try again later or contact support.' } };
    }

    // The approval is committed on its own first: if applying the elective fails, the money stays on record and ops is told.
    await this.settlement.recordOutcome(row.id, result);
    try {
      await this.applyElective(user, { paymentId, feeRowId: feeRow.id, studentId, electiveClassId, schoolYearId: dto.schoolYearId, amount, gatewayId: row.id, now });
    } catch (e) {
      await this.post.alertOps(null, 'elective_apply_failed', { paymentId, gatewayTransactionId: row.id, studentId });
      throw e;
    }
    return { status: 200, body: { result: 'PAID', paid: [{ studentId, amount }], message: null } };
  }

  private async applyElective(user: AuthUser, a: { paymentId: number; feeRowId: number; studentId: number; electiveClassId: number; schoolYearId: number; amount: number; gatewayId: number; now: Date }): Promise<void> {
    const { paymentId, studentId, electiveClassId, amount, now } = a;
    await this.prisma.$transaction(async (tx) => {
      await tx.studentFeePayment.update({ where: { id: a.feeRowId }, data: { electiveClassFeeInCents: amount, updatedAt: now } });
      await tx.registrationPayment.update({ where: { id: paymentId }, data: { grandTotalInCents: { increment: amount }, updatedAt: now } });
      await tx.registrationPreference.updateMany({ where: { studentId, schoolYearId: a.schoolYearId }, data: { reRegisterElectiveClassId: electiveClassId, electiveClassId, updatedAt: now } });
      await tx.studentClassAssignment.updateMany({ where: { studentId, schoolYearId: a.schoolYearId }, data: { electiveClassId, updatedAt: now } });
      await this.audit.record({ action: 'payments.elective_paid', actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'registration_payment', targetId: paymentId, meta: { studentId, electiveClassId, gatewayTransactionId: a.gatewayId, amountInCents: amount } }, tx);
      await this.post.notifyElective(tx, paymentId, studentId, a.gatewayId);
    });
  }

  private async yearIsOver(schoolYearId: number): Promise<boolean> {
    const year = await this.prisma.schoolYear.findUnique({ where: { id: schoolYearId }, select: { endDate: true } });
    return !!year?.endDate && comparePacific(this.clock.today(), fromDbDate(year.endDate)) > 0;
  }

  /** The family's paid students without an elective, each with the electives they may still add. */
  async options(user: AuthUser, schoolYearId: number): Promise<ElectiveOptionsView> {
    const year = await this.feeContext.loadYear(schoolYearId);
    const view: ElectiveOptionsView = { fee: year.electiveClassFee, students: [] };
    if (user.personId === null || (await this.yearIsOver(schoolYearId))) return view;
    const family = await this.feeContext.loadFamily(user.personId, schoolYearId);
    const electives = (await this.prisma.schoolClassActiveFlag.findMany({ where: { schoolYearId, active: true, schoolClass: { schoolClassType: 'ELECTIVE' } }, include: { schoolClass: true }, orderBy: { schoolClassId: 'asc' } }))
      .flatMap((f) => (f.schoolClass ? [f.schoolClass] : []));
    for (const studentId of [...family.registeredStudentIds].sort((a, b) => a - b)) {
      const feeRow = await this.prisma.studentFeePayment.findFirst({ where: { studentId, registrationPayment: { paid: true, schoolYearId } }, orderBy: { id: 'desc' } });
      if (!feeRow || feeRow.electiveClassFeeInCents > 0) continue;
      const current = await this.prisma.studentClassAssignment.findFirst({ where: { studentId, schoolYearId }, select: { electiveClassId: true } });
      if (current?.electiveClassId != null) continue;
      const leaving = await this.prisma.withdrawRequestDetail.findFirst({ where: { studentId, electiveClassOnly: { not: 'Y' }, withdrawRequest: { schoolYearId, statusCode: 'P' } }, select: { id: true } });
      if (leaving) continue;
      const allowed: Array<{ id: number; name: string }> = [];
      for (const c of electives) {
        try {
          await this.checkElective(studentId, c.id, schoolYearId);
          allowed.push({ id: c.id, name: `${c.chineseName ?? ''}(${c.englishName ?? ''})` });
        } catch (e) {
          if (!(e instanceof AppError && e.code === 'INVALID_CHOICE')) throw e;
        }
      }
      const p = await this.prisma.person.findUniqueOrThrow({ where: { id: studentId } });
      if (allowed.length > 0) view.students.push({ studentId, englishName: [p.englishFirstName, p.englishLastName].filter(Boolean).join(' ') || null, chineseName: p.chineseName, electiveClasses: allowed });
    }
    return view;
  }

  /** Active elective this year, with room, allowed for the student's age, and Chinese AP only for grades 9-11. */
  private async checkElective(studentId: number, classId: number, schoolYearId: number): Promise<void> {
    const flag = await this.prisma.schoolClassActiveFlag.findFirst({ where: { schoolClassId: classId, schoolYearId, active: true }, include: { schoolClass: true } });
    const c = flag?.schoolClass;
    if (!c || c.schoolClassType !== 'ELECTIVE') throw invalidChoice('Elective class is not available');
    const assignment = await this.prisma.studentClassAssignment.findFirst({ where: { studentId, schoolYearId }, include: { grade: true } });
    const isAp = AP_GRADES.includes(assignment?.grade?.shortName ?? '');
    if (isAp ? c.englishName !== AP_ELECTIVE : c.englishName === AP_ELECTIVE) throw invalidChoice('Elective class is not available for this grade');
    const year = await this.prisma.schoolYear.findUniqueOrThrow({ where: { id: schoolYearId } });
    const person = await this.prisma.person.findUniqueOrThrow({ where: { id: studentId } });
    if (person.birthYear !== null && person.birthMonth !== null && year.startDate) {
      const raw = year.startDate.getUTCFullYear() - person.birthYear;
      const age = year.ageCutoffMonth !== null && year.ageCutoffMonth <= person.birthMonth ? raw - 1 : raw;
      if (((c.minAge ?? 0) > 0 && age < (c.minAge as number)) || ((c.maxAge ?? 0) > 0 && age > (c.maxAge as number))) throw invalidChoice('Elective class is not available for this age');
    }
    const taken = await this.prisma.studentClassAssignment.count({ where: { schoolYearId, electiveClassId: classId } });
    if (taken >= (c.maxSize ?? DEFAULT_MAX_SIZE)) throw invalidChoice('Elective class is full');
  }
}
