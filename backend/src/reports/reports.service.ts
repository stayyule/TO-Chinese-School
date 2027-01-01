import { Injectable } from '@nestjs/common';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolYearLookup } from '../school-year/school-year.lookup';
import * as ccca from './ccca';
import type { Builder, Report } from './data';
import type { ExportQueryDto } from './dto';
import * as registration from './registration';
import * as school from './school';

export type Group = 'activity' | 'communication' | 'instruction' | 'ccca' | 'registration';

const CATALOG: Record<Group, Record<string, Builder>> = {
  activity: { 'students-by-class': school.studentsByClass, 'grade-classes': school.gradeClasses, 'elective-classes': school.electiveClasses },
  communication: { yearbook: school.yearbook },
  instruction: { 'final-marks': school.finalMarks },
  ccca: {
    'lifetime-with-student': ccca.lifetimeWithStudent,
    'recent-friends': ccca.recentFriends,
    'regular-voters': ccca.regularVoters,
    'student-families': ccca.studentFamilies,
    'toj-teachers': ccca.tojTeachers,
    'toj-students': ccca.tojStudents,
    'mail-chimp': ccca.mailChimp,
  },
  registration: {
    'home-phones': registration.homePhones,
    'registration-reminder': registration.registrationReminder,
    'attendance-years': registration.attendanceYears,
    'contact-by-age': registration.contactByAge,
    'count-by-school-age': registration.countBySchoolAge,
    'count-by-zip': registration.countByZip,
    'refund-payees': registration.refundPayees,
  },
};

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly schoolYears: SchoolYearLookup,
  ) {}

  build(group: Group, report: string, query: ExportQueryDto): Promise<Report> {
    if (!Object.prototype.hasOwnProperty.call(CATALOG[group], report)) throw new AppError(404, 'NOT_FOUND', 'Report not found');
    return CATALOG[group][report]({ prisma: this.prisma, schoolYears: this.schoolYears, query });
  }
}
