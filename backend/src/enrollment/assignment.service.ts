import { Injectable } from '@nestjs/common';
import type { Prisma, SchoolClass } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { PacificDate, comparePacific, fromDbDate } from '../common/pacific-date';
import { DEFAULT_MAX_SIZE } from '../curriculum/school-class.rules';
import { EC_HISTORY_CLASS_IDS, ecClassIdFor } from './ec-class';

export type AssignReason = 'ASSIGNED' | 'FULL' | 'NEEDS_OFFICER' | 'NO_CLASS';

const EC = 'EC';

/**
 * Class assignment from a registration preference (legacy Person#create_student_class_assignment_based_on_registration_preference,
 * Grade#find_next_assignable_school_class). A student the rules cannot place keeps an assignment row without a class: the
 * registration officer sees them in the unassigned queue.
 */
@Injectable()
export class AssignmentService {
  constructor(
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /** Class capacity is checked then filled: one transaction at a time per school year, so the last seat is not given twice. */
  async lockYear(tx: Prisma.TransactionClient, schoolYearId: number): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7001, ${schoolYearId}::int)`;
  }

  async assignFromPreference(tx: Prisma.TransactionClient, studentId: number, schoolYearId: number, today: PacificDate): Promise<{ schoolClassId: number | null; reason: AssignReason }> {
    await this.lockYear(tx, schoolYearId);
    const pref = await tx.registrationPreference.findFirst({ where: { studentId, schoolYearId }, orderBy: { id: 'asc' } });
    if (!pref || pref.gradeId === null) throw new Error(`No registration preference for student ${studentId} in school year ${schoolYearId}`);
    const year = await tx.schoolYear.findUniqueOrThrow({ where: { id: schoolYearId } });
    const student = await tx.person.findUniqueOrThrow({ where: { id: studentId }, select: { gender: true } });
    const started = year.startDate !== null && comparePacific(today, fromDbDate(year.startDate)) >= 0;

    const choice = await this.choose(tx, studentId, schoolYearId, pref.gradeId, pref.schoolClassType, year.autoClassAssignment, started, student.gender);
    const now = this.clock.now();
    const data = { gradeId: pref.gradeId, schoolClassId: choice.schoolClassId, electiveClassId: pref.electiveClassId, updatedAt: now };
    const existing = await tx.studentClassAssignment.findFirst({ where: { studentId, schoolYearId }, orderBy: { id: 'asc' } });
    if (existing) await tx.studentClassAssignment.update({ where: { id: existing.id }, data });
    else await tx.studentClassAssignment.create({ data: { ...data, studentId, schoolYearId, createdAt: now } });
    await this.audit.record({ action: 'enrollment.assigned', targetType: 'student', targetId: studentId, meta: { schoolYearId, gradeId: pref.gradeId, schoolClassId: choice.schoolClassId, reason: choice.reason } }, tx);
    return choice;
  }

  private async choose(
    tx: Prisma.TransactionClient,
    studentId: number,
    schoolYearId: number,
    gradeId: number,
    type: string | null,
    autoAssign: boolean,
    started: boolean,
    gender: string | null,
  ): Promise<{ schoolClassId: number | null; reason: AssignReason }> {
    if (type === EC) {
      const history = await tx.studentClassAssignment.findMany({ where: { studentId, schoolClassId: { in: [...EC_HISTORY_CLASS_IDS] } }, select: { schoolClassId: true, gradeId: true } });
      const distinct = new Set(history.map((h) => `${h.schoolClassId}/${h.gradeId}`));
      const ecClass = await tx.schoolClass.findUnique({ where: { id: ecClassIdFor(distinct.size) }, select: { id: true } });
      return ecClass ? { schoolClassId: ecClass.id, reason: 'ASSIGNED' } : { schoolClassId: null, reason: 'NO_CLASS' };
    }
    const flags = await tx.schoolClassActiveFlag.findMany({
      where: { schoolYearId, active: true, schoolClass: { gradeId, schoolClassType: type } },
      select: { schoolClass: true },
    });
    const classes = flags.flatMap((f) => (f.schoolClass ? [f.schoolClass] : [])).sort((a, b) => a.id - b.id);
    if (classes.length === 0) return { schoolClassId: null, reason: 'NO_CLASS' };
    if (classes.length > 1 && !autoAssign) return { schoolClassId: null, reason: 'NEEDS_OFFICER' };
    const picked = classes.length === 1 ? classes[0] : await this.pickLowestHeadCount(tx, classes, schoolYearId, gender, started);
    if (await this.headCount(tx, picked.id, schoolYearId) >= (picked.maxSize ?? DEFAULT_MAX_SIZE)) return { schoolClassId: null, reason: 'FULL' };
    return { schoolClassId: picked.id, reason: 'ASSIGNED' };
  }

  /** Legacy pick_school_class_with_lowest_head_count_from: gender count before school starts, total after; ties go to the first (lowest id). */
  async pickLowestHeadCount(tx: Prisma.TransactionClient, classes: SchoolClass[], schoolYearId: number, gender: string | null, started: boolean): Promise<SchoolClass> {
    let best = classes[0];
    let bestCount = Infinity;
    for (const c of classes) {
      const n = started ? await this.headCount(tx, c.id, schoolYearId) : await tx.studentClassAssignment.count({ where: { schoolClassId: c.id, schoolYearId, student: { gender } } });
      if (n < bestCount) {
        best = c;
        bestCount = n;
      }
    }
    return best;
  }

  headCount(tx: Prisma.TransactionClient, schoolClassId: number, schoolYearId: number): Promise<number> {
    return tx.studentClassAssignment.count({ where: { schoolClassId, schoolYearId } });
  }
}
