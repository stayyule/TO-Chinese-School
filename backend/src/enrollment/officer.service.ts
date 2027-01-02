import { Injectable } from '@nestjs/common';
import type { Prisma, SchoolClass } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/session.guard';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { comparePacific, fromDbDate } from '../common/pacific-date';
import { DEFAULT_MAX_SIZE } from '../curriculum/school-class.rules';
import { PrismaService } from '../prisma/prisma.service';
import { AssignmentService } from './assignment.service';
import type { AdjustAssignmentDto } from './dto/assignment-input.dto';

const EC = 'EC';
const ELECTIVE = 'ELECTIVE';

export interface ClassCountsView {
  grades: { gradeId: number; name: string; count: number; classes: { classId: number; name: string; count: number }[] }[];
  electives: { classId: number; name: string; count: number }[];
  /** Everyday Chinese (EC) classes belong to no grade. */
  everyday: { classId: number; name: string; count: number }[];
  unassigned: number;
}
export type UnassignedReason = 'NEEDS_OFFICER' | 'FULL' | 'NO_CLASS';
export interface UnassignedView {
  studentId: number;
  englishName: string;
  chineseName: string | null;
  gradeId: number | null;
  preferredType: string | null;
  reason: UnassignedReason;
}
export interface AdjustedView {
  studentId: number;
  gradeId: number | null;
  schoolClassId: number | null;
  electiveClassId: number | null;
  warning: 'OVER_CAPACITY' | null;
}

const className = (c: { chineseName: string | null; englishName: string | null }): string => `${c.chineseName ?? ''}(${c.englishName ?? ''})`;
const invalid = (msg: string): AppError => new AppError(422, 'VALIDATION_ERROR', 'Validation failed', [msg]);
const notFound = (what: string): AppError => new AppError(404, 'NOT_FOUND', `${what} not found`);

/** Registration officer tools (old Registration::StudentClassAssignments and the auto assignment switch). */
@Injectable()
export class OfficerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly assignments: AssignmentService,
  ) {}

  private async year(schoolYearId: number) {
    const y = await this.prisma.schoolYear.findUnique({ where: { id: schoolYearId } });
    if (!y) throw notFound('School year');
    return y;
  }

  private async activeClasses(db: Prisma.TransactionClient | PrismaService, schoolYearId: number): Promise<SchoolClass[]> {
    const flags = await db.schoolClassActiveFlag.findMany({ where: { schoolYearId, active: true }, select: { schoolClass: true } });
    return flags.flatMap((f) => (f.schoolClass ? [f.schoolClass] : [])).sort((a, b) => a.id - b.id);
  }

  async classCounts(schoolYearId: number): Promise<ClassCountsView> {
    await this.year(schoolYearId);
    const [rows, classes, grades, unassigned] = await Promise.all([
      this.prisma.studentClassAssignment.findMany({ where: { schoolYearId }, select: { gradeId: true, schoolClassId: true, electiveClassId: true } }),
      this.activeClasses(this.prisma, schoolYearId),
      this.prisma.grade.findMany({ orderBy: { id: 'asc' } }),
      this.unassigned(schoolYearId),
    ]);
    const inClass = (id: number): number => rows.filter((r) => r.schoolClassId === id).length;
    return {
      grades: grades
        .map((g) => ({
          gradeId: g.id,
          name: className(g),
          count: rows.filter((r) => r.gradeId === g.id).length,
          classes: classes.filter((c) => c.gradeId === g.id).map((c) => ({ classId: c.id, name: className(c), count: inClass(c.id) })),
        }))
        .filter((g) => g.count > 0 || g.classes.length > 0),
      electives: classes.filter((c) => c.schoolClassType === ELECTIVE).map((c) => ({ classId: c.id, name: className(c), count: rows.filter((r) => r.electiveClassId === c.id).length })),
      everyday: classes.filter((c) => c.schoolClassType === EC).map((c) => ({ classId: c.id, name: className(c), count: inClass(c.id) })),
      unassigned: unassigned.length,
    };
  }

  /** Registered students without a class in the year, each with the reason the rules did not place them. */
  async unassigned(schoolYearId: number): Promise<UnassignedView[]> {
    await this.year(schoolYearId);
    const flags = await this.prisma.studentStatusFlag.findMany({ where: { schoolYearId, registered: true }, select: { studentId: true } });
    const ids = [...new Set(flags.flatMap((f) => (f.studentId === null ? [] : [f.studentId])))];
    if (ids.length === 0) return [];
    const [assignments, prefs, people, classes, heads] = await Promise.all([
      this.prisma.studentClassAssignment.findMany({ where: { schoolYearId, studentId: { in: ids } }, orderBy: { id: 'asc' } }),
      this.prisma.registrationPreference.findMany({ where: { schoolYearId, studentId: { in: ids } }, orderBy: { id: 'asc' } }),
      this.prisma.person.findMany({ where: { id: { in: ids } }, select: { id: true, englishFirstName: true, englishLastName: true, chineseName: true } }),
      this.activeClasses(this.prisma, schoolYearId),
      this.prisma.studentClassAssignment.groupBy({ by: ['schoolClassId'], where: { schoolYearId, schoolClassId: { not: null } }, _count: { _all: true } }),
    ]);
    const headCount = new Map(heads.map((h) => [h.schoolClassId, h._count._all]));
    const out: UnassignedView[] = [];
    for (const p of people) {
      const own = assignments.filter((a) => a.studentId === p.id);
      if (own.some((a) => a.schoolClassId !== null)) continue;
      const pref = prefs.find((x) => x.studentId === p.id);
      const gradeId = own[0]?.gradeId ?? pref?.gradeId ?? null;
      const type = pref?.schoolClassType ?? null;
      let reason: UnassignedReason = 'NEEDS_OFFICER';
      if (type !== EC) {
        const matching = classes.filter((c) => c.gradeId === gradeId && c.schoolClassType === type);
        if (matching.length === 0) reason = 'NO_CLASS';
        else if (matching.length === 1) {
          if ((headCount.get(matching[0].id) ?? 0) >= (matching[0].maxSize ?? DEFAULT_MAX_SIZE)) reason = 'FULL';
        }
      }
      out.push({ studentId: p.id, englishName: `${p.englishFirstName ?? ''} ${p.englishLastName ?? ''}`.trim(), chineseName: p.chineseName, gradeId, preferredType: type, reason });
    }
    return out.sort((a, b) => a.studentId - b.studentId);
  }

  async adjust(user: AuthUser, studentId: number, dto: AdjustAssignmentDto): Promise<AdjustedView> {
    await this.year(dto.schoolYearId);
    const student = await this.prisma.person.findUnique({ where: { id: studentId }, select: { id: true } });
    if (!student) throw notFound('Student');
    if (dto.gradeId === null) return this.unassign(user, studentId, dto);
    const gradeId = dto.gradeId;
    const grade = await this.prisma.grade.findUnique({ where: { id: gradeId }, select: { id: true } });
    if (!grade) throw invalid('gradeId is unknown');
    const schoolClassId = dto.schoolClassId ?? null;
    const requestedElective = dto.electiveClassId ?? null; // undefined (absent) means "leave the elective as it is"
    const active = await this.activeClasses(this.prisma, dto.schoolYearId);
    const cls = schoolClassId === null ? null : active.find((c) => c.id === schoolClassId);
    if (schoolClassId !== null) {
      if (!cls) throw invalid('schoolClassId is not an active class of the school year');
      if (cls.schoolClassType !== EC && cls.gradeId !== gradeId) throw invalid('schoolClassId is not a class of that grade');
    }
    if (requestedElective !== null && active.find((c) => c.id === requestedElective)?.schoolClassType !== ELECTIVE) throw invalid('electiveClassId is not an active elective class');

    return this.prisma.$transaction(async (tx) => {
      const now = this.clock.now();
      const existing = await tx.studentClassAssignment.findFirst({ where: { studentId, schoolYearId: dto.schoolYearId }, orderBy: { id: 'asc' } });
      const electiveClassId = dto.electiveClassId === undefined ? (existing?.electiveClassId ?? null) : requestedElective;
      const data = { gradeId, schoolClassId, electiveClassId, updatedAt: now };
      if (existing) await tx.studentClassAssignment.update({ where: { id: existing.id }, data });
      else await tx.studentClassAssignment.create({ data: { ...data, studentId, schoolYearId: dto.schoolYearId, createdAt: now } });
      let warning: AdjustedView['warning'] = null;
      if (cls) {
        const others = await tx.studentClassAssignment.count({ where: { schoolClassId: cls.id, schoolYearId: dto.schoolYearId, studentId: { not: studentId } } });
        if (others >= (cls.maxSize ?? DEFAULT_MAX_SIZE)) warning = 'OVER_CAPACITY';
      }
      await this.audit.record(
        {
          action: 'enrollment.adjusted',
          actorUserId: user.id,
          actorUsername: user.username ?? undefined,
          targetType: 'student',
          targetId: studentId,
          meta: { schoolYearId: dto.schoolYearId, before: existing ? { gradeId: existing.gradeId, schoolClassId: existing.schoolClassId, electiveClassId: existing.electiveClassId } : null, after: { gradeId, schoolClassId, electiveClassId }, warning },
        },
        tx,
      );
      return { studentId, gradeId, schoolClassId, electiveClassId, warning };
    });
  }

  /** "No grade" removes the year's assignment (legacy). */
  private async unassign(user: AuthUser, studentId: number, dto: AdjustAssignmentDto): Promise<AdjustedView> {
    if (dto.schoolClassId != null || dto.electiveClassId != null) throw invalid('A class needs a grade');
    await this.prisma.$transaction(async (tx) => {
      const key = { studentId, schoolYearId: dto.schoolYearId };
      const before = await tx.studentClassAssignment.findFirst({ where: key, orderBy: { id: 'asc' }, select: { gradeId: true, schoolClassId: true, electiveClassId: true } });
      await tx.studentClassAssignment.deleteMany({ where: key });
      await this.audit.record({ action: 'enrollment.adjusted', actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'student', targetId: studentId, meta: { schoolYearId: dto.schoolYearId, before, after: null } }, tx);
    });
    return { studentId, gradeId: null, schoolClassId: null, electiveClassId: null, warning: null };
  }

  /**
   * Places the unassigned students by their preferences when the school year allows it. Siblings of one family that want the
   * same grade and class type go to one class when it has room for all of them; everyone else goes to the emptiest class.
   * EC, unmatched preferences and full classes are left for the officer.
   */
  async autoAssign(user: AuthUser, schoolYearId: number): Promise<{ assigned: number; left: number }> {
    const year = await this.year(schoolYearId);
    if (!year.autoClassAssignment) throw new AppError(409, 'AUTO_ASSIGN_DISABLED', 'Automatic class assignment is not enabled for this school year');
    const queue = await this.unassigned(schoolYearId);
    const started = year.startDate !== null && comparePacific(this.clock.today(), fromDbDate(year.startDate)) >= 0;

    const candidates = queue.filter((s) => s.gradeId !== null && s.preferredType !== null && s.preferredType !== EC);
    const links = await this.prisma.familyChild.findMany({ where: { childId: { in: candidates.map((c) => c.studentId) } }, orderBy: { familyId: 'asc' } });
    const familyOf = new Map<number, number>();
    for (const l of links) if (!familyOf.has(l.childId)) familyOf.set(l.childId, l.familyId);
    const groups = new Map<string, UnassignedView[]>();
    for (const s of candidates) {
      const fam = familyOf.get(s.studentId);
      const key = fam === undefined ? `s${s.studentId}` : `f${fam}/${s.gradeId}/${s.preferredType}`;
      groups.set(key, [...(groups.get(key) ?? []), s]);
    }
    const ordered = [...groups.values()].sort((a, b) => b.length - a.length || a[0].studentId - b[0].studentId);

    const assigned = await this.prisma.$transaction(async (tx) => {
      await this.assignments.lockYear(tx, schoolYearId);
      const classes = await this.activeClasses(tx, schoolYearId);
      const genders = new Map((await tx.person.findMany({ where: { id: { in: candidates.map((c) => c.studentId) } }, select: { id: true, gender: true } })).map((p) => [p.id, p.gender]));
      const now = this.clock.now();
      let n = 0;
      const place = async (members: UnassignedView[]): Promise<boolean> => {
        const first = members[0];
        const pool = classes.filter((c) => c.gradeId === first.gradeId && c.schoolClassType === first.preferredType);
        const roomy: SchoolClass[] = [];
        for (const c of pool) if ((await this.assignments.headCount(tx, c.id, schoolYearId)) + members.length <= (c.maxSize ?? DEFAULT_MAX_SIZE)) roomy.push(c);
        if (roomy.length === 0) return false;
        const picked = roomy.length === 1 ? roomy[0] : await this.assignments.pickLowestHeadCount(tx, roomy, schoolYearId, genders.get(first.studentId) ?? null, started);
        for (const m of members) {
          const existing = await tx.studentClassAssignment.findFirst({ where: { studentId: m.studentId, schoolYearId }, orderBy: { id: 'asc' } });
          const data = { gradeId: m.gradeId, schoolClassId: picked.id, updatedAt: now };
          if (existing) await tx.studentClassAssignment.update({ where: { id: existing.id }, data });
          else await tx.studentClassAssignment.create({ data: { ...data, studentId: m.studentId, schoolYearId, createdAt: now } });
          n += 1;
        }
        return true;
      };
      for (const members of ordered) {
        if (await place(members)) continue;
        if (members.length > 1) for (const m of members) await place([m]); // no class has room for them all: split
      }
      await this.audit.record({ action: 'enrollment.auto_assigned', actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'school_year', targetId: schoolYearId, meta: { assigned: n, left: queue.length - n } }, tx);
      return n;
    }, { timeout: 60_000 }); // a whole queue in one transaction: well past the 5 s default
    return { assigned, left: queue.length - assigned };
  }
}
