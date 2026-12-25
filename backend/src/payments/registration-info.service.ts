import { Injectable } from '@nestjs/common';
import { FeeContextService } from '../fees/fee-context.service';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolYearLookup } from '../school-year/school-year.lookup';

export interface MyAssignmentView {
  studentId: number;
  englishName: string | null;
  chineseName: string | null;
  gradeName: string | null;
  schoolClassName: string | null;
  electiveClassName: string | null;
}

const label = (x: { chineseName: string | null; englishName: string | null } | null): string | null => (x ? `${x.chineseName ?? ''}(${x.englishName ?? ''})` : null);

/** Small read-only lookups the parent front end needs around registration. */
@Injectable()
export class RegistrationInfoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly years: SchoolYearLookup,
    private readonly feeContext: FeeContextService,
  ) {}

  /** The year registration is open for (earliest start when several overlap), or null. */
  async currentYear(): Promise<{ schoolYear: { id: number; name: string | null } | null }> {
    const y = (await this.years.activeForRegistration())[0];
    return { schoolYear: y ? { id: y.id, name: y.name } : null };
  }

  gatewayConfig(): { gateway: 'fake' } {
    return { gateway: 'fake' };
  }

  /** Class placement of the payer's own children in a school year (never anyone else's). */
  async myAssignments(payerPersonId: number | null, schoolYearId: number): Promise<MyAssignmentView[]> {
    if (payerPersonId === null) return [];
    const family = await this.feeContext.loadFamily(payerPersonId, schoolYearId);
    const rows = await this.prisma.studentClassAssignment.findMany({
      where: { schoolYearId, studentId: { in: family.studentIds } },
      orderBy: [{ studentId: 'asc' }, { id: 'asc' }],
      include: { student: true, grade: true, schoolClass: true, electiveClass: true },
    });
    const seen = new Set<number>();
    const out: MyAssignmentView[] = [];
    for (const r of rows) {
      if (r.studentId === null || seen.has(r.studentId)) continue;
      seen.add(r.studentId);
      out.push({
        studentId: r.studentId,
        englishName: [r.student?.englishFirstName, r.student?.englishLastName].filter(Boolean).join(' ') || null,
        chineseName: r.student?.chineseName ?? null,
        gradeName: label(r.grade),
        schoolClassName: label(r.schoolClass),
        electiveClassName: label(r.electiveClass),
      });
    }
    return out;
  }
}
