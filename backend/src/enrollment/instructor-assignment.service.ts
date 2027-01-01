import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { RoleDerivationService } from '../access/role-derivation.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/session.guard';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { PacificDate, comparePacific, fromDbDate, pacificDate, toDbDate } from '../common/pacific-date';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolYearLookup } from '../school-year/school-year.lookup';
import type { InstructorAssignmentDto } from './dto/instructor-assignment.dto';

export interface InstructorAssignmentView {
  id: number;
  schoolYearId: number | null;
  schoolYearName: string | null;
  schoolClassId: number | null;
  className: string | null;
  role: string | null;
  startDate: string | null;
  endDate: string | null;
  /** Only assignments of the current and future years can be changed. */
  editable: boolean;
}

export interface InstructorAssignmentsView {
  assignments: InstructorAssignmentView[];
  /** The choices for a new or changed assignment. */
  years: Array<{ id: number; name: string | null; startDate: string | null; endDate: string | null; classes: Array<{ id: number; name: string }> }>;
}

const className = (c: { chineseName: string | null; englishName: string | null }): string => `${c.chineseName ?? ''}(${c.englishName ?? ''})`;
const invalid = (msg: string): AppError => new AppError(422, 'VALIDATION_ERROR', 'Validation failed', [msg]);
const notFound = (what: string): AppError => new AppError(404, 'NOT_FOUND', `${what} not found`);

/** Teachers, room parents and assistants of a class (old Registration::InstructorAssignmentsController). */
@Injectable()
export class InstructorAssignmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly schoolYears: SchoolYearLookup,
    private readonly roles: RoleDerivationService,
  ) {}

  async list(personId: number): Promise<InstructorAssignmentsView> {
    await this.person(personId);
    const [rows, years] = await Promise.all([
      this.prisma.instructorAssignment.findMany({
        where: { instructorId: personId },
        include: { schoolYear: true, schoolClass: true },
        orderBy: [{ startDate: 'desc' }, { id: 'desc' }],
      }),
      this.schoolYears.currentAndFuture(),
    ]);
    const open = new Set(years.map((y) => y.id));
    const flags = await this.prisma.schoolClassActiveFlag.findMany({
      where: { schoolYearId: { in: [...open] }, active: true },
      include: { schoolClass: true },
      orderBy: { schoolClassId: 'asc' },
    });
    return {
      assignments: rows.map((r) => ({
        id: r.id,
        schoolYearId: r.schoolYearId,
        schoolYearName: r.schoolYear?.name ?? null,
        schoolClassId: r.schoolClassId,
        className: r.schoolClass ? className(r.schoolClass) : null,
        role: r.role,
        startDate: r.startDate ? fromDbDate(r.startDate) : null,
        endDate: r.endDate ? fromDbDate(r.endDate) : null,
        editable: r.schoolYearId !== null && open.has(r.schoolYearId),
      })),
      years: years.map((y) => ({
        id: y.id,
        name: y.name,
        startDate: y.startDate,
        endDate: y.endDate,
        classes: flags.flatMap((f) => (f.schoolYearId === y.id && f.schoolClass ? [{ id: f.schoolClass.id, name: className(f.schoolClass) }] : [])),
      })),
    };
  }

  async create(user: AuthUser, personId: number, dto: InstructorAssignmentDto): Promise<InstructorAssignmentsView> {
    await this.person(personId);
    const dates = await this.check(dto);
    await this.prisma.$transaction(async (tx) => {
      await this.assertFree(tx, dto, dates, null);
      const now = this.clock.now();
      const row = await tx.instructorAssignment.create({ data: { ...this.data(dto, dates), instructorId: personId, createdAt: now, updatedAt: now } });
      await this.deriveRoles(tx, personId);
      await this.record(tx, user, 'instructor_assignments.created', row.id, { personId, ...dto });
    });
    return this.list(personId);
  }

  async update(user: AuthUser, id: number, dto: InstructorAssignmentDto): Promise<InstructorAssignmentsView> {
    const existing = await this.editable(id);
    const dates = await this.check(dto);
    await this.prisma.$transaction(async (tx) => {
      await this.assertFree(tx, dto, dates, id);
      await tx.instructorAssignment.update({ where: { id }, data: { ...this.data(dto, dates), updatedAt: this.clock.now() } });
      await this.deriveRoles(tx, existing.instructorId);
      await this.record(tx, user, 'instructor_assignments.updated', id, { personId: existing.instructorId, ...dto });
    });
    return this.list(existing.instructorId);
  }

  async remove(user: AuthUser, id: number): Promise<InstructorAssignmentsView> {
    const existing = await this.editable(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.instructorAssignment.delete({ where: { id } });
      await this.deriveRoles(tx, existing.instructorId);
      await this.record(tx, user, 'instructor_assignments.deleted', id, { personId: existing.instructorId, schoolYearId: existing.schoolYearId, schoolClassId: existing.schoolClassId, role: existing.role });
    });
    return this.list(existing.instructorId);
  }

  private async person(personId: number): Promise<void> {
    if (!(await this.prisma.person.findUnique({ where: { id: personId }, select: { id: true } }))) throw notFound('Person');
  }

  private async editable(id: number) {
    const row = await this.prisma.instructorAssignment.findUnique({ where: { id } });
    if (!row || row.instructorId === null) throw notFound('Instructor assignment');
    const years = await this.schoolYears.currentAndFuture();
    if (!years.some((y) => y.id === row.schoolYearId)) throw invalid('Assignments of past school years cannot be changed');
    return { ...row, instructorId: row.instructorId };
  }

  private async check(dto: InstructorAssignmentDto): Promise<{ start: PacificDate; end: PacificDate }> {
    let start: PacificDate;
    let end: PacificDate;
    try {
      [start, end] = [pacificDate(dto.startDate), pacificDate(dto.endDate)];
    } catch {
      throw invalid('startDate and endDate must be dates');
    }
    if (comparePacific(start, end) > 0) throw invalid('startDate must not be after endDate');
    if (!(await this.schoolYears.currentAndFuture()).some((y) => y.id === dto.schoolYearId)) throw invalid('schoolYearId is not a current or future school year');
    const active = await this.prisma.schoolClassActiveFlag.findFirst({ where: { schoolYearId: dto.schoolYearId, schoolClassId: dto.schoolClassId, active: true } });
    if (!active) throw invalid('schoolClassId is not an active class of the school year');
    return { start, end };
  }

  /** One person per (year, class, role) at a time. The class row is locked so two officers cannot both pass the check. */
  private async assertFree(tx: Prisma.TransactionClient, dto: InstructorAssignmentDto, dates: { start: PacificDate; end: PacificDate }, exceptId: number | null): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`instructor_assignment:${dto.schoolYearId}:${dto.schoolClassId}`}))`;
    const clash = await tx.instructorAssignment.findFirst({
      where: {
        schoolYearId: dto.schoolYearId, schoolClassId: dto.schoolClassId, role: dto.role,
        startDate: { lte: toDbDate(dates.end) }, endDate: { gte: toDbDate(dates.start) },
        ...(exceptId === null ? {} : { id: { not: exceptId } }),
      },
    });
    if (clash) throw new AppError(422, 'OVERLAP', 'Another person already holds this role in the class during part of that period');
  }

  private data(dto: InstructorAssignmentDto, dates: { start: PacificDate; end: PacificDate }) {
    return { schoolYearId: dto.schoolYearId, schoolClassId: dto.schoolClassId, role: dto.role, startDate: toDbDate(dates.start), endDate: toDbDate(dates.end) };
  }

  private async deriveRoles(tx: Prisma.TransactionClient, personId: number): Promise<void> {
    for (const u of await tx.user.findMany({ where: { personId }, select: { id: true } })) await this.roles.adjust(u.id, tx);
  }

  private async record(tx: Prisma.TransactionClient, user: AuthUser, action: string, targetId: number, meta: Record<string, string | number | null>): Promise<void> {
    await this.audit.record({ action, actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'instructor_assignment', targetId, meta }, tx);
  }
}
