import { Injectable } from '@nestjs/common';
import { Cents, cents } from '../common/cents';
import { AppError } from '../common/errors';
import { PacificDate, comparePacific, fromDbDate } from '../common/pacific-date';
import { PrismaService } from '../prisma/prisma.service';
import { toRow } from '../school-year/school-year.lookup';
import type { FeeYear, PriorFee } from './fee-rules';

export interface FamilyFeeContext {
  studentIds: number[];
  registeredStudentIds: number[];
  /** Paid fee rows of the family's registered students, then fee rows of its unpaid in-person-requested payments (plan decision P1). */
  priorFees: PriorFee[];
  /** Registered and paid students of the payer's families this year (BR-PAY-01/02 "completed registration"). */
  completedRegistrationCount: number;
  payerFamilyIsCccaLifetime: boolean;
}

/** Legacy InstructorAssignment#role_is_an_instructor?: room parents and assistants do not count. */
const INSTRUCTOR_ROLES = ['Primary Instructor', 'Secondary Instructor'];

type DatedAssignment = { startDate: Date | null; endDate: Date | null };

/** Start/end dates are optional; when set, today must lie inside the (inclusive) window. */
function inWindow(a: DatedAssignment, today: PacificDate): boolean {
  if (a.startDate && comparePacific(today, fromDbDate(a.startDate)) < 0) return false;
  if (a.endDate && comparePacific(today, fromDbDate(a.endDate)) > 0) return false;
  return true;
}

/** Reads what the pure fee rules (fee-rules.ts) need from the database. */
@Injectable()
export class FeeContextService {
  constructor(private readonly prisma: PrismaService) {}

  async loadYear(schoolYearId: number): Promise<FeeYear> {
    const row = await this.prisma.schoolYear.findUnique({ where: { id: schoolYearId } });
    if (!row) throw new AppError(404, 'SCHOOL_YEAR_NOT_FOUND', 'School year not found');
    const y = toRow(row);
    return {
      registrationFee: y.registrationFeeInCents,
      tuition: y.tuitionInCents,
      earlyTuition: y.earlyRegistrationTuitionInCents,
      earlyEnd: y.earlyRegistrationEndDate,
      late75Date: y.registration75PercentDate,
      electiveClassFee: y.electiveClassFeeInCents,
      parentStudentFee: y.parentAndStudentClassFeeInCents,
      earlyParentStudentFee: y.earlyRegistrationParentAndStudentClassFeeInCents,
      preKDiscount: y.tuitionDiscountForPreKInCents,
      threeChildDiscount: y.tuitionDiscountForThreeOrMoreChildInCents,
      instructorDiscount: y.tuitionDiscountForInstructorInCents,
      pvaDue: y.pvaMembershipDueInCents,
      cccaDue: y.cccaMembershipDueInCents,
    };
  }

  async loadFamily(payerPersonId: number, schoolYearId: number, excludePaymentId?: number): Promise<FamilyFeeContext> {
    const families = await this.prisma.family.findMany({
      where: { OR: [{ parentOneId: payerPersonId }, { parentTwoId: payerPersonId }] },
      select: { parentOneId: true, parentTwoId: true, cccaLifetimeMember: true, familiesChildren: { select: { childId: true } } },
    });
    const studentIds = [...new Set(families.flatMap((f) => f.familiesChildren.map((c) => c.childId)))];
    const parentIds = [...new Set(families.flatMap((f) => [f.parentOneId, f.parentTwoId]).filter((id): id is number => id !== null))];
    const payerFamilyIsCccaLifetime = families.some((f) => f.cccaLifetimeMember);

    const flags = await this.prisma.studentStatusFlag.findMany({
      where: { schoolYearId, registered: true, studentId: { in: studentIds } },
      select: { studentId: true },
    });
    const registeredStudentIds = [...new Set(flags.map((f) => f.studentId).filter((id): id is number => id !== null))];

    const paidRows = await this.prisma.studentFeePayment.findMany({
      where: { studentId: { in: registeredStudentIds }, registrationPayment: { paid: true, schoolYearId, id: { not: excludePaymentId } } },
      orderBy: { id: 'asc' },
      select: { studentId: true, staffDiscount: true, instructorDiscount: true },
    });
    const pendingRows = await this.prisma.studentFeePayment.findMany({
      where: { registrationPayment: { paid: false, requestInPerson: true, schoolYearId, paidById: { in: parentIds }, id: { not: excludePaymentId } } },
      orderBy: { id: 'asc' },
      select: { staffDiscount: true, instructorDiscount: true },
    });
    return {
      studentIds,
      registeredStudentIds,
      priorFees: [...paidRows, ...pendingRows].map(({ staffDiscount, instructorDiscount }) => ({ staffDiscount, instructorDiscount })),
      // Legacy counts a registration only once it is paid: a student entered by staff and not paid waives nothing.
      completedRegistrationCount: new Set(paidRows.map((r) => r.studentId)).size,
      payerFamilyIsCccaLifetime,
    };
  }

  /** Staff or instructor anywhere in the student's family (parents and children, the student included) on `today`. */
  async studentFlags(studentId: number, schoolYearId: number, today: PacificDate): Promise<{ familyHasStaff: boolean; familyHasInstructor: boolean }> {
    const families = await this.prisma.family.findMany({
      where: { familiesChildren: { some: { childId: studentId } } },
      select: { parentOneId: true, parentTwoId: true, familiesChildren: { select: { childId: true } } },
    });
    const members = [
      ...new Set([
        studentId,
        ...families.flatMap((f) => [f.parentOneId, f.parentTwoId, ...f.familiesChildren.map((c) => c.childId)]).filter((id): id is number => id !== null),
      ]),
    ];
    const staff = await this.prisma.staffAssignment.findMany({ where: { schoolYearId, personId: { in: members } }, select: { startDate: true, endDate: true } });
    const instructors = await this.prisma.instructorAssignment.findMany({
      where: { schoolYearId, instructorId: { in: members }, role: { in: INSTRUCTOR_ROLES } },
      select: { startDate: true, endDate: true },
    });
    return { familyHasStaff: staff.some((a) => inWindow(a, today)), familyHasInstructor: instructors.some((a) => inWindow(a, today)) };
  }

  async bookCharge(schoolYearId: number, gradeId: number): Promise<Cents> {
    const row = await this.prisma.bookCharge.findFirst({ where: { schoolYearId, gradeId }, orderBy: { id: 'asc' }, select: { bookChargeInCents: true } });
    return cents(row?.bookChargeInCents ?? 0);
  }
}
