import { Injectable } from '@nestjs/common';
import type { Person } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/session.guard';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { comparePacific, pacificDate } from '../common/pacific-date';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolYearLookup, type SchoolYearRow } from '../school-year/school-year.lookup';
import { ClassAccessService, TEACHER_ROLES, forbidden } from './class-access.service';
import type { FinalMarkDto } from './dto/instruction.dto';
import { InstructionService, classLabel } from './instruction.service';

export interface FinalMarkRow {
  studentId: number;
  chineseName: string | null;
  firstName: string | null;
  lastName: string | null;
  topThree: number | null;
  progressAward: boolean;
  spiritAward: boolean;
  attendanceAward: boolean;
  talentAward: boolean;
  totalScore: number | null;
}
export interface FinalMarksView {
  classId: number;
  className: string;
  schoolYearName: string | null;
  editable: boolean;
  students: FinalMarkRow[];
}
export interface PreviousMarksView {
  years: Array<{ id: number; name: string | null }>;
  students: Array<{ studentId: number; chineseName: string | null; firstName: string | null; lastName: string | null; scores: Array<number | null> }>;
}

const invalid = (message: string): AppError => new AppError(422, 'VALIDATION_ERROR', 'Validation failed', [message]);
const names = (p: Person) => ({ studentId: p.id, chineseName: p.chineseName, firstName: p.englishFirstName, lastName: p.englishLastName });
const sortKey = (p: { lastName: string | null; firstName: string | null }): string => `${p.lastName ?? ''} ${p.firstName ?? ''}`;

/** Year-end awards and total score, per student and class (old Instruction::SchoolClassesController). */
@Injectable()
export class FinalMarksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly schoolYears: SchoolYearLookup,
    private readonly access: ClassAccessService,
    private readonly instruction: InstructionService,
  ) {}

  async get(user: AuthUser, classId: number): Promise<FinalMarksView> {
    const { year, schoolClass, manage, teaches } = await this.open(classId, user);
    if (!manage && !teaches && !(await this.access.has(user, 'instruction.classes.read_all'))) throw forbidden();
    const students = await this.instruction.enrolled(year.id, classId, false);
    const marks = await this.prisma.studentFinalMark.findMany({ where: { schoolYearId: year.id, schoolClassId: classId }, orderBy: { id: 'asc' } });
    return {
      classId,
      className: classLabel(schoolClass),
      schoolYearName: year.name,
      editable: manage || (teaches && this.inWindow(year)),
      students: students
        .map((a) => {
          const m = marks.filter((x) => x.studentId === a.studentId).at(-1);
          return {
            ...names(a.student!),
            topThree: m?.topThree ?? null,
            progressAward: m?.progressAward ?? false,
            spiritAward: m?.spiritAward ?? false,
            attendanceAward: m?.attendanceAward ?? false,
            talentAward: m?.talentAward ?? false,
            totalScore: m?.totalScore ?? null,
          };
        })
        .sort((a, b) => sortKey(a).localeCompare(sortKey(b))),
    };
  }

  async save(user: AuthUser, classId: number, marks: FinalMarkDto[]): Promise<FinalMarksView> {
    const { year, manage, teaches } = await this.open(classId, user);
    if (!manage && !(teaches && this.inWindow(year))) throw forbidden();
    const enrolled = new Set((await this.instruction.enrolled(year.id, classId, false)).map((a) => a.studentId));
    const ids = marks.map((m) => m.studentId);
    if (new Set(ids).size !== ids.length) throw invalid('a student appears twice');
    if (ids.some((id) => !enrolled.has(id))) throw invalid('studentId is not a student of this class');

    await this.prisma.$transaction(async (tx) => {
      // The legacy table has no unique key: lock so two saves cannot both insert.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`final_marks:${year.id}:${classId}`}))`;
      const now = this.clock.now();
      const rows = await tx.studentFinalMark.findMany({ where: { schoolYearId: year.id, schoolClassId: classId }, orderBy: { id: 'asc' } });
      for (const m of marks) {
        const data = {
          topThree: m.topThree,
          progressAward: m.progressAward,
          spiritAward: m.spiritAward,
          attendanceAward: m.attendanceAward,
          talentAward: m.talentAward,
          totalScore: m.totalScore,
          updatedAt: now,
        };
        const row = rows.filter((x) => x.studentId === m.studentId).at(-1);
        if (row) await tx.studentFinalMark.update({ where: { id: row.id }, data });
        else await tx.studentFinalMark.create({ data: { ...data, schoolYearId: year.id, schoolClassId: classId, studentId: m.studentId, createdAt: now } });
      }
      await this.audit.record(
        { action: 'instruction.final_marks.saved', actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'school_class', targetId: classId, meta: { schoolYearId: year.id, students: marks.length } },
        tx,
      );
    });
    return this.get(user, classId);
  }

  /** Total scores of the four school years before the current one, newest first. */
  async previous(): Promise<PreviousMarksView> {
    const current = await this.schoolYears.current();
    if (!current) return { years: [], students: [] };
    const row = await this.prisma.schoolYear.findUniqueOrThrow({ where: { id: current.id } });
    const years = await this.prisma.schoolYear.findMany({
      where: { startDate: { lt: row.startDate ?? undefined }, id: { not: row.id } },
      orderBy: [{ startDate: 'desc' }, { id: 'desc' }],
      take: 4,
    });
    const marks = await this.prisma.studentFinalMark.findMany({ where: { schoolYearId: { in: years.map((y) => y.id) } }, include: { student: true }, orderBy: { id: 'asc' } });
    const students = new Map(marks.map((m) => [m.studentId, m.student]));
    return {
      years: years.map((y) => ({ id: y.id, name: y.name })),
      students: [...students.values()]
        .map((s) => ({ ...names(s), scores: years.map((y) => marks.filter((m) => m.studentId === s.id && m.schoolYearId === y.id).at(-1)?.totalScore ?? null) }))
        .sort((a, b) => sortKey(a).localeCompare(sortKey(b))),
    };
  }

  private async open(classId: number, user: AuthUser) {
    const { year, schoolClass } = await this.access.classOfCurrentYear(classId);
    if (schoolClass.schoolClassType === 'ELECTIVE') throw invalid('elective classes have no final marks');
    const manage = await this.access.has(user, 'instruction.marks.manage');
    const teaches = await this.access.isAssigned(user, year.id, classId, TEACHER_ROLES);
    return { year, schoolClass, manage, teaches };
  }

  /** May 1 of the year the school year ends, through its last day. */
  private inWindow(year: SchoolYearRow): boolean {
    if (!year.endDate) return false;
    const today = this.clock.today();
    return comparePacific(today, pacificDate(`${String(year.endDate).slice(0, 4)}-05-01`)) >= 0 && comparePacific(today, year.endDate) <= 0;
  }
}
