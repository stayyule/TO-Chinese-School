import { Injectable } from '@nestjs/common';
import type { ManualTransaction, Person } from '@prisma/client';
import type { AuthUser } from '../auth/session.guard';
import { AuditService } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { fromDbDate, pacificDate, toDbDate } from '../common/pacific-date';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolYearLookup } from '../school-year/school-year.lookup';
import type { CreateManualTransactionDto } from './dto/manual-transaction.dto';

export interface ManualTransactionView {
  id: number;
  studentId: number | null;
  studentName: string | null;
  transactionById: number | null;
  transactionByName: string | null;
  recordedById: number | null;
  transactionType: string | null;
  transactionDate: string | null;
  paymentMethod: string | null;
  checkNumber: string | null;
  amountInCents: number;
  /** Negative for refunds and withdrawals. */
  signedAmountInCents: number;
  note: string | null;
  createdAt: string | null;
}

type Row = ManualTransaction & { student: Person | null; transactionBy: Person | null };
const NEGATIVE_TYPES = ['Other Refund', 'Withdrawal'];
const nameOf = (p: Person | null): string | null => (p ? [p.englishFirstName, p.englishLastName].filter(Boolean).join(' ') || p.chineseName : null);

export function toView(r: Row): ManualTransactionView {
  return {
    id: r.id,
    studentId: r.studentId,
    studentName: nameOf(r.student),
    transactionById: r.transactionById,
    transactionByName: nameOf(r.transactionBy),
    recordedById: r.recordedById,
    transactionType: r.transactionType,
    transactionDate: r.transactionDate ? fromDbDate(r.transactionDate) : null,
    paymentMethod: r.paymentMethod,
    checkNumber: r.checkNumber,
    amountInCents: r.amountInCents,
    signedAmountInCents: NEGATIVE_TYPES.includes(r.transactionType ?? '') ? -r.amountInCents : r.amountInCents,
    note: r.note,
    createdAt: r.createdAt ? r.createdAt.toISOString() : null,
  };
}

const include = { student: true, transactionBy: true } as const;
const notFound = (what: string): AppError => new AppError(404, 'NOT_FOUND', `${what} not found`);

/** Cash, check and other transactions entered by hand by the accounting officer (append-only). */
@Injectable()
export class ManualTransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly lookup: SchoolYearLookup,
  ) {}

  async create(user: AuthUser, dto: CreateManualTransactionDto): Promise<ManualTransactionView> {
    const errors: Record<string, string> = {};
    let date;
    try {
      date = pacificDate(dto.transactionDate);
    } catch {
      errors.transactionDate = 'INVALID';
    }
    const checkNumber = dto.checkNumber?.trim() || null;
    if (dto.paymentMethod === 'Check' && checkNumber === null) errors.checkNumber = 'REQUIRED';
    if (Object.keys(errors).length > 0 || !date) throw new AppError(422, 'VALIDATION_ERROR', 'Validation failed', errors);

    if (!(await this.prisma.person.findUnique({ where: { id: dto.studentId }, select: { id: true } }))) throw notFound('Student');
    if (!(await this.prisma.person.findUnique({ where: { id: dto.transactionById }, select: { id: true } }))) throw notFound('Person');

    const now = this.clock.now();
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.manualTransaction.create({
        data: {
          recordedById: user.personId,
          studentId: dto.studentId,
          transactionById: dto.transactionById,
          amountInCents: dto.amountInCents,
          transactionType: dto.transactionType,
          transactionDate: toDbDate(date),
          paymentMethod: dto.paymentMethod,
          checkNumber: dto.paymentMethod === 'Check' ? checkNumber : null,
          note: dto.note?.trim() || null,
          createdAt: now,
          updatedAt: now,
        },
        include,
      });
      await this.audit.record(
        { action: 'payments.manual_recorded', actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'manual_transaction', targetId: created.id, meta: { studentId: dto.studentId, transactionType: dto.transactionType, amountInCents: dto.amountInCents } },
        tx,
      );
      return created;
    });
    return toView(row);
  }

  async get(id: number): Promise<ManualTransactionView> {
    const row = await this.prisma.manualTransaction.findUnique({ where: { id }, include });
    if (!row) throw notFound('Transaction');
    return toView(row);
  }

  /** Newer than the early-registration start of the school year before the current one (when there is one). */
  async list(): Promise<ManualTransactionView[]> {
    const current = await this.lookup.current();
    const previous = current?.previousSchoolYearId ? await this.prisma.schoolYear.findUnique({ where: { id: current.previousSchoolYearId }, select: { earlyRegistrationStartDate: true } }) : null;
    const since = previous?.earlyRegistrationStartDate ?? null;
    const rows = await this.prisma.manualTransaction.findMany({ where: since ? { updatedAt: { gt: since } } : {}, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], include });
    return rows.map(toView);
  }
}
