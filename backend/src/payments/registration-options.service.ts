import { Injectable } from '@nestjs/common';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { comparePacific } from '../common/pacific-date';
import { DEFAULT_MAX_SIZE } from '../curriculum/school-class.rules';
import { FeeContextService } from '../fees/fee-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { fromDbDate } from '../common/pacific-date';
import type { RegistrationOptionsView, StudentOption, StudentRef } from './dto/views';

const ELECTIVE = 'ELECTIVE';
const EC = 'EC';
const AP_GRADES = ['9', '10', '11'];
const AP_ELECTIVE = 'Chinese AP';

interface ActiveClass {
  id: number;
  englishName: string | null;
  chineseName: string | null;
  schoolClassType: string | null;
  gradeId: number | null;
  maxSize: number;
  minAge: number | null;
  maxAge: number | null;
}

const className = (c: ActiveClass): string => `${c.chineseName ?? ''}(${c.englishName ?? ''})`;
const allowsAge = (c: ActiveClass, age: number): boolean => !((c.minAge ?? 0) > 0 && age < (c.minAge as number)) && !((c.maxAge ?? 0) > 0 && age > (c.maxAge as number));

/**
 * What a parent may choose when registering (old Student::RegistrationController#display_options): the suggested
 * grade, the class types of that grade with their fullness, and the electives still open. The checkout (Task 5)
 * validates the parent's submission against the same result, so the server never trusts the form.
 */
@Injectable()
export class RegistrationOptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly feeContext: FeeContextService,
  ) {}

  async options(payerPersonId: number | null, schoolYearId: number): Promise<RegistrationOptionsView> {
    const year = await this.prisma.schoolYear.findUnique({ where: { id: schoolYearId } });
    if (!year) throw new AppError(404, 'SCHOOL_YEAR_NOT_FOUND', 'School year not found');
    const today = this.clock.today();
    const open =
      year.earlyRegistrationStartDate !== null &&
      year.registrationEndDate !== null &&
      comparePacific(today, fromDbDate(year.earlyRegistrationStartDate)) >= 0 &&
      comparePacific(today, fromDbDate(year.registrationEndDate)) <= 0;
    if (!open) throw new AppError(422, 'REGISTRATION_CLOSED', 'Registration is not open for this school year');

    const family = payerPersonId === null ? null : await this.feeContext.loadFamily(payerPersonId, schoolYearId);
    const studentIds = family?.studentIds ?? [];
    const registeredIds = new Set(family?.registeredStudentIds ?? []);
    const people = await this.prisma.person.findMany({ where: { id: { in: studentIds } }, orderBy: { id: 'asc' } });
    const ref = (p: (typeof people)[number]): StudentRef => ({
      studentId: p.id,
      englishName: [p.englishFirstName, p.englishLastName].filter(Boolean).join(' ') || null,
      chineseName: p.chineseName,
    });

    const grades = await this.prisma.grade.findMany();
    const gradeById = new Map(grades.map((g) => [g.id, g]));
    const previousOf = new Map<number, number>();
    for (const g of grades) if (g.nextGrade !== null) previousOf.set(g.nextGrade, g.id);
    const preschool = grades.find((g) => g.shortName === 'Pre');

    const flags = await this.prisma.schoolClassActiveFlag.findMany({
      where: { schoolYearId, active: true, schoolClass: { isNot: null } },
      select: { schoolClass: true },
    });
    const active: ActiveClass[] = flags.flatMap((f) =>
      f.schoolClass ? [{ ...f.schoolClass, maxSize: f.schoolClass.maxSize ?? DEFAULT_MAX_SIZE }] : [],
    );
    const gradeClasses = (gradeId: number): ActiveClass[] => active.filter((c) => c.gradeId === gradeId && c.schoolClassType !== ELECTIVE);
    const hasActiveClass = (gradeId: number): boolean => active.some((c) => c.gradeId === gradeId);
    const ecAvailableAnywhere = active.some((c) => c.schoolClassType === EC);

    const assignments = await this.prisma.studentClassAssignment.findMany({
      where: { schoolYearId },
      select: { studentId: true, gradeId: true, schoolClassId: true, electiveClassId: true },
    });
    const preferences = await this.prisma.registrationPreference.findMany({ where: { schoolYearId }, select: { studentId: true, schoolClassType: true } });
    const preferredType = new Map(preferences.map((p) => [p.studentId, p.schoolClassType]));
    const count = <T>(items: T[], pred: (t: T) => boolean): number => items.filter(pred).length;

    const previousAssignments = year.previousSchoolYearId
      ? await this.prisma.studentClassAssignment.findMany({
          where: { schoolYearId: year.previousSchoolYearId, studentId: { in: studentIds } },
          select: { studentId: true, gradeId: true, schoolClass: { select: { schoolClassType: true } } },
        })
      : [];
    const previousByStudent = new Map(previousAssignments.map((a) => [a.studentId, a]));

    const startYear = Number((year.startDate ? fromDbDate(year.startDate) : today).slice(0, 4));
    const schoolAge = (birthYear: number | null, birthMonth: number | null): number | null => {
      if (birthYear === null || birthMonth === null) return null;
      const age = startYear - birthYear;
      return year.ageCutoffMonth !== null && year.ageCutoffMonth <= birthMonth ? age - 1 : age;
    };

    const students: StudentOption[] = [];
    const registered: StudentRef[] = [];
    for (const p of people) {
      if (registeredIds.has(p.id)) {
        registered.push(ref(p));
        continue;
      }
      const age = schoolAge(p.birthYear, p.birthMonth);
      const previous = previousByStudent.get(p.id);
      let gradeId: number | null = null;
      if (previous?.gradeId != null) {
        gradeId = gradeById.get(previous.gradeId)?.nextGrade ?? null;
      } else if (age !== null && age >= 4 && preschool) {
        gradeId = preschool.id;
        for (let i = 4; i < age && gradeId !== null; i++) gradeId = gradeById.get(gradeId)?.nextGrade ?? null;
      }
      while (gradeId !== null && !hasActiveClass(gradeId)) gradeId = previousOf.get(gradeId) ?? null; // snap down
      if (gradeId === null) continue;
      const grade = gradeById.get(gradeId);
      if (!grade) continue;

      const classes = gradeClasses(gradeId);
      let types = [...new Set(classes.map((c) => c.schoolClassType).filter((t): t is string => t !== null))].sort();
      if (types.includes(EC)) types = [...types.filter((t) => t !== EC), EC];
      else if (ecAvailableAnywhere) types.push(EC);
      if (previous?.schoolClass?.schoolClassType?.startsWith(EC)) types = types.includes(EC) ? [EC] : [];
      else if (types.length > 1 && grade.shortName === 'K' && (age === null || age < 5 || age > 8)) types = types.filter((t) => t !== EC);

      const capacityOf = (type: string): number => classes.filter((c) => c.schoolClassType === type).reduce((n, c) => n + c.maxSize, 0);
      const full = (type: string): boolean => {
        if (type === EC) return false; // EC is not tied to a grade, so it never reports full (legacy)
        const ids = new Set(classes.filter((c) => c.schoolClassType === type).map((c) => c.id));
        const assigned = count(assignments, (a) => a.schoolClassId !== null && ids.has(a.schoolClassId));
        const unassigned = count(assignments, (a) => a.gradeId === gradeId && a.schoolClassId === null && preferredType.get(a.studentId) === type);
        return assigned + unassigned >= capacityOf(type);
      };

      const isAp = AP_GRADES.includes(grade.shortName ?? '');
      const electiveClasses = active
        .filter((c) => c.schoolClassType === ELECTIVE)
        .filter((c) => (isAp ? c.englishName === AP_ELECTIVE : c.englishName !== AP_ELECTIVE))
        .filter((c) => age === null || allowsAge(c, age))
        .filter((c) => count(assignments, (a) => a.electiveClassId === c.id) < c.maxSize)
        .map((c) => ({ id: c.id, name: className(c) }));

      students.push({
        ...ref(p),
        suggestedGradeId: gradeId,
        suggestedGradeName: `${grade.chineseName ?? ''}(${grade.englishName ?? ''})`,
        previousGradeId: previous?.gradeId ?? null,
        gradeFull: count(assignments, (a) => a.gradeId === gradeId) >= classes.reduce((n, c) => n + c.maxSize, 0),
        classTypes: types.map((type) => ({ type, full: full(type) })),
        electiveClasses,
      });
    }
    return { schoolYear: { id: year.id, name: year.name }, registered, students };
  }
}
