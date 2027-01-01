import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/session.guard';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { addDays, comparePacific, pacificDateFromUtc, toDbDate } from '../common/pacific-date';
import { OutboxService } from '../mail/outbox.service';
import { displayName } from '../payments/payment-mail';
import { personalEmailAddress } from '../people/personal-email';
import { PrismaService } from '../prisma/prisma.service';
import { toRow, type SchoolYearRow } from '../school-year/school-year.lookup';
import { membershipRefund, schoolStarted } from './refund-rules';
import { STATUS, earliestDues, familiesAsParent, remainingRegistered, requestViews, schoolClassName, type WithdrawRequestView } from './withdrawal-data';

type Db = Prisma.TransactionClient;
const TREASURER = 'treasurer@to-cs.org';
const PVA = 'pva@to-cs.org';

const outdated = (why: string): AppError => new AppError(409, 'REQUEST_OUTDATED', `This request no longer matches the records (${why}). Ask the parent to cancel it and submit again; a declined withdrawal cannot be submitted again.`);

type Request = Prisma.WithdrawRequestGetPayload<{ include: { withdrawRequestDetails: { include: { student: true } }; schoolYear: true; requestBy: { include: { address: true } } } }>;

/** The office side: list, approve and decline (old Admin::WithdrawRequestsController). */
@Injectable()
export class WithdrawalApprovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  years(): Promise<Array<{ id: number; name: string | null }>> {
    return this.prisma.schoolYear.findMany({ select: { id: true, name: true }, orderBy: [{ startDate: 'desc' }, { id: 'desc' }] });
  }

  list(schoolYearId: number): Promise<WithdrawRequestView[]> {
    return requestViews(this.prisma, { schoolYearId });
  }

  async get(id: number): Promise<WithdrawRequestView> {
    const [view] = await requestViews(this.prisma, { id });
    if (!view) throw new AppError(404, 'NOT_FOUND', 'Withdraw request not found');
    return view;
  }

  async approve(user: AuthUser, id: number): Promise<WithdrawRequestView> {
    await this.prisma.$transaction(async (tx) => {
      const request = await this.lockPending(tx, id);
      const year = toRow(request.schoolYear!);
      await this.check(tx, request, year);
      for (const d of request.withdrawRequestDetails) await this.withdraw(tx, request, year, d.studentId as number, d.electiveClassOnly === 'Y', d.student);
      await this.finish(tx, user, request, STATUS.approved);
      await this.mailParent(tx, request, 'APPROVED', 'We will send you the refund by check as soon as possible.');
      const requester = request.requestBy ? displayName(request.requestBy) : 'a parent';
      const approver = await this.personName(tx, user.personId);
      await this.outbox.enqueue(tx, 'withdrawal_staff', TREASURER, { staff: 'Accounting', details: `A withdraw request has been made by ${requester} and approved by ${approver}.` });
      for (const d of request.withdrawRequestDetails) {
        await this.outbox.enqueue(tx, 'withdrawal_pva', PVA, { student: d.student ? displayName(d.student) : 'Student', date: this.clock.today() });
      }
    });
    return this.get(id);
  }

  async decline(user: AuthUser, id: number): Promise<WithdrawRequestView> {
    await this.prisma.$transaction(async (tx) => {
      const request = await this.lockPending(tx, id);
      await this.finish(tx, user, request, STATUS.declined);
      await this.mailParent(tx, request, 'DECLINED', '');
    });
    return this.get(id);
  }

  private async lockPending(tx: Db, id: number): Promise<Request> {
    await tx.$queryRaw`SELECT id FROM withdraw_requests WHERE id = ${id} FOR UPDATE`;
    const request = await tx.withdrawRequest.findUnique({
      where: { id },
      include: { withdrawRequestDetails: { include: { student: true }, orderBy: { id: 'asc' } }, schoolYear: true, requestBy: { include: { address: true } } },
    });
    if (!request) throw new AppError(404, 'NOT_FOUND', 'Withdraw request not found');
    if (request.statusCode !== STATUS.pending) throw new AppError(409, 'NOT_PENDING', 'This request has already been processed or cancelled');
    return request;
  }

  /** The amounts were fixed at submission; refuse when what they were based on is no longer true. */
  private async check(tx: Db, request: Request, year: SchoolYearRow): Promise<void> {
    const submitted = pacificDateFromUtc(request.createdAt);
    if (!year.refundEndDate || comparePacific(submitted, year.refundEndDate) > 0) throw new AppError(409, 'REFUND_CLOSED', 'The request was submitted after the refund end date');
    for (const d of request.withdrawRequestDetails) {
      const key = { studentId: d.studentId as number, schoolYearId: year.id };
      if (!(await tx.studentStatusFlag.findFirst({ where: { ...key, registered: true } }))) throw outdated('a student is no longer registered');
      if (d.electiveClassOnly === 'Y') {
        if ((await this.electiveOf(tx, key)) === null) throw outdated('the elective class is gone');
      } else if (!d.electiveClassFeeInCents && (await this.electiveFeeUnclaimed(tx, request.id, key))) {
        throw outdated('an elective fee was paid after the request was submitted');
      }
    }
    const dues = (request.refundPvaDueInCents ?? 0) + (request.refundCccaDueInCents ?? 0);
    if (dues <= 0) return;
    const families = await familiesAsParent(tx, request.requestById as number);
    const childIds = families.flatMap((f) => f.familiesChildren.map((c) => c.childId));
    // This request was counted as if the siblings' pending ones go through. Decide those first, or a later decline leaves the dues refunded.
    const sibling = await tx.withdrawRequestDetail.findFirst({
      where: { studentId: { in: childIds }, electiveClassOnly: { not: 'Y' }, withdrawRequest: { schoolYearId: year.id, statusCode: STATUS.pending, id: { not: request.id } } },
      select: { withdrawRequestId: true },
    });
    if (sibling) throw new AppError(409, 'SIBLING_REQUEST_PENDING', 'This request refunds the membership dues. Approve or decline the other pending request of this family first.');
    const parentIds = families.flatMap((f) => [f.parentOneId, f.parentTwoId]).filter((p): p is number => p !== null);
    // Judged as of the submission date: the school may have started since.
    const now = membershipRefund({
      schoolStarted: schoolStarted(submitted, year),
      registeredCount: (await remainingRegistered(tx, childIds, year.id, request.id)).length,
      leavingCount: request.withdrawRequestDetails.filter((d) => d.electiveClassOnly !== 'Y').length,
      earliest: await earliestDues(tx, parentIds, year.id, request.id),
    });
    if (now.pva + now.ccca !== dues) throw outdated('the membership refund no longer applies');
  }

  /** The elective the student has: of the class assignment, or of the preference while not placed yet. */
  private async electiveOf(tx: Db, key: { studentId: number; schoolYearId: number }): Promise<number | null> {
    const assignment = await tx.studentClassAssignment.findFirst({ where: key, select: { electiveClassId: true } });
    if (assignment) return assignment.electiveClassId;
    return (await tx.registrationPreference.findFirst({ where: key, select: { electiveClassId: true } }))?.electiveClassId ?? null;
  }

  private async electiveFeeUnclaimed(tx: Db, requestId: number, { studentId, schoolYearId }: { studentId: number; schoolYearId: number }): Promise<boolean> {
    const charged = await tx.studentFeePayment.findFirst({ where: { studentId, electiveClassFeeInCents: { gt: 0 }, registrationPayment: { paid: true, schoolYearId } }, select: { id: true } });
    if (!charged) return false;
    const claimed = await tx.withdrawRequestDetail.findFirst({
      where: { studentId, electiveClassFeeInCents: { gt: 0 }, withdrawRequest: { schoolYearId, statusCode: { in: [STATUS.pending, STATUS.approved] }, id: { not: requestId } } },
      select: { id: true },
    });
    return !claimed;
  }

  private async withdraw(tx: Db, request: Request, year: SchoolYearRow, studentId: number, electiveOnly: boolean, student: { englishFirstName: string | null; englishLastName: string | null; chineseName: string | null } | null): Promise<void> {
    const key = { studentId, schoolYearId: year.id };
    const now = this.clock.now();
    const today = this.clock.today();
    const flag = await tx.studentStatusFlag.findFirst({ where: key, orderBy: { id: 'asc' } });
    const assignment = await tx.studentClassAssignment.findFirst({ where: key, include: { schoolClass: true, electiveClass: true } });
    await tx.withdrawalRecord.create({
      data: {
        studentId, schoolYearId: year.id,
        gradeId: electiveOnly ? null : (assignment?.gradeId ?? null),
        schoolClassId: electiveOnly ? null : (assignment?.schoolClassId ?? null),
        electiveClassId: await this.electiveOf(tx, key),
        registrationDate: flag?.lastStatusChangeDate ?? null,
        withdrawalDate: toDbDate(today),
        createdAt: now, updatedAt: now,
      },
    });
    if (electiveOnly) {
      await tx.studentClassAssignment.updateMany({ where: key, data: { electiveClassId: null, updatedAt: now } });
      await tx.registrationPreference.updateMany({ where: key, data: { electiveClassId: null, updatedAt: now } });
    } else {
      await tx.studentStatusFlag.updateMany({ where: key, data: { registered: false, lastStatusChangeDate: toDbDate(today), updatedAt: now } });
      await tx.studentClassAssignment.deleteMany({ where: key });
    }

    if (!year.startDate || comparePacific(addDays(today, 1), year.startDate) < 0) return;
    const classes = electiveOnly ? [assignment?.electiveClass] : [assignment?.schoolClass, assignment?.electiveClass];
    for (const c of classes) {
      if (!c) continue;
      const teacher = await tx.instructorAssignment.findFirst({
        where: { schoolYearId: year.id, schoolClassId: c.id, role: 'Primary Instructor', endDate: { gte: toDbDate(today) } },
        orderBy: { id: 'asc' },
        include: { instructor: { include: { address: true } } },
      });
      const to = teacher?.instructor ? await personalEmailAddress(tx, teacher.instructor.id, teacher.instructor.address ?? undefined) : null;
      if (to) await this.outbox.enqueue(tx, 'withdrawal_instructor', to, { student: student ? displayName(student) : 'Student', class: schoolClassName(c) ?? '', date: today });
    }
  }

  private async finish(tx: Db, user: AuthUser, request: Request, status: string): Promise<void> {
    await tx.withdrawRequest.update({ where: { id: request.id }, data: { statusCode: status, statusById: user.personId, updatedAt: this.clock.now() } });
    await this.audit.record(
      {
        action: status === STATUS.approved ? 'withdrawals.approved' : 'withdrawals.declined',
        actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'withdraw_request', targetId: request.id,
        meta: { totalInCents: request.refundGrandTotalInCents },
      },
      tx,
    );
  }

  private async mailParent(tx: Db, request: Request, status: string, note: string): Promise<void> {
    const parent = request.requestBy;
    const to = parent ? await personalEmailAddress(tx, parent.id, parent.address ?? undefined) : null;
    if (parent && to) await this.outbox.enqueue(tx, 'withdrawal_parent', to, { name: displayName(parent), status, note });
  }

  private async personName(tx: Db, personId: number | null): Promise<string> {
    const p = personId === null ? null : await tx.person.findUnique({ where: { id: personId } });
    return p ? displayName(p) : 'the office';
  }
}
