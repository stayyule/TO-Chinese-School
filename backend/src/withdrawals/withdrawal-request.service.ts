import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/session.guard';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { OutboxService } from '../mail/outbox.service';
import { REGISTRATION_CONTACT, displayName } from '../payments/payment-mail';
import { personalEmailAddress } from '../people/personal-email';
import { cleanPhone } from '../people/phone';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolYearLookup, type SchoolYearRow } from '../school-year/school-year.lookup';
import type { WithdrawPreviewDto, WithdrawSubmitDto } from './dto/withdrawal.dto';
import { detailRefund, membershipRefund, schoolStarted, type DetailAmounts } from './refund-rules';
import { AP_GRADES, STATUS, earliestDues, familiesAsParent, gradeName, remainingRegistered, requestViews, schoolClassName, type WithdrawRequestView } from './withdrawal-data';

type Db = Prisma.TransactionClient;

export interface WithdrawOptionsView {
  contact: { name: string; address: string; phone: string };
  students: Array<{ studentId: number; name: string; gradeName: string | null; className: string | null; electiveName: string | null; canWithdrawElectiveOnly: boolean }>;
}

export interface RefundPreviewView {
  details: Array<DetailAmounts & { studentId: number; name: string; electiveOnly: boolean; total: number }>;
  pva: number;
  ccca: number;
  total: number;
}

interface Eligible {
  studentId: number;
  name: string;
  paid: { tuition: number; bookCharge: number; electiveClassFee: number };
  gradeName: string | null;
  className: string | null;
  electiveName: string | null;
  electiveRefundable: boolean;
  canWithdrawElectiveOnly: boolean;
}

const notFound = (): AppError => new AppError(404, 'NOT_FOUND', 'Not found');

/** The parent side of withdrawals (old Student::WithdrawController). */
@Injectable()
export class WithdrawalRequestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly schoolYears: SchoolYearLookup,
  ) {}

  async years(): Promise<Array<{ id: number; name: string | null }>> {
    return (await this.schoolYears.activeForRefund()).map(({ id, name }) => ({ id, name }));
  }

  async options(user: AuthUser, schoolYearId: number): Promise<WithdrawOptionsView> {
    const personId = this.personId(user);
    await this.openYear(schoolYearId);
    const eligible = await this.eligible(this.prisma, personId, schoolYearId);
    return {
      contact: await this.contact(personId),
      students: eligible.map(({ studentId, name, gradeName, className, electiveName, canWithdrawElectiveOnly }) => ({ studentId, name, gradeName, className, electiveName, canWithdrawElectiveOnly })),
    };
  }

  async preview(user: AuthUser, dto: WithdrawPreviewDto): Promise<RefundPreviewView> {
    const personId = this.personId(user);
    return this.compute(this.prisma, personId, await this.openYear(dto.schoolYearId), dto);
  }

  async submit(user: AuthUser, dto: WithdrawSubmitDto): Promise<WithdrawRequestView> {
    const personId = this.personId(user);
    const year = await this.openYear(dto.schoolYearId);
    const name = dto.name.trim();
    const address = dto.address.trim();
    const phone = cleanPhone(dto.phone);
    if (!name || !address || phone.length !== 10) throw new AppError(422, 'VALIDATION_ERROR', 'Name, address and a 10-digit home phone are required for the refund check');

    const id = await this.prisma.$transaction(async (tx) => {
      // One submit at a time per student, whichever parent sends it. Sorted, so two requests cannot deadlock.
      for (const studentId of dto.items.map((i) => i.studentId).sort((a, b) => a - b)) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`withdraw:${studentId}`}))`;
      }
      const amounts = await this.compute(tx, personId, year, dto);
      if (amounts.total !== dto.expectedTotalInCents) throw new AppError(409, 'AMOUNT_CHANGED', 'The refund amount has changed. Please review it again.', amounts);
      const now = this.clock.now();
      const request = await tx.withdrawRequest.create({
        data: {
          requestById: personId, requestByName: name, requestByAddress: address, requestByHomePhone: phone, schoolYearId: year.id,
          refundPvaDueInCents: amounts.pva, refundCccaDueInCents: amounts.ccca, refundGrandTotalInCents: amounts.total,
          statusCode: STATUS.pending, statusById: personId, createdAt: now, updatedAt: now,
        },
      });
      for (const d of amounts.details) {
        await tx.withdrawRequestDetail.create({
          data: {
            withdrawRequestId: request.id, studentId: d.studentId, refundRegistrationFeeInCents: d.registrationFee, refundTuitionInCents: d.tuition,
            refundBookChargeInCents: d.bookCharge, electiveClassFeeInCents: d.electiveClassFee, electiveClassOnly: d.electiveOnly ? 'Y' : 'N', createdAt: now, updatedAt: now,
          },
        });
      }
      await this.audit.record({ action: 'withdrawals.submitted', actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'withdraw_request', targetId: request.id, meta: { totalInCents: amounts.total } }, tx);
      const requester = await tx.person.findUniqueOrThrow({ where: { id: personId }, include: { address: true } });
      const to = await personalEmailAddress(tx, personId, requester.address ?? undefined);
      if (to) await this.outbox.enqueue(tx, 'withdrawal_parent', to, { name: displayName(requester), status: 'SUBMITTED', note: 'We will review your request as soon as possible.' });
      await this.outbox.enqueue(tx, 'withdrawal_staff', REGISTRATION_CONTACT, { staff: 'Registration', details: `A withdraw request has been made by ${displayName(requester)}.` });
      return request.id;
    });
    return (await requestViews(this.prisma, { id }))[0];
  }

  list(user: AuthUser): Promise<WithdrawRequestView[]> {
    return requestViews(this.prisma, { requestById: this.personId(user) });
  }

  async cancel(user: AuthUser, id: number): Promise<WithdrawRequestView> {
    const personId = this.personId(user);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM withdraw_requests WHERE id = ${id} FOR UPDATE`;
      const request = await tx.withdrawRequest.findFirst({ where: { id, requestById: personId } });
      if (!request) throw notFound();
      if (request.statusCode !== STATUS.pending) throw new AppError(409, 'NOT_PENDING', 'Only a pending request can be cancelled');
      await tx.withdrawRequest.update({ where: { id }, data: { statusCode: STATUS.cancelled, statusById: personId, updatedAt: this.clock.now() } });
      await this.audit.record({ action: 'withdrawals.cancelled', actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'withdraw_request', targetId: id }, tx);
    });
    return (await requestViews(this.prisma, { id }))[0];
  }

  private personId(user: AuthUser): number {
    if (user.personId === null) throw notFound();
    return user.personId;
  }

  private async openYear(schoolYearId: number): Promise<SchoolYearRow> {
    const year = (await this.schoolYears.activeForRefund()).find((y) => y.id === schoolYearId);
    if (!year) throw new AppError(422, 'REFUND_CLOSED', 'Withdrawals are closed for this school year');
    return year;
  }

  private async eligible(db: Db, personId: number, schoolYearId: number): Promise<Eligible[]> {
    const childIds = [...new Set((await familiesAsParent(db, personId)).flatMap((f) => f.familiesChildren.map((c) => c.childId)))].sort((a, b) => a - b);
    const result: Eligible[] = [];
    for (const studentId of childIds) {
      const key = { studentId, schoolYearId };
      if (!(await db.studentStatusFlag.findFirst({ where: { ...key, registered: true } }))) continue;
      const fees = await db.studentFeePayment.findMany({ where: { studentId, registrationPayment: { paid: true, schoolYearId } }, orderBy: { id: 'desc' } });
      const fee = fees.find((f) => (f.registrationFeeInCents ?? 0) + (f.tuitionInCents ?? 0) + (f.bookChargeInCents ?? 0) + f.electiveClassFeeInCents > 0);
      if (!fee) continue;
      const earlier = await db.withdrawRequestDetail.findMany({
        where: { studentId, withdrawRequest: { schoolYearId, statusCode: { not: STATUS.cancelled } } },
        include: { withdrawRequest: { select: { statusCode: true } } },
      });
      // One open request per student; a full withdrawal that was pending, approved or declined is final (legacy).
      if (earlier.some((d) => d.withdrawRequest?.statusCode === STATUS.pending || d.electiveClassOnly !== 'Y')) continue;
      const electiveClaimed = earlier.some((d) => d.withdrawRequest?.statusCode !== STATUS.declined && (d.electiveClassFeeInCents ?? 0) > 0);

      const names = { grade: true, schoolClass: true, electiveClass: true } as const;
      const assignment = await db.studentClassAssignment.findFirst({ where: key, include: names });
      const preference = assignment ? null : await db.registrationPreference.findFirst({ where: key, include: { grade: true, electiveClass: true } });
      const grade = assignment?.grade ?? preference?.grade;
      const elective = assignment ? assignment.electiveClass : preference?.electiveClass;
      const student = await db.person.findUniqueOrThrow({ where: { id: studentId } });
      result.push({
        studentId,
        name: displayName(student),
        paid: { tuition: fee.tuitionInCents ?? 0, bookCharge: fee.bookChargeInCents ?? 0, electiveClassFee: fee.electiveClassFeeInCents },
        gradeName: gradeName(grade),
        className: schoolClassName(assignment?.schoolClass),
        electiveName: schoolClassName(elective),
        electiveRefundable: !electiveClaimed,
        canWithdrawElectiveOnly: !!elective && !electiveClaimed && !AP_GRADES.includes(grade?.shortName ?? ''),
      });
    }
    return result;
  }

  private async compute(db: Db, personId: number, year: SchoolYearRow, dto: WithdrawPreviewDto): Promise<RefundPreviewView> {
    const families = await familiesAsParent(db, personId);
    const childIds = families.flatMap((f) => f.familiesChildren.map((c) => c.childId));
    if (dto.items.some((i) => !childIds.includes(i.studentId))) throw notFound();
    const parentIds = [...new Set(families.flatMap((f) => [f.parentOneId, f.parentTwoId]).filter((p): p is number => p !== null))];
    const eligible = new Map((await this.eligible(db, personId, year.id)).map((e) => [e.studentId, e]));
    const today = this.clock.today();

    const details = dto.items.map((item) => {
      const e = eligible.get(item.studentId);
      if (!e || (item.electiveOnly && !e.canWithdrawElectiveOnly)) throw new AppError(422, 'NOT_ELIGIBLE', 'A selected student cannot be withdrawn this way');
      const amounts = detailRefund({ mode: item.electiveOnly ? 'ELECTIVE_ONLY' : 'FULL', paid: e.paid, electiveRefundable: e.electiveRefundable }, today, year);
      return { studentId: item.studentId, name: e.name, electiveOnly: item.electiveOnly, ...amounts, total: amounts.registrationFee + amounts.tuition + amounts.bookCharge + amounts.electiveClassFee };
    });
    const dues = membershipRefund({
      schoolStarted: schoolStarted(today, year),
      registeredCount: (await remainingRegistered(db, childIds, year.id)).length,
      leavingCount: dto.items.filter((i) => !i.electiveOnly).length,
      earliest: await earliestDues(db, parentIds, year.id),
    });
    return { details, ...dues, total: dues.pva + dues.ccca + details.reduce((sum, d) => sum + d.total, 0) };
  }

  /** Prefill of the check details: the parent's own address, else the family's. */
  private async contact(personId: number): Promise<WithdrawOptionsView['contact']> {
    const person = await this.prisma.person.findUniqueOrThrow({ where: { id: personId }, include: { address: true } });
    const family = (await familiesAsParent(this.prisma, personId)).find((f) => f.address);
    const pick = <K extends 'street' | 'homePhone'>(k: K) => (person.address?.[k]?.trim() ? person.address : family?.address);
    const a = pick('street');
    return {
      name: [person.englishFirstName, person.englishLastName].filter(Boolean).join(' '),
      address: a?.street ? [a.street, a.city, [a.state, a.zipcode].filter(Boolean).join(' ')].filter(Boolean).join(', ') : '',
      phone: cleanPhone(pick('homePhone')?.homePhone ?? ''),
    };
  }
}
