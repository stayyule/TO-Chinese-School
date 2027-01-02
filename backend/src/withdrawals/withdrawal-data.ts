/** Reads and views shared by the parent and office sides of withdrawals. */
import type { Prisma } from '@prisma/client';
import { pacificDateFromUtc } from '../common/pacific-date';
import { displayName } from '../payments/payment-mail';
import type { Dues } from './refund-rules';

export const STATUS = { pending: 'P', approved: 'A', declined: 'D', cancelled: 'C' } as const;
export const AP_GRADES = ['9', '10', '11'];

export interface RequestStudentView {
  studentId: number;
  name: string;
  electiveOnly: boolean;
  gradeName: string | null;
  className: string | null;
  electiveName: string | null;
  registrationFee: number;
  tuition: number;
  bookCharge: number;
  electiveClassFee: number;
  total: number;
}

export interface WithdrawRequestView {
  id: number;
  schoolYearId: number | null;
  schoolYearName: string | null;
  status: string;
  requestByName: string | null;
  requestByAddress: string | null;
  requestByHomePhone: string | null;
  createdAt: string;
  statusByName: string | null;
  pva: number;
  ccca: number;
  total: number;
  students: RequestStudentView[];
}

export const schoolClassName = (c: { chineseName: string | null; englishName: string | null } | null | undefined): string | null =>
  c ? [c.chineseName, c.englishName && `(${c.englishName})`].filter(Boolean).join('') : null;

export const gradeName = (g: { chineseName: string | null; englishName: string | null } | null | undefined): string | null => g?.chineseName ?? g?.englishName ?? null;

export async function familiesAsParent(db: Prisma.TransactionClient, personId: number) {
  return db.family.findMany({
    where: { OR: [{ parentOneId: personId }, { parentTwoId: personId }] },
    include: { address: true, familiesChildren: { select: { childId: true } } },
    orderBy: { id: 'asc' },
  });
}

/**
 * The PVA/CCCA amounts a refund would take back: the earliest paid payment of either parent that carried dues, ignoring
 * payments already covered by another pending or approved request that refunded dues.
 */
export async function earliestDues(db: Prisma.TransactionClient, parentIds: number[], schoolYearId: number, exceptRequestId?: number): Promise<Dues | null> {
  const covering = await db.withdrawRequest.findFirst({
    where: {
      schoolYearId, requestById: { in: parentIds }, statusCode: { in: [STATUS.pending, STATUS.approved] }, id: { not: exceptRequestId },
      OR: [{ refundPvaDueInCents: { gt: 0 } }, { refundCccaDueInCents: { gt: 0 } }],
    },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  const payment = await db.registrationPayment.findFirst({
    where: {
      schoolYearId, paid: true, paidById: { in: parentIds }, OR: [{ pvaDueInCents: { gt: 0 } }, { cccaDueInCents: { gt: 0 } }],
      ...(covering ? { createdAt: { gt: covering.createdAt } } : {}),
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return payment ? { pva: payment.pvaDueInCents ?? 0, ccca: payment.cccaDueInCents ?? 0 } : null;
}

/** Registered students of the family, not counting those already leaving under another pending request. */
export async function remainingRegistered(db: Prisma.TransactionClient, studentIds: number[], schoolYearId: number, exceptRequestId?: number): Promise<number[]> {
  const flags = await db.studentStatusFlag.findMany({ where: { schoolYearId, registered: true, studentId: { in: studentIds } }, select: { studentId: true } });
  const leaving = await db.withdrawRequestDetail.findMany({
    where: { studentId: { in: studentIds }, electiveClassOnly: { not: 'Y' }, withdrawRequest: { schoolYearId, statusCode: STATUS.pending, id: { not: exceptRequestId } } },
    select: { studentId: true },
  });
  const gone = new Set(leaving.map((d) => d.studentId));
  return [...new Set(flags.map((f) => f.studentId as number))].filter((id) => !gone.has(id));
}

const include = {
  schoolYear: true,
  statusBy: true,
  withdrawRequestDetails: { include: { student: true }, orderBy: { id: 'asc' } },
} satisfies Prisma.WithdrawRequestInclude;

/** Class names come from the assignment, or from the withdrawal record once the request is approved. */
export async function requestViews(db: Prisma.TransactionClient, where: Prisma.WithdrawRequestWhereInput): Promise<WithdrawRequestView[]> {
  const rows = await db.withdrawRequest.findMany({ where, include, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  const views: WithdrawRequestView[] = [];
  for (const r of rows) {
    const students: RequestStudentView[] = [];
    for (const d of r.withdrawRequestDetails) {
      const key = { studentId: d.studentId as number, schoolYearId: r.schoolYearId as number };
      const names = { grade: true, schoolClass: true, electiveClass: true } as const;
      const record = r.statusCode === STATUS.approved ? await db.withdrawalRecord.findFirst({ where: key, include: names, orderBy: { id: 'desc' } }) : null;
      const placed = record ?? (await db.studentClassAssignment.findFirst({ where: key, include: names }));
      const amounts = {
        registrationFee: d.refundRegistrationFeeInCents ?? 0,
        tuition: d.refundTuitionInCents ?? 0,
        bookCharge: d.refundBookChargeInCents ?? 0,
        electiveClassFee: d.electiveClassFeeInCents ?? 0,
      };
      students.push({
        studentId: d.studentId as number,
        name: d.student ? displayName(d.student) : 'Student',
        electiveOnly: d.electiveClassOnly === 'Y',
        gradeName: gradeName(placed?.grade),
        className: schoolClassName(placed?.schoolClass),
        electiveName: schoolClassName(placed?.electiveClass),
        ...amounts,
        total: amounts.registrationFee + amounts.tuition + amounts.bookCharge + amounts.electiveClassFee,
      });
    }
    views.push({
      id: r.id,
      schoolYearId: r.schoolYearId,
      schoolYearName: r.schoolYear?.name ?? null,
      status: r.statusCode ?? STATUS.pending,
      requestByName: r.requestByName,
      requestByAddress: r.requestByAddress,
      requestByHomePhone: r.requestByHomePhone,
      createdAt: pacificDateFromUtc(r.createdAt),
      statusByName: r.statusCode === STATUS.pending || !r.statusBy ? null : displayName(r.statusBy),
      pva: r.refundPvaDueInCents ?? 0,
      ccca: r.refundCccaDueInCents ?? 0,
      total: r.refundGrandTotalInCents ?? 0,
      students,
    });
  }
  return views;
}
