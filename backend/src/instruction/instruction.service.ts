import { Injectable } from '@nestjs/common';
import type { Person, Prisma } from '@prisma/client';
import { RoleDerivationService } from '../access/role-derivation.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/session.guard';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { addDays, comparePacific, fromDbDate, toDbDate } from '../common/pacific-date';
import { displayName } from '../payments/payment-mail';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolYearLookup } from '../school-year/school-year.lookup';
import { CLASS_VIEW_ROLES, ClassAccessService, TEACHER_ROLES, forbidden } from './class-access.service';

export interface ClassRef {
  id: number;
  name: string;
  location: string | null;
  elective: boolean;
}
export interface ClassStudent {
  studentId: number;
  chineseName: string | null;
  firstName: string | null;
  lastName: string | null;
  birthYear: number | null;
  birthMonth: number | null;
  gender: string | null;
  /** Short name of the student's own class; only in an elective class. */
  homeroom: string | null;
  parents: string[];
  email: string | null;
  phone: string | null;
}
export interface ClassStudentsView extends ClassRef {
  schoolYearName: string | null;
  teachers: string[];
  roomParent: string | null;
  students: ClassStudent[];
}
export interface PersonRef {
  personId: number;
  name: string;
}
export interface RoomParentView {
  current: PersonRef | null;
  candidates: PersonRef[];
}

const ROOM_PARENT = 'Room Parent';
export const classLabel = (c: { chineseName: string | null; englishName: string | null }): string => `${c.chineseName ?? ''}(${c.englishName ?? ''})`;
const ref = (c: { id: number; chineseName: string | null; englishName: string | null; location: string | null; schoolClassType: string | null }): ClassRef => ({
  id: c.id,
  name: classLabel(c),
  location: c.location,
  elective: c.schoolClassType === 'ELECTIVE',
});
const byStudentName = (a: Person | null, b: Person | null): number =>
  `${a?.englishLastName ?? ''} ${a?.englishFirstName ?? ''}`.localeCompare(`${b?.englishLastName ?? ''} ${b?.englishFirstName ?? ''}`);

@Injectable()
export class InstructionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly schoolYears: SchoolYearLookup,
    private readonly roles: RoleDerivationService,
    private readonly access: ClassAccessService,
  ) {}

  async myClasses(user: AuthUser): Promise<ClassRef[]> {
    const year = await this.schoolYears.current();
    if (!year || user.personId === null) return [];
    const mine = await this.access.assignments(user.personId, year.id, CLASS_VIEW_ROLES);
    const classes = await this.prisma.schoolClass.findMany({ where: { id: { in: mine.map((a) => a.schoolClassId as number) } }, orderBy: { englishName: 'asc' } });
    return classes.map(ref);
  }

  async students(user: AuthUser, classId: number): Promise<ClassStudentsView> {
    const { year, schoolClass } = await this.access.classOfCurrentYear(classId);
    if (!(await this.access.has(user, 'instruction.classes.read_all')) && !(await this.access.isAssigned(user, year.id, classId, CLASS_VIEW_ROLES))) throw forbidden();

    const view = ref(schoolClass);
    const assignments = await this.enrolled(year.id, classId, view.elective);
    const links = await this.prisma.familyChild.findMany({
      where: { childId: { in: assignments.map((a) => a.studentId as number) } },
      include: { family: { include: { parentOne: true, parentTwo: true, address: true } } },
      orderBy: { familyId: 'asc' },
    });
    const staff = await this.prisma.instructorAssignment.findMany({
      where: { schoolYearId: year.id, schoolClassId: classId, endDate: { gte: toDbDate(this.clock.today()) }, instructorId: { not: null } },
      include: { instructor: true },
      orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    });
    const named = (roles: string[]): string[] => staff.filter((s) => roles.includes(s.role ?? '')).map((s) => displayName(s.instructor!));
    return {
      ...view,
      schoolYearName: year.name,
      teachers: named(['Primary Instructor']),
      roomParent: named([ROOM_PARENT])[0] ?? null,
      students: assignments
        .sort((a, b) => byStudentName(a.student, b.student))
        .map((a) => {
          const s = a.student!;
          // A child can be in two families; the first one with the data wins.
          const families = links.filter((l) => l.childId === s.id).map((l) => l.family);
          const parents = families.flatMap((f) => [f.parentOne, f.parentTwo]).filter((p): p is Person => p !== null);
          return {
            studentId: s.id,
            chineseName: s.chineseName,
            firstName: s.englishFirstName,
            lastName: s.englishLastName,
            birthYear: s.birthYear,
            birthMonth: s.birthMonth,
            gender: s.gender,
            homeroom: view.elective ? (a.schoolClass?.shortName ?? a.schoolClass?.englishName ?? null) : null,
            parents: [...new Set(parents.map(displayName))],
            email: families.find((f) => f.address?.email)?.address?.email ?? null,
            phone: families.find((f) => f.address?.homePhone)?.address?.homePhone ?? null,
          };
        }),
    };
  }

  async roomParent(user: AuthUser, classId: number): Promise<RoomParentView> {
    const { year } = await this.assertMayChangeRoomParent(user, classId);
    const today = toDbDate(this.clock.today());
    const current = await this.prisma.instructorAssignment.findFirst({
      where: { schoolYearId: year.id, schoolClassId: classId, role: ROOM_PARENT, startDate: { lte: today }, endDate: { gte: today }, instructorId: { not: null } },
      include: { instructor: true },
      orderBy: { id: 'desc' },
    });
    return {
      current: current ? { personId: current.instructorId!, name: displayName(current.instructor!) } : null,
      candidates: await this.parentsOfClass(year.id, classId),
    };
  }

  /** The old assignment ends yesterday (or is removed if it had not run a day); the new one runs to the end of the year. */
  async changeRoomParent(user: AuthUser, classId: number, personId: number): Promise<RoomParentView> {
    const { year } = await this.assertMayChangeRoomParent(user, classId);
    if (!(await this.parentsOfClass(year.id, classId)).some((p) => p.personId === personId)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Validation failed', ['personId is not a parent of a student of this class']);
    }
    const today = this.clock.today();
    await this.prisma.$transaction(async (tx) => {
      // Same lock as the office's assignment screen.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`instructor_assignment:${year.id}:${classId}`}))`;
      const open = await tx.instructorAssignment.findMany({ where: { schoolYearId: year.id, schoolClassId: classId, role: ROOM_PARENT, endDate: { gte: toDbDate(today) } } });
      if (open.length === 1 && open[0].instructorId === personId && open[0].startDate && comparePacific(fromDbDate(open[0].startDate), today) <= 0) return;
      const now = this.clock.now();
      for (const a of open) {
        if (a.startDate && comparePacific(fromDbDate(a.startDate), today) < 0) {
          await tx.instructorAssignment.update({ where: { id: a.id }, data: { endDate: toDbDate(addDays(today, -1)), updatedAt: now } });
        } else await tx.instructorAssignment.delete({ where: { id: a.id } });
      }
      await tx.instructorAssignment.create({
        data: { schoolYearId: year.id, schoolClassId: classId, instructorId: personId, role: ROOM_PARENT, startDate: toDbDate(today), endDate: toDbDate(year.endDate ?? today), createdAt: now, updatedAt: now },
      });
      for (const id of new Set([personId, ...open.map((a) => a.instructorId)])) await this.deriveRoles(tx, id);
      await this.audit.record(
        { action: 'instruction.room_parent.changed', actorUserId: user.id, actorUsername: user.username ?? undefined, targetType: 'school_class', targetId: classId, meta: { schoolYearId: year.id, personId } },
        tx,
      );
    });
    return this.roomParent(user, classId);
  }

  /** Students of the class this year, by their own class or by the elective they take. */
  enrolled(schoolYearId: number, classId: number, elective: boolean) {
    return this.prisma.studentClassAssignment.findMany({
      where: { schoolYearId, studentId: { not: null }, ...(elective ? { electiveClassId: classId } : { schoolClassId: classId }) },
      include: { student: true, schoolClass: true },
    });
  }

  private async assertMayChangeRoomParent(user: AuthUser, classId: number) {
    const found = await this.access.classOfCurrentYear(classId);
    if (!(await this.access.has(user, 'instruction.marks.manage')) && !(await this.access.isAssigned(user, found.year.id, classId, TEACHER_ROLES))) throw forbidden();
    return found;
  }

  private async parentsOfClass(schoolYearId: number, classId: number): Promise<PersonRef[]> {
    const assignments = await this.prisma.studentClassAssignment.findMany({ where: { schoolYearId, schoolClassId: classId, studentId: { not: null } }, select: { studentId: true } });
    const links = await this.prisma.familyChild.findMany({
      where: { childId: { in: assignments.map((a) => a.studentId as number) } },
      include: { family: { include: { parentOne: true, parentTwo: true } } },
    });
    const parents = new Map(links.flatMap((l) => [l.family.parentOne, l.family.parentTwo]).filter((p): p is Person => p !== null).map((p) => [p.id, displayName(p)]));
    return [...parents].map(([personId, name]) => ({ personId, name })).sort((a, b) => a.name.localeCompare(b.name));
  }

  private async deriveRoles(tx: Prisma.TransactionClient, personId: number | null): Promise<void> {
    if (personId === null) return;
    for (const u of await tx.user.findMany({ where: { personId }, select: { id: true } })) await this.roles.adjust(u.id, tx);
  }
}
