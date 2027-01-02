import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { seed } from '../prisma/seed';
import { AppModule } from '../src/app.module';
import { Clock, FixedClock } from '../src/common/clock';
import { configureApp } from '../src/configure-app';
import { PrismaService } from '../src/prisma/prisma.service';
import { appRoleUrl, resetDatabase, testDatabaseUrl } from './helpers/db';
import { api, buildWorld, dbDate, parentFamily, personWithUser, SEASON_NOW, type World } from './helpers/registration-world';

describe('office reports (app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let w: World;
  let fam: Awaited<ReturnType<typeof parentFamily>>;
  const sid: Record<string, string> = {};

  const get = (path: string, who = 'reg') => api(app, 'get', `/office${path}`, sid[who]);
  const person = async (first: string, email?: string) =>
    (await admin.person.create({ data: { englishFirstName: first, englishLastName: 'Lee', ...(email ? { address: { create: { email } } } : {}) } })).id;
  const register = (studentId: number) => admin.studentStatusFlag.create({ data: { studentId, schoolYearId: w.y1, registered: true } });
  const place = (studentId: number, schoolClassId: number | null = w.cls['1-S']) => admin.studentClassAssignment.create({ data: { studentId, schoolYearId: w.y1, gradeId: w.g1, schoolClassId } });
  const teach = (instructorId: number, role = 'Primary Instructor') =>
    admin.instructorAssignment.create({ data: { schoolYearId: w.y1, schoolClassId: w.cls['1-S'], instructorId, role, startDate: dbDate('2026-09-06'), endDate: dbDate('2027-06-06') } });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Clock)
      .useValue(clock)
      .overrideProvider(PrismaService)
      .useValue(appPrisma)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  beforeEach(async () => {
    clock.set(SEASON_NOW);
    await resetDatabase();
    await seed(admin);
    w = await buildWorld(admin);
    await admin.schoolYear.update({ where: { id: w.y0 }, data: { startDate: new Date('2025-01-01'), endDate: new Date('2025-12-31') } });
    fam = await parentFamily(admin, app, 'orfam', [['Amy', 2020, 8], ['Ben', 2020, 8], ['Cat', 2020, 8]]);
    for (const [key, role] of [['reg', 'Registration Officer'], ['acc', 'Accounting Officer'], ['pri', 'Principal'], ['act', 'Activity Officer'], ['par', 'Student Parent']]) {
      sid[key] = await personWithUser(admin, app, `or${key}`, role, await person(key));
    }
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('opens each report to the roles of the design only', async () => {
    const matrix: Array<[string, string[]]> = [
      [`/staff-assignments?schoolYearId=${w.y1}`, ['pri']],
      ['/instructor-discounts', ['acc']],
      ['/registration-integrity', ['reg']],
      ['/siblings-same-grade', ['reg']],
      [`/daily-summary?schoolYearId=${w.y1}`, ['pri', 'reg', 'acc']],
      [`/active-classes?schoolYearId=${w.y1}`, ['pri', 'reg', 'act']],
      ['/active-students', ['reg']],
    ];
    for (const [path, allowed] of matrix) {
      for (const who of ['reg', 'acc', 'pri', 'act', 'par']) {
        expect([path, who, (await get(path, who)).status]).toEqual([path, who, allowed.includes(who) ? 200 : 403]);
      }
      expect((await api(app, 'get', `/office${path}`)).status).toBe(401);
    }
    for (const who of ['pri', 'act', 'acc', 'reg']) expect((await api(app, 'get', `/registration-office/class-counts?schoolYearId=${w.y1}`, sid[who])).status).toBe(200);
    expect((await api(app, 'get', '/school-years/names', sid['pri'])).body).toContainEqual({ id: w.y1, name: '2026-2027', endDate: '2027-06-06' });
  });

  it('lists the staff assignments of a year', async () => {
    const staff = await person('Sta');
    await admin.staffAssignment.create({ data: { schoolYearId: w.y1, personId: staff, role: 'Librarian', startDate: dbDate('2026-09-06'), endDate: dbDate('2027-06-06'), createdAt: clock.now(), updatedAt: clock.now() } });
    expect((await get(`/staff-assignments?schoolYearId=${w.y1}`, 'pri')).body).toEqual([{ name: 'Sta Lee', role: 'Librarian', startDate: '2026-09-06', endDate: '2027-06-06' }]);
  });

  it('gives each instructor one year discount per registered child, at most two', async () => {
    await teach(fam.parentId);
    for (const kid of fam.kids) await register(kid);
    const res = await get('/instructor-discounts', 'acc');
    expect(res.body).toEqual([{ className: '班1-S(1-S)', instructorName: '陈orfam-parent (orfam-parent Chen)', childOne: '陈Amy (Amy Chen)', childTwo: '陈Ben (Ben Chen)', discount: 20000 }]);
  });

  it('reports assignments without registration, registrations without assignment and grades without a class', async () => {
    await place(fam.kids[0]);
    await register(fam.kids[1]);
    await register(fam.kids[2]);
    await place(fam.kids[2], null);
    const body = (await get('/registration-integrity')).body;
    expect(body.assignedNotRegistered.map((s: { studentId: number }) => s.studentId)).toEqual([fam.kids[0]]);
    expect(body.registeredNotAssigned.map((s: { studentId: number }) => s.studentId)).toEqual([fam.kids[1]]);
    expect(body.gradeWithoutClass.map((s: { studentId: number }) => s.studentId)).toEqual([fam.kids[2]]);
  });

  it('lists siblings placed in the same grade', async () => {
    await place(fam.kids[0]);
    await place(fam.kids[1], w.cls['K-S']);
    const other = await parentFamily(admin, app, 'orother', [['Dan', 2020, 8]]);
    await place(other.kids[0]);
    const body = (await get('/siblings-same-grade')).body;
    expect(body.map((s: { studentId: number }) => s.studentId)).toEqual([fam.kids[0], fam.kids[1]]);
    expect(body[0]).toMatchObject({ name: '陈Amy (Amy Chen)', parentOne: '陈orfam-parent (orfam-parent Chen)', grade: '1', className: '班1-S(1-S)' });
  });

  it('sums paid registrations by the day of payment, moving a later elective to its own day and refunds off the count', async () => {
    const pay = async (paidAt: string, total: number, fee: { tuition: number; elective?: number; electiveAt?: string }) => {
      const p = await admin.registrationPayment.create({ data: { schoolYearId: w.y1, paidById: fam.parentId, paid: true, paidAt: new Date(paidAt), createdAt: new Date(paidAt), pvaDueInCents: 0, cccaDueInCents: 0, grandTotalInCents: total } });
      await admin.studentFeePayment.create({ data: { registrationPaymentId: p.id, studentId: fam.kids[0], registrationFeeInCents: 0, tuitionInCents: fee.tuition, bookChargeInCents: 0, electiveClassFeeInCents: fee.elective ?? 0, updatedAt: new Date(fee.electiveAt ?? paidAt) } });
    };
    await pay('2026-05-01T19:00:00Z', 43000, { tuition: 38000, elective: 5000, electiveAt: '2026-05-03T19:00:00Z' });
    await pay('2026-05-03T19:00:00Z', -38000, { tuition: -38000 });
    const res = await get(`/daily-summary?schoolYearId=${w.y1}`);
    expect(res.body.days).toEqual([
      { date: '2026-05-03', students: -1, registrationFee: 0, tuition: -38000, electiveClassFee: 5000, bookCharge: 0, pva: 0, ccca: 0, total: -33000 },
      { date: '2026-05-01', students: 1, registrationFee: 0, tuition: 38000, electiveClassFee: 0, bookCharge: 0, pva: 0, ccca: 0, total: 38000 },
    ]);
    expect(res.body.totals).toMatchObject({ students: 0, total: 5000 });
  });

  it('keeps an elective on the payment day when checkout was on an earlier day', async () => {
    const p = await admin.registrationPayment.create({ data: { schoolYearId: w.y1, paidById: fam.parentId, paid: true, paidAt: new Date('2026-05-09T19:00:00Z'), createdAt: new Date('2026-05-05T19:00:00Z'), pvaDueInCents: 0, cccaDueInCents: 0, grandTotalInCents: 43000 } });
    await admin.studentFeePayment.create({ data: { registrationPaymentId: p.id, studentId: fam.kids[0], registrationFeeInCents: 0, tuitionInCents: 38000, bookChargeInCents: 0, electiveClassFeeInCents: 5000, updatedAt: new Date('2026-05-05T19:00:00Z') } });
    const res = await get(`/daily-summary?schoolYearId=${w.y1}`);
    expect(res.body.days).toEqual([{ date: '2026-05-09', students: 1, registrationFee: 0, tuition: 38000, electiveClassFee: 5000, bookCharge: 0, pva: 0, ccca: 0, total: 43000 }]);
  });

  it('lists the active classes with their instructors, and the active students by name', async () => {
    const teacher = await person('Tea');
    await teach(teacher);
    await place(fam.kids[1]);
    await place(fam.kids[0]);
    await register(fam.kids[0]);
    await register(fam.kids[1]);
    const classes = (await get(`/active-classes?schoolYearId=${w.y1}`)).body;
    expect(classes.find((c: { id: number }) => c.id === w.cls['1-S']).roles['Primary Instructor']).toEqual([{ personId: teacher, name: 'Tea Lee' }]);
    const students = (await get('/active-students')).body;
    expect(students.map((s: { name: string; className: string }) => [s.name, s.className])).toEqual([['Amy Chen', '班1-S(1-S)'], ['Ben Chen', '班1-S(1-S)']]);
  });

  it('answers with empty lists when there is no current school year', async () => {
    await admin.schoolYear.update({ where: { id: w.y1 }, data: { endDate: new Date('2026-01-01') } });
    expect((await get('/instructor-discounts', 'acc')).body).toEqual([]);
    expect((await get('/siblings-same-grade')).body).toEqual([]);
    expect((await get('/active-students')).body).toEqual([]);
    expect((await get('/registration-integrity')).body).toEqual({ assignedNotRegistered: [], registeredNotAssigned: [], gradeWithoutClass: [] });
  });
});
