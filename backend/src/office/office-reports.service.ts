import { Injectable } from '@nestjs/common';
import { AppError } from '../common/errors';
import { fromDbDate, pacificDateFromUtc } from '../common/pacific-date';
import { displayName } from '../payments/payment-mail';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolYearLookup } from '../school-year/school-year.lookup';

export interface StudentLink {
  studentId: number;
  name: string;
}
export interface IntegrityView {
  assignedNotRegistered: StudentLink[];
  registeredNotAssigned: StudentLink[];
  gradeWithoutClass: StudentLink[];
}
export interface SiblingRow extends StudentLink {
  parentOne: string | null;
  parentTwo: string | null;
  phone: string | null;
  email: string | null;
  grade: string | null;
  className: string | null;
}
export interface DaySummary {
  students: number;
  registrationFee: number;
  tuition: number;
  electiveClassFee: number;
  bookCharge: number;
  pva: number;
  ccca: number;
  total: number;
}
export interface DailySummaryView {
  days: Array<DaySummary & { date: string }>;
  totals: DaySummary;
}
export interface ActiveClassRow {
  id: number;
  name: string;
  location: string | null;
  roles: Record<string, Array<{ personId: number; name: string }>>;
}
export interface ActiveStudentRow extends StudentLink {
  chineseName: string | null;
  grade: string | null;
  className: string | null;
  electiveName: string | null;
}

const INSTRUCTORS = ['Primary Instructor', 'Secondary Instructor'];
const ROLES = [...INSTRUCTORS, 'Room Parent', 'Teaching Assistant'];
const zero = (): DaySummary => ({ students: 0, registrationFee: 0, tuition: 0, electiveClassFee: 0, bookCharge: 0, pva: 0, ccca: 0, total: 0 });
const className = (c: { chineseName: string | null; englishName: string | null }): string => `${c.chineseName ?? ''}(${c.englishName ?? ''})`;
const byName = <T extends { name: string }>(a: T, b: T): number => a.name.localeCompare(b.name);

/** Read-only lists for the office roles (old admin, registration, accounting and instruction report pages). */
@Injectable()
export class OfficeReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schoolYears: SchoolYearLookup,
  ) {}

  async staffAssignments(schoolYearId: number): Promise<Array<{ name: string; role: string | null; startDate: string | null; endDate: string | null }>> {
    await this.year(schoolYearId);
    const rows = await this.prisma.staffAssignment.findMany({ where: { schoolYearId }, include: { person: true }, orderBy: [{ role: 'asc' }, { id: 'asc' }] });
    return rows.map((r) => ({ name: displayName(r.person), role: r.role, startDate: r.startDate ? fromDbDate(r.startDate) : null, endDate: r.endDate ? fromDbDate(r.endDate) : null }));
  }

  /** Primary and secondary instructors of the active classes, with their registered children (two at most count). */
  async instructorDiscounts(): Promise<Array<{ className: string; instructorName: string; childOne: string | null; childTwo: string | null; discount: number }>> {
    const year = await this.schoolYears.current();
    if (!year) return [];
    const classes = await this.activeClassRows(year.id);
    const assignments = await this.prisma.instructorAssignment.findMany({
      where: { schoolYearId: year.id, role: { in: INSTRUCTORS }, schoolClassId: { in: classes.map((c) => c.id) }, instructorId: { not: null } },
      include: { instructor: true },
      orderBy: { id: 'asc' },
    });
    const out = [];
    for (const c of [...classes].sort((a, b) => (a.englishName ?? '').localeCompare(b.englishName ?? ''))) {
      for (const a of assignments.filter((x) => x.schoolClassId === c.id)) {
        const parentOf = { OR: [{ parentOneId: a.instructorId }, { parentTwoId: a.instructorId }] };
        const links = await this.prisma.familyChild.findMany({ where: { family: parentOf }, include: { child: true }, orderBy: { childId: 'asc' } });
        const registered = await this.registeredIds(year.id, links.map((l) => l.childId));
        const children = links.filter((l) => registered.has(l.childId)).map((l) => displayName(l.child));
        out.push({
          className: className(c),
          instructorName: a.instructor ? displayName(a.instructor) : '',
          childOne: children[0] ?? null,
          childTwo: children[1] ?? null,
          discount: Math.min(children.length, 2) * year.tuitionDiscountForInstructorInCents,
        });
      }
    }
    return out;
  }

  async integrity(): Promise<IntegrityView> {
    const year = await this.schoolYears.current();
    if (!year) return { assignedNotRegistered: [], registeredNotAssigned: [], gradeWithoutClass: [] };
    const assignments = await this.prisma.studentClassAssignment.findMany({ where: { schoolYearId: year.id, studentId: { not: null } }, include: { student: true }, orderBy: { studentId: 'asc' } });
    const flags = await this.prisma.studentStatusFlag.findMany({ where: { schoolYearId: year.id, registered: true, studentId: { not: null } }, include: { student: true }, orderBy: { studentId: 'asc' } });
    const registered = new Set(flags.map((f) => f.studentId));
    const assigned = new Set(assignments.map((a) => a.studentId));
    const link = (r: { studentId: number | null; student: Parameters<typeof displayName>[0] | null }): StudentLink => ({ studentId: r.studentId as number, name: r.student ? displayName(r.student) : '' });
    return {
      assignedNotRegistered: assignments.filter((a) => !registered.has(a.studentId)).map(link),
      registeredNotAssigned: flags.filter((f) => !assigned.has(f.studentId)).map(link),
      gradeWithoutClass: assignments.filter((a) => a.schoolClassId === null).map(link),
    };
  }

  /** Children of one family placed in the same grade this year. */
  async siblingsSameGrade(): Promise<SiblingRow[]> {
    const year = await this.schoolYears.current();
    if (!year) return [];
    const assignments = await this.prisma.studentClassAssignment.findMany({
      where: { schoolYearId: year.id, gradeId: { not: null }, studentId: { not: null } },
      include: { grade: true, schoolClass: true, student: true },
    });
    const links = await this.prisma.familyChild.findMany({
      where: { childId: { in: assignments.map((a) => a.studentId as number) } },
      include: { family: { include: { parentOne: true, parentTwo: true, address: true } } },
      orderBy: [{ familyId: 'asc' }, { childId: 'asc' }],
    });
    const groups = new Map<string, Array<{ link: (typeof links)[number]; a: (typeof assignments)[number] }>>();
    for (const link of links) {
      const a = assignments.find((x) => x.studentId === link.childId)!;
      const key = `${link.familyId}/${a.gradeId}`;
      groups.set(key, [...(groups.get(key) ?? []), { link, a }]);
    }
    return [...groups.values()]
      .filter((g) => g.length > 1)
      .flat()
      .map(({ link, a }) => ({
        studentId: link.childId,
        name: displayName(a.student!),
        parentOne: link.family.parentOne ? displayName(link.family.parentOne) : null,
        parentTwo: link.family.parentTwo ? displayName(link.family.parentTwo) : null,
        phone: link.family.address?.homePhone ?? null,
        email: link.family.address?.email ?? null,
        grade: a.grade?.shortName ?? null,
        className: a.schoolClass ? className(a.schoolClass) : null,
      }));
  }

  /**
   * Paid registration payments of the year by the Pacific day they were paid (rows from before `paid_at`: created). An
   * elective bought later counts on the day of that purchase; a refund (negative total) takes its students off the count.
   */
  async dailySummary(schoolYearId: number): Promise<DailySummaryView> {
    await this.year(schoolYearId);
    const payments = await this.prisma.registrationPayment.findMany({ where: { schoolYearId, paid: true }, include: { studentFeePayments: true } });
    const days = new Map<string, DaySummary>();
    const day = (at: Date | null): DaySummary => {
      const date = at ? pacificDateFromUtc(at) : '';
      let entry = days.get(date);
      if (!entry) days.set(date, (entry = zero()));
      return entry;
    };
    for (const p of payments) {
      const paidAt = p.paidAt ?? p.createdAt;
      const entry = day(paidAt);
      for (const f of p.studentFeePayments) {
        entry.registrationFee += f.registrationFeeInCents ?? 0;
        entry.tuition += f.tuitionInCents ?? 0;
        entry.bookCharge += f.bookChargeInCents ?? 0;
        const elective = f.electiveClassFeeInCents;
        if (elective && paidAt && f.updatedAt && pacificDateFromUtc(f.updatedAt) !== pacificDateFromUtc(paidAt)) {
          const later = day(f.updatedAt);
          later.electiveClassFee += elective;
          later.total += elective;
          entry.total -= elective;
        } else entry.electiveClassFee += elective;
      }
      const total = p.grandTotalInCents ?? 0;
      entry.total += total;
      entry.pva += p.pvaDueInCents ?? 0;
      entry.ccca += p.cccaDueInCents ?? 0;
      entry.students += (total < 0 ? -1 : 1) * p.studentFeePayments.length;
    }
    const totals = zero();
    const rows = [...days.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([date, d]) => {
      for (const k of Object.keys(totals) as Array<keyof DaySummary>) totals[k] += d[k];
      return { date, ...d };
    });
    return { days: rows, totals };
  }

  async activeClasses(schoolYearId: number): Promise<ActiveClassRow[]> {
    await this.year(schoolYearId);
    const classes = await this.activeClassRows(schoolYearId);
    const assignments = await this.prisma.instructorAssignment.findMany({
      where: { schoolYearId, schoolClassId: { in: classes.map((c) => c.id) }, instructorId: { not: null } },
      include: { instructor: true },
      orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    });
    return classes.map((c) => ({
      id: c.id,
      name: className(c),
      location: c.location,
      roles: Object.fromEntries(
        ROLES.map((role) => [role, assignments.filter((a) => a.schoolClassId === c.id && a.role === role).map((a) => ({ personId: a.instructorId as number, name: a.instructor ? displayName(a.instructor) : '' }))]),
      ),
    }));
  }

  /** Registered students of the current year, by name. */
  async activeStudents(): Promise<ActiveStudentRow[]> {
    const year = await this.schoolYears.current();
    if (!year) return [];
    const flags = await this.prisma.studentStatusFlag.findMany({ where: { schoolYearId: year.id, registered: true, studentId: { not: null } }, include: { student: true } });
    const assignments = await this.prisma.studentClassAssignment.findMany({ where: { schoolYearId: year.id }, include: { grade: true, schoolClass: true, electiveClass: true } });
    const rows = new Map<number, ActiveStudentRow>();
    for (const f of flags) {
      const a = assignments.find((x) => x.studentId === f.studentId);
      rows.set(f.studentId as number, {
        studentId: f.studentId as number,
        name: [f.student?.englishFirstName, f.student?.englishLastName].filter(Boolean).join(' '),
        chineseName: f.student?.chineseName ?? null,
        grade: a?.grade?.shortName ?? null,
        className: a?.schoolClass ? className(a.schoolClass) : null,
        electiveName: a?.electiveClass ? className(a.electiveClass) : null,
      });
    }
    return [...rows.values()].sort(byName);
  }

  private async activeClassRows(schoolYearId: number) {
    const flags = await this.prisma.schoolClassActiveFlag.findMany({ where: { schoolYearId, active: true }, include: { schoolClass: true }, orderBy: { schoolClassId: 'asc' } });
    return flags.flatMap((f) => (f.schoolClass ? [f.schoolClass] : []));
  }

  private async registeredIds(schoolYearId: number, studentIds: number[]): Promise<Set<number>> {
    const flags = await this.prisma.studentStatusFlag.findMany({ where: { schoolYearId, registered: true, studentId: { in: studentIds } }, select: { studentId: true } });
    return new Set(flags.map((f) => f.studentId as number));
  }

  private async year(schoolYearId: number): Promise<void> {
    if (!(await this.prisma.schoolYear.findUnique({ where: { id: schoolYearId }, select: { id: true } }))) throw new AppError(404, 'SCHOOL_YEAR_NOT_FOUND', 'School year not found');
  }
}
