import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AuthUser } from '../auth/session.guard';
import { AuditService } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { calculateDues, calculateGrandTotal, calculateStudentFee, type StudentFee } from '../fees/fee-rules';
import { FeeContextService } from '../fees/fee-context.service';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateCheckoutDto } from './dto/create-checkout.dto';
import type { PaymentView } from './dto/views';
import { RegistrationOptionsService } from './registration-options.service';

export const PAYMENT_INCLUDE = {
  studentFeePayments: { orderBy: { id: 'asc' as const }, include: { student: true } },
  gatewayTransactions: { orderBy: { id: 'desc' as const } },
} satisfies Prisma.RegistrationPaymentInclude;
export interface QuoteItem {
  studentId: number;
  gradeId: number;
  schoolClassType: string;
  electiveClassId: number | null;
}
export type PaymentRow = Prisma.RegistrationPaymentGetPayload<{ include: typeof PAYMENT_INCLUDE }>;

const notFound = (what: string): AppError => new AppError(404, 'NOT_FOUND', `${what} not found`);
const invalidChoice = (message: string): AppError => new AppError(422, 'INVALID_CHOICE', message);

export function toPaymentView(p: PaymentRow): PaymentView {
  const gateway = p.gatewayTransactions.find((g) => g.approvalStatus === 'APPROVED') ?? p.gatewayTransactions[0] ?? null;
  return {
    id: p.id,
    schoolYearId: p.schoolYearId,
    paid: p.paid,
    requestInPerson: p.requestInPerson,
    assignmentPending: p.assignmentPending,
    pvaDue: p.pvaDueInCents ?? 0,
    cccaDue: p.cccaDueInCents ?? 0,
    grandTotal: p.grandTotalInCents ?? 0,
    students: p.studentFeePayments.map((f) => {
      const registrationFee = f.registrationFeeInCents ?? 0;
      const tuition = f.tuitionInCents ?? 0;
      const bookCharge = f.bookChargeInCents ?? 0;
      return {
        studentId: f.studentId as number,
        englishName: f.student ? [f.student.englishFirstName, f.student.englishLastName].filter(Boolean).join(' ') || null : null,
        chineseName: f.student?.chineseName ?? null,
        registrationFee,
        tuition,
        bookCharge,
        electiveClassFee: f.electiveClassFeeInCents,
        total: registrationFee + tuition + bookCharge + f.electiveClassFeeInCents,
        flags: {
          earlyRegistration: f.earlyRegistration,
          preKDiscount: f.preKDiscount,
          multipleChildDiscount: f.multipleChildDiscount,
          prorate75: f.prorate75,
          staffDiscount: f.staffDiscount,
          instructorDiscount: f.instructorDiscount,
        },
      };
    }),
    gateway: gateway
      ? { approvalStatus: gateway.approvalStatus, creditCardType: gateway.creditCardType, creditCardLastDigits: gateway.creditCardLastDigits, referenceNumber: gateway.referenceNumber }
      : null,
  };
}

/** Creates, shows and removes the payer's own registration payments (old Student::RegistrationController). */
@Injectable()
export class CheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly options: RegistrationOptionsService,
    private readonly feeContext: FeeContextService,
  ) {}

  async create(user: AuthUser, dto: CreateCheckoutDto): Promise<PaymentView> {
    const personId = user.personId;
    if (personId === null) throw notFound('Student');
    const ids = dto.items.map((i) => i.studentId);
    if (new Set(ids).size !== ids.length) throw new AppError(422, 'VALIDATION_ERROR', 'Validation failed', ['items must not repeat a student']);

    const opts = await this.options.options(personId, dto.schoolYearId); // 404 year, 422 REGISTRATION_CLOSED
    const family = await this.feeContext.loadFamily(personId, dto.schoolYearId);
    const registered = new Set(opts.registered.map((s) => s.studentId));
    const offered = new Map(opts.students.map((s) => [s.studentId, s]));
    for (const item of dto.items) {
      if (!family.studentIds.includes(item.studentId)) throw notFound('Student');
      if (registered.has(item.studentId)) throw new AppError(422, 'STUDENT_ALREADY_REGISTERED', 'Student is already registered for this school year');
      const o = offered.get(item.studentId);
      if (!o) throw new AppError(422, 'NOT_ELIGIBLE', 'Student cannot be registered online; contact the registration office');
      if (item.gradeId !== o.suggestedGradeId) throw invalidChoice('Grade is not the one offered for this student');
      if (o.gradeFull) throw new AppError(422, 'GRADE_FULL', 'The grade is full');
      const type = o.classTypes.find((t) => t.type === item.schoolClassType);
      if (!type) throw invalidChoice('School class type is not available for this grade');
      if (type.full) throw new AppError(422, 'CLASS_TYPE_FULL', 'The school class type is full');
      if (item.electiveClassId != null && !o.electiveClasses.some((e) => e.id === item.electiveClassId)) throw invalidChoice('Elective class is not available');
    }

    const { fees, dues, grandTotal } = await this.quote(personId, dto.schoolYearId, dto.items.map((i) => ({ ...i, electiveClassId: i.electiveClassId ?? null })));

    const now = this.clock.now();
    const id = await this.prisma.$transaction(async (tx) => {
      // One open online checkout per payer and year (plan decision P2): drop the earlier unpaid ones.
      const stale = await tx.registrationPayment.findMany({
        where: { paidById: personId, schoolYearId: dto.schoolYearId, paid: false, requestInPerson: false, gatewayTransactions: { none: {} } },
        select: { id: true },
      });
      const staleIds = stale.map((s) => s.id);
      await tx.studentFeePayment.deleteMany({ where: { registrationPaymentId: { in: staleIds } } });
      await tx.registrationPayment.deleteMany({ where: { id: { in: staleIds } } });

      for (const item of dto.items) {
        const data = { gradeId: item.gradeId, schoolClassType: item.schoolClassType, electiveClassId: item.electiveClassId ?? null, previousGradeId: offered.get(item.studentId)?.previousGradeId ?? null, enteredById: personId, updatedAt: now };
        const existing = await tx.registrationPreference.findFirst({ where: { schoolYearId: dto.schoolYearId, studentId: item.studentId }, orderBy: { id: 'asc' } });
        if (existing) await tx.registrationPreference.update({ where: { id: existing.id }, data });
        else await tx.registrationPreference.create({ data: { ...data, schoolYearId: dto.schoolYearId, studentId: item.studentId, createdAt: now } });
      }
      const payment = await tx.registrationPayment.create({
        data: {
          schoolYearId: dto.schoolYearId,
          paidById: personId,
          pvaDueInCents: dues.pva,
          cccaDueInCents: dues.ccca,
          grandTotalInCents: grandTotal,
          paid: false,
          requestInPerson: false,
          createdAt: now,
          updatedAt: now,
          studentFeePayments: {
            create: fees.map((f, i) => ({
              studentId: dto.items[i].studentId,
              registrationFeeInCents: f.registrationFee,
              tuitionInCents: f.tuition,
              bookChargeInCents: f.bookCharge,
              electiveClassFeeInCents: f.electiveClassFee,
              earlyRegistration: f.flags.earlyRegistration,
              preKDiscount: f.flags.preKDiscount,
              multipleChildDiscount: f.flags.multipleChildDiscount,
              prorate75: f.flags.prorate75,
              staffDiscount: f.flags.staffDiscount,
              instructorDiscount: f.flags.instructorDiscount,
              createdAt: now,
              updatedAt: now,
            })),
          },
        },
        select: { id: true },
      });
      await this.audit.record(
        { action: 'payments.checkout_created', actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'registration_payment', targetId: payment.id, meta: { schoolYearId: dto.schoolYearId, students: ids, grandTotalInCents: grandTotal } },
        tx,
      );
      return payment.id;
    });
    return this.get(user, id);
  }

  /** Fees and dues for the given choices, in item order (legacy: each student sees the ones before it as "prior"). */
  async quote(personId: number, schoolYearId: number, items: QuoteItem[], excludePaymentId?: number): Promise<{ fees: StudentFee[]; dues: { pva: number; ccca: number }; grandTotal: number }> {
    const family = await this.feeContext.loadFamily(personId, schoolYearId, excludePaymentId);
    const year = await this.feeContext.loadYear(schoolYearId);
    const today = this.clock.today();
    const grades = await this.prisma.grade.findMany({ where: { id: { in: items.map((i) => i.gradeId) } }, select: { id: true, shortName: true } });
    const shortName = new Map(grades.map((g) => [g.id, g.shortName]));
    const prior = [...family.priorFees];
    const fees: StudentFee[] = [];
    for (const item of items) {
      const flags = await this.feeContext.studentFlags(item.studentId, schoolYearId, today);
      const fee = calculateStudentFee(
        year,
        {
          isPreK: shortName.get(item.gradeId) === 'Pre',
          hasElective: item.electiveClassId !== null,
          bookCharge: await this.feeContext.bookCharge(schoolYearId, item.gradeId),
          isParentAndStudentClass: item.schoolClassType === 'ECPS',
          familyHasStaff: flags.familyHasStaff,
          familyHasInstructor: flags.familyHasInstructor,
          prior,
        },
        today,
      );
      fees.push(fee);
      prior.push({ staffDiscount: fee.flags.staffDiscount, instructorDiscount: fee.flags.instructorDiscount });
    }
    const dues = calculateDues(year, { completedRegistrationCount: family.completedRegistrationCount, payerFamilyIsCccaLifetime: family.payerFamilyIsCccaLifetime });
    return { fees, dues, grandTotal: calculateGrandTotal(dues, fees) };
  }

  async get(user: AuthUser, id: number): Promise<PaymentView> {
    return toPaymentView(await this.ownPayment(user, id));
  }

  async remove(user: AuthUser, id: number): Promise<void> {
    const p = await this.ownPayment(user, id);
    if (p.paid || p.gatewayTransactions.length > 0) throw new AppError(409, 'PAYMENT_PROCESSED', 'This payment has already been processed and cannot be removed');
    await this.prisma.$transaction(async (tx) => {
      await tx.studentFeePayment.deleteMany({ where: { registrationPaymentId: id } });
      await tx.registrationPayment.delete({ where: { id } });
      await this.audit.record({ action: 'payments.removed', actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'registration_payment', targetId: id }, tx);
    });
  }

  async requestInPerson(user: AuthUser, id: number): Promise<PaymentView> {
    const p = await this.ownPayment(user, id);
    if (p.paid) throw new AppError(409, 'PAYMENT_ALREADY_PAID', 'This payment has already been paid');
    await this.prisma.$transaction(async (tx) => {
      await tx.registrationPayment.update({ where: { id }, data: { requestInPerson: true, updatedAt: this.clock.now() } });
      await this.audit.record({ action: 'payments.in_person_requested', actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'registration_payment', targetId: id }, tx);
    });
    return this.get(user, id);
  }

  /** The payer's paid payments, newest first (FR-STU-08). */
  async history(user: AuthUser): Promise<PaymentView[]> {
    if (user.personId === null) return [];
    const rows = await this.prisma.registrationPayment.findMany({
      where: { paidById: user.personId, paid: true },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      include: PAYMENT_INCLUDE,
    });
    return rows.map(toPaymentView);
  }

  /** "Not yours" and "does not exist" are the same 404. */
  async ownPayment(user: AuthUser, id: number): Promise<PaymentRow> {
    const p = await this.prisma.registrationPayment.findUnique({ where: { id }, include: PAYMENT_INCLUDE });
    if (!p || user.personId === null || p.paidById !== user.personId) throw notFound('Payment');
    return p;
  }
}
