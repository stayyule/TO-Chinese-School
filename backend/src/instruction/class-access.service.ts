import { Injectable } from '@nestjs/common';
import type { SchoolClass } from '@prisma/client';
import { PermissionsService } from '../access/permissions.service';
import type { AuthUser } from '../auth/session.guard';
import { Clock } from '../common/clock';
import { AppError } from '../common/errors';
import { toDbDate } from '../common/pacific-date';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolYearLookup, type SchoolYearRow } from '../school-year/school-year.lookup';

export const TEACHER_ROLES = ['Primary Instructor', 'Secondary Instructor'];
/** Assistants do not see their class (as before). */
export const CLASS_VIEW_ROLES = [...TEACHER_ROLES, 'Room Parent'];

export const forbidden = (): AppError => new AppError(403, 'FORBIDDEN', 'Forbidden');

/** Which class of the current year a user may work with. */
@Injectable()
export class ClassAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly schoolYears: SchoolYearLookup,
    private readonly permissions: PermissionsService,
  ) {}

  /** The current year and one of its active classes, 404 otherwise. */
  async classOfCurrentYear(classId: number): Promise<{ year: SchoolYearRow; schoolClass: SchoolClass }> {
    const year = await this.schoolYears.current();
    const flag = year && (await this.prisma.schoolClassActiveFlag.findFirst({ where: { schoolYearId: year.id, schoolClassId: classId, active: true }, include: { schoolClass: true } }));
    if (!year || !flag?.schoolClass) throw new AppError(404, 'NOT_FOUND', 'Class not found');
    return { year, schoolClass: flag.schoolClass };
  }

  /** The person's assignments of the year that have not ended, in one of `roles`. */
  assignments(personId: number, schoolYearId: number, roles: string[]) {
    return this.prisma.instructorAssignment.findMany({
      where: { instructorId: personId, schoolYearId, role: { in: roles }, schoolClassId: { not: null }, endDate: { gte: toDbDate(this.clock.today()) } },
    });
  }

  async isAssigned(user: AuthUser, schoolYearId: number, classId: number, roles: string[]): Promise<boolean> {
    if (user.personId === null) return false;
    return (await this.assignments(user.personId, schoolYearId, roles)).some((a) => a.schoolClassId === classId);
  }

  has(user: AuthUser, code: Parameters<PermissionsService['userHas']>[1]): Promise<boolean> {
    return this.permissions.userHas(user.id, code);
  }
}
