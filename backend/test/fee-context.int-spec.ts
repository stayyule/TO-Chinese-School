import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../src/app.module';
import { Clock, FixedClock } from '../src/common/clock';
import { pacificDate } from '../src/common/pacific-date';
import { FeeContextService } from '../src/fees/fee-context.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { appRoleUrl, resetDatabase, testDatabaseUrl } from './helpers/db';

const d = (s: string): Date => new Date(`${s}T00:00:00Z`);
const TODAY = pacificDate('2026-10-01');

describe('FeeContextService (app connected as tocs_app)', () => {
  const clock = new FixedClock(new Date('2026-10-01T19:00:00Z'));
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let svc: FeeContextService;
  let yearId: number;
  let gradeId: number;
  let p1: number, p2: number, c1: number, c2: number, c3: number, q: number, dChild: number;
  let familyId: number;

  const person = async (name: string): Promise<number> => (await admin.person.create({ data: { englishFirstName: name, englishLastName: 'Test' } })).id;

  async function payment(opts: { paidBy: number; paid: boolean; requestInPerson?: boolean; rows: Array<{ studentId: number; staff?: boolean; instructor?: boolean }> }): Promise<number> {
    const p = await admin.registrationPayment.create({
      data: { schoolYearId: yearId, paidById: opts.paidBy, paid: opts.paid, requestInPerson: opts.requestInPerson ?? false, pvaDueInCents: 0, cccaDueInCents: 0, grandTotalInCents: 0 },
    });
    for (const r of opts.rows) {
      await admin.studentFeePayment.create({
        data: { registrationPaymentId: p.id, studentId: r.studentId, registrationFeeInCents: 2000, tuitionInCents: 38000, bookChargeInCents: 0, staffDiscount: r.staff ?? false, instructorDiscount: r.instructor ?? false },
      });
    }
    return p.id;
  }
  const registered = (studentId: number) => admin.studentStatusFlag.create({ data: { studentId, schoolYearId: yearId, registered: true } });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Clock)
      .useValue(clock)
      .overrideProvider(PrismaService)
      .useValue(appPrisma)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    svc = app.get(FeeContextService);
  });

  beforeEach(async () => {
    await resetDatabase();
    yearId = (
      await admin.schoolYear.create({
        data: {
          name: '2026-2027', startDate: d('2026-09-06'), endDate: d('2027-06-06'), registrationFeeInCents: 2000, tuitionInCents: 38000,
          earlyRegistrationTuitionInCents: 36000, earlyRegistrationEndDate: d('2026-04-01'), registration75PercentDate: d('2026-10-15'),
          electiveClassFeeInCents: 5000, tuitionDiscountForInstructorInCents: 10000, pvaMembershipDueInCents: 1500, cccaMembershipDueInCents: 2000,
          parentAndStudentClassFeeInCents: 3000, earlyRegistrationParentAndStudentClassFeeInCents: 2800, tuitionDiscountForPreKInCents: 4000,
          tuitionDiscountForThreeOrMoreChildInCents: 3800,
        },
      })
    ).id;
    gradeId = (await admin.grade.create({ data: { englishName: 'One', chineseName: '一年级' } })).id;
    [p1, p2, c1, c2, c3, q, dChild] = [await person('P1'), await person('P2'), await person('C1'), await person('C2'), await person('C3'), await person('Q'), await person('D')];
    familyId = (await admin.family.create({ data: { parentOneId: p1, parentTwoId: p2 } })).id;
    for (const c of [c1, c2, c3]) await admin.familyChild.create({ data: { familyId, childId: c } });
    const other = await admin.family.create({ data: { parentOneId: q } });
    await admin.familyChild.create({ data: { familyId: other.id, childId: dChild } });
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('loadYear maps the school year row to a FeeYear in cents and Pacific dates', async () => {
    const y = await svc.loadYear(yearId);
    expect(y).toEqual({
      registrationFee: 2000, tuition: 38000, earlyTuition: 36000, earlyEnd: '2026-04-01', late75Date: '2026-10-15', electiveClassFee: 5000,
      parentStudentFee: 3000, earlyParentStudentFee: 2800, preKDiscount: 4000, threeChildDiscount: 3800, instructorDiscount: 10000, pvaDue: 1500, cccaDue: 2000,
    });
  });

  it('loadYear 404s an unknown year with SCHOOL_YEAR_NOT_FOUND', async () => {
    await expect(svc.loadYear(2_000_000_000)).rejects.toMatchObject({ status: 404, code: 'SCHOOL_YEAR_NOT_FOUND' });
  });

  it('loadFamily returns the payer family students, registered ids, count and prior fees of registered students in creation order', async () => {
    await registered(c1);
    await registered(c2);
    await payment({ paidBy: p1, paid: true, rows: [{ studentId: c1 }] });
    await payment({ paidBy: p2, paid: true, rows: [{ studentId: c2, staff: true }] });
    const ctx = await svc.loadFamily(p1, yearId);
    expect(ctx.studentIds.sort()).toEqual([c1, c2, c3].sort());
    expect(ctx.registeredStudentIds.sort()).toEqual([c1, c2].sort());
    expect(ctx.completedRegistrationCount).toBe(2);
    expect(ctx.priorFees).toEqual([
      { staffDiscount: false, instructorDiscount: false },
      { staffDiscount: true, instructorDiscount: false },
    ]);
    expect(ctx.payerFamilyIsCccaLifetime).toBe(false);
    // the other parent sees the same family
    expect((await svc.loadFamily(p2, yearId)).registeredStudentIds.sort()).toEqual([c1, c2].sort());
  });

  it('counts unpaid in-person-requested payments as prior fees, but not unpaid online ones, and excludePaymentId removes a payment', async () => {
    await registered(c1);
    await payment({ paidBy: p1, paid: true, rows: [{ studentId: c1 }] });
    const inPerson = await payment({ paidBy: p2, paid: false, requestInPerson: true, rows: [{ studentId: c3, instructor: true }] });
    await payment({ paidBy: p1, paid: false, rows: [{ studentId: c2, staff: true }] }); // online, unpaid
    await payment({ paidBy: q, paid: false, requestInPerson: true, rows: [{ studentId: dChild, staff: true }] }); // other family
    const ctx = await svc.loadFamily(p1, yearId);
    expect(ctx.priorFees).toEqual([
      { staffDiscount: false, instructorDiscount: false },
      { staffDiscount: false, instructorDiscount: true },
    ]);
    expect(ctx.completedRegistrationCount).toBe(1); // in-person requests are not completed registrations
    const without = await svc.loadFamily(p1, yearId, inPerson);
    expect(without.priorFees).toEqual([{ staffDiscount: false, instructorDiscount: false }]);
  });

  it('flags a CCCA lifetime family', async () => {
    await admin.family.update({ where: { id: familyId }, data: { cccaLifetimeMember: true } });
    expect((await svc.loadFamily(p1, yearId)).payerFamilyIsCccaLifetime).toBe(true);
    expect((await svc.loadFamily(q, yearId)).payerFamilyIsCccaLifetime).toBe(false);
  });

  it('a payer with no family has no students', async () => {
    const lone = await person('Lone');
    expect(await svc.loadFamily(lone, yearId)).toEqual({ studentIds: [], registeredStudentIds: [], priorFees: [], completedRegistrationCount: 0, payerFamilyIsCccaLifetime: false });
  });

  describe('studentFlags', () => {
    it('is false without assignments', async () => {
      expect(await svc.studentFlags(c1, yearId, TODAY)).toEqual({ familyHasStaff: false, familyHasInstructor: false });
    });

    it('sees a parent staff assignment inside its date window, and open-ended windows', async () => {
      await admin.staffAssignment.create({ data: { schoolYearId: yearId, personId: p1, role: 'Treasurer', startDate: d('2026-09-01'), endDate: d('2026-12-31'), createdAt: new Date(), updatedAt: new Date() } });
      expect((await svc.studentFlags(c1, yearId, TODAY)).familyHasStaff).toBe(true);
      expect((await svc.studentFlags(c1, yearId, pacificDate('2027-01-01'))).familyHasStaff).toBe(false); // ended
      expect((await svc.studentFlags(c1, yearId, pacificDate('2026-08-31'))).familyHasStaff).toBe(false); // not started
      await admin.staffAssignment.create({ data: { schoolYearId: yearId, personId: p2, role: 'Chair', createdAt: new Date(), updatedAt: new Date() } });
      expect((await svc.studentFlags(c1, yearId, pacificDate('2027-01-01'))).familyHasStaff).toBe(true); // no dates: always valid
    });

    it('sees a child (the student) as staff or instructor too, and ignores other families and other years', async () => {
      await admin.instructorAssignment.create({ data: { schoolYearId: yearId, instructorId: c2, role: 'Secondary Instructor' } });
      expect((await svc.studentFlags(c1, yearId, TODAY)).familyHasInstructor).toBe(true);
      expect((await svc.studentFlags(dChild, yearId, TODAY)).familyHasInstructor).toBe(false);
      const other = await admin.schoolYear.create({ data: { name: 'other', startDate: d('2027-09-06'), endDate: d('2028-06-06') } });
      expect((await svc.studentFlags(c1, other.id, TODAY)).familyHasInstructor).toBe(false);
    });

    it('counts only Primary and Secondary Instructor roles as instructors', async () => {
      for (const role of ['Room Parent', 'Teaching Assistant']) {
        await admin.instructorAssignment.create({ data: { schoolYearId: yearId, instructorId: p1, role } });
      }
      expect((await svc.studentFlags(c1, yearId, TODAY)).familyHasInstructor).toBe(false);
      await admin.instructorAssignment.create({ data: { schoolYearId: yearId, instructorId: p1, role: 'Primary Instructor', startDate: d('2026-09-01'), endDate: d('2027-06-01') } });
      expect((await svc.studentFlags(c1, yearId, TODAY)).familyHasInstructor).toBe(true);
    });
  });

  it('bookCharge returns the cents for a grade and year, 0 when there is no row', async () => {
    expect(await svc.bookCharge(yearId, gradeId)).toBe(0);
    await admin.bookCharge.create({ data: { gradeId, schoolYearId: yearId, bookChargeInCents: 2500 } });
    expect(await svc.bookCharge(yearId, gradeId)).toBe(2500);
  });
});
