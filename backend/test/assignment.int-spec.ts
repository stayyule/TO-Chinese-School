import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { seed } from '../prisma/seed';
import { AppModule } from '../src/app.module';
import { Clock, FixedClock } from '../src/common/clock';
import { pacificDate } from '../src/common/pacific-date';
import { configureApp } from '../src/configure-app';
import { AssignmentService } from '../src/enrollment/assignment.service';
import { EnrollmentPostPaymentService } from '../src/enrollment/post-payment.service';
import { FakeGateway } from '../src/payments/gateway/fake-gateway';
import { PaymentGateway } from '../src/payments/gateway/payment-gateway';
import { PrismaService } from '../src/prisma/prisma.service';
import { appRoleUrl, resetDatabase, testDatabaseUrl } from './helpers/db';
import { due, api, buildWorld, parentFamily, SEASON_NOW, type World } from './helpers/registration-world';

describe('class assignment after payment (app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let svc: AssignmentService;
  let post: EnrollmentPostPaymentService;
  let gateway: FakeGateway;
  let w: World;
  let seq = 0;

  const student = async (gender = 'M'): Promise<number> =>
    (await admin.person.create({ data: { englishFirstName: `S${++seq}`, englishLastName: 'T', gender, birthYear: 2020, birthMonth: 8 } })).id;
  const preference = (studentId: number, data: { gradeId?: number; type?: string; elective?: number | null }) =>
    admin.registrationPreference.create({ data: { studentId, schoolYearId: w.y1, gradeId: data.gradeId ?? w.g1, schoolClassType: data.type ?? 'S', electiveClassId: data.elective ?? null } });
  const assign = (studentId: number) => appPrisma.$transaction((tx) => svc.assignFromPreference(tx, studentId, w.y1, pacificDate(clock.today())));
  const fill = async (classId: number, n: number, gender = 'M', gradeId?: number) => {
    for (let i = 0; i < n; i++) await admin.studentClassAssignment.create({ data: { studentId: await student(gender), gradeId: gradeId ?? w.g1, schoolYearId: w.y1, schoolClassId: classId } });
  };
  const sClass = async (key: string, over: { maxSize?: number; active?: boolean; type?: string; id?: number; gradeId?: number | null } = {}): Promise<number> => {
    const c = await admin.schoolClass.create({
      data: { id: over.id, englishName: key, chineseName: `班${key}`, schoolClassType: over.type ?? 'S', gradeId: over.gradeId === undefined ? w.g1 : over.gradeId, maxSize: over.maxSize ?? 25 },
    });
    await admin.schoolClassActiveFlag.create({ data: { schoolClassId: c.id, schoolYearId: w.y1, active: over.active ?? true } });
    return c.id;
  };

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
    svc = app.get(AssignmentService);
    post = app.get(EnrollmentPostPaymentService);
    gateway = app.get(PaymentGateway) as FakeGateway;
  });

  beforeEach(async () => {
    clock.set(SEASON_NOW);
    gateway.reset();
    await resetDatabase();
    await seed(appPrisma);
    w = await buildWorld(admin); // grade 1 has exactly one active class: 1-S
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  describe('assignFromPreference', () => {
    it('assigns the only active class of the preferred type and copies grade and elective from the preference', async () => {
      const s = await student();
      await preference(s, { elective: w.cls['E-open'] });
      expect(await assign(s)).toEqual({ schoolClassId: w.cls['1-S'], reason: 'ASSIGNED' });
      const a = await admin.studentClassAssignment.findFirstOrThrow({ where: { studentId: s, schoolYearId: w.y1 } });
      expect(a).toMatchObject({ gradeId: w.g1, schoolClassId: w.cls['1-S'], electiveClassId: w.cls['E-open'] });
      expect(await admin.auditLog.count({ where: { action: 'enrollment.assigned', targetId: String(s) } })).toBe(1);
    });

    it('updates an existing assignment of the year instead of adding a second one', async () => {
      const s = await student();
      await preference(s, {});
      await admin.studentClassAssignment.create({ data: { studentId: s, gradeId: w.g1, schoolYearId: w.y1 } });
      await assign(s);
      expect(await admin.studentClassAssignment.count({ where: { studentId: s, schoolYearId: w.y1 } })).toBe(1);
    });

    it('leaves the student unassigned (NO_CLASS) when no active class has the preferred type or the class is inactive', async () => {
      const s = await student();
      await preference(s, { type: 'T' });
      expect(await assign(s)).toEqual({ schoolClassId: null, reason: 'NO_CLASS' });
      await admin.schoolClassActiveFlag.updateMany({ where: { schoolClassId: w.cls['1-S'] }, data: { active: false } });
      const s2 = await student();
      await preference(s2, {});
      expect((await assign(s2)).reason).toBe('NO_CLASS');
      const a = await admin.studentClassAssignment.findFirstOrThrow({ where: { studentId: s2 } });
      expect(a).toMatchObject({ gradeId: w.g1, schoolClassId: null });
    });

    it('with several classes of the type and the year flag off, leaves the choice to the officer (NEEDS_OFFICER)', async () => {
      await sClass('1-S2');
      const s = await student();
      await preference(s, {});
      expect(await assign(s)).toEqual({ schoolClassId: null, reason: 'NEEDS_OFFICER' });
    });

    it('with the year flag on, picks the class with the lowest head count; a tie goes to the lower class id', async () => {
      await admin.schoolYear.update({ where: { id: w.y1 }, data: { autoClassAssignment: true } });
      const b = await sClass('1-S2');
      await fill(w.cls['1-S'], 2);
      const s = await student();
      await preference(s, {});
      expect((await assign(s)).schoolClassId).toBe(b);
      await fill(b, 1); // now 2 vs 2
      const s2 = await student();
      await preference(s2, {});
      expect((await assign(s2)).schoolClassId).toBe(w.cls['1-S']);
    });

    it('balances by gender before school starts and by total head count after it starts', async () => {
      await admin.schoolYear.update({ where: { id: w.y1 }, data: { autoClassAssignment: true } });
      const b = await sClass('1-S2');
      await fill(w.cls['1-S'], 1, 'M');
      await fill(b, 3, 'F');
      const s = await student('M');
      await preference(s, {});
      expect((await assign(s)).schoolClassId).toBe(b); // before start: 1 boy in A, 0 boys in B
      await admin.studentClassAssignment.deleteMany({ where: { studentId: s } });
      clock.set(new Date('2026-10-01T19:00:00Z')); // after the 2026-09-06 start
      expect((await assign(s)).schoolClassId).toBe(w.cls['1-S']); // 1 student in A, 3 in B
    });

    it('a chosen class that is full leaves the student unassigned (FULL)', async () => {
      await admin.schoolClass.update({ where: { id: w.cls['1-S'] }, data: { maxSize: 1 } });
      await fill(w.cls['1-S'], 1);
      const s = await student();
      await preference(s, {});
      expect(await assign(s)).toEqual({ schoolClassId: null, reason: 'FULL' });
    });

    it('Everyday Chinese goes by the count of earlier EC class assignments: 4+ advanced, 2-3 middle, otherwise primary', async () => {
      const ids = { 108: await sClass('EC-primary', { id: 108, type: 'EC', gradeId: null }), 109: await sClass('EC-109', { id: 109, type: 'EC', gradeId: null }), 113: await sClass('EC-middle', { id: 113, type: 'EC', gradeId: null }), 120: await sClass('EC-120', { id: 120, type: 'EC', gradeId: null }), 125: await sClass('EC-advanced', { id: 125, type: 'EC', gradeId: null }) };
      const priorYear = async (studentId: number, classIds: number[]) => {
        for (const [i, classId] of classIds.entries()) {
          const y = (await admin.schoolYear.create({ data: { name: `old-${++seq}-${i}`, startDate: new Date(`20${10 + i}-09-01T00:00:00Z`), endDate: new Date(`20${10 + i}-06-01T00:00:00Z`) } })).id;
          await admin.studentClassAssignment.create({ data: { studentId, gradeId: w.g1, schoolYearId: y, schoolClassId: classId } });
        }
      };
      const cases: Array<[number[], number]> = [
        [[], ids[108]],
        [[ids[108]], ids[108]],
        [[ids[108], ids[109]], ids[113]],
        [[ids[108], ids[109], ids[113]], ids[113]],
        [[ids[108], ids[109], ids[113], ids[120]], ids[125]],
      ];
      for (const [prior, expected] of cases) {
        const s = await student();
        await priorYear(s, prior);
        await preference(s, { type: 'EC' });
        expect((await assign(s)).schoolClassId).toBe(expected);
      }
    });
  });

  describe('EnrollmentPostPaymentService', () => {
    const paidPayment = async (studentIds: number[], parentId: number): Promise<number> => {
      const p = await admin.registrationPayment.create({ data: { schoolYearId: w.y1, paidById: parentId, paid: true, pvaDueInCents: 0, cccaDueInCents: 0, grandTotalInCents: 1 } });
      for (const studentId of studentIds) await admin.studentFeePayment.create({ data: { registrationPaymentId: p.id, studentId, registrationFeeInCents: 1, tuitionInCents: 0, bookChargeInCents: 0 } });
      return p.id;
    };

    it('run assigns every student, marks them registered with today as the status date, and skips students already registered', async () => {
      const [a, b] = [await student(), await student()];
      await preference(a, {});
      await preference(b, {});
      await admin.studentStatusFlag.create({ data: { studentId: b, schoolYearId: w.y1, registered: true, lastStatusChangeDate: new Date('2026-04-01T00:00:00Z') } });
      const paymentId = await paidPayment([a, b], (await student()));
      await appPrisma.$transaction((tx) => post.run(tx, paymentId));
      const flagA = await admin.studentStatusFlag.findFirstOrThrow({ where: { studentId: a, schoolYearId: w.y1 } });
      expect(flagA.registered).toBe(true);
      expect(flagA.lastStatusChangeDate?.toISOString().slice(0, 10)).toBe('2026-05-01');
      expect(await admin.studentClassAssignment.count({ where: { studentId: a } })).toBe(1);
      expect(await admin.studentClassAssignment.count({ where: { studentId: b } })).toBe(0); // skipped
      expect((await admin.studentStatusFlag.findFirstOrThrow({ where: { studentId: b } })).lastStatusChangeDate?.toISOString().slice(0, 10)).toBe('2026-04-01');
    });

    it('a payment that succeeds at the gateway stays paid with assignment_pending when assignment fails, and retryPending completes it', async () => {
      const fam = await parentFamily(admin, app, 'fam', [['K1', 2020, 8]]);
      const co = await api(app, 'post', '/registration/checkouts', fam.sid, { schoolYearId: w.y1, items: [{ studentId: fam.kids[0], gradeId: w.g1, schoolClassType: 'S', electiveClassId: null }] });
      const original = svc.assignFromPreference.bind(svc);
      svc.assignFromPreference = () => Promise.reject(new Error('boom'));
      let res;
      try {
        res = await api(app, 'post', `/registration/payments/${co.body.id}/pay`, fam.sid, { token: 'tok_approve', expectedTotalInCents: await due(admin, co.body.id) }, { 'Idempotency-Key': 'pending-1' });
      } finally {
        svc.assignFromPreference = original;
      }
      expect(res.body).toMatchObject({ result: 'PAID', payment: { paid: true, assignmentPending: true } });
      expect(await admin.studentClassAssignment.count({ where: { studentId: fam.kids[0] } })).toBe(0);
      expect((await admin.gatewayTransaction.findMany()).map((g) => g.approvalStatus)).toEqual(['APPROVED']);
      // Paid students count as registered while the assignment is pending: not offered again, not chargeable again.
      expect((await admin.studentStatusFlag.findFirstOrThrow({ where: { studentId: fam.kids[0] } })).registered).toBe(true);
      const again = await api(app, 'post', '/registration/checkouts', fam.sid, { schoolYearId: w.y1, items: [{ studentId: fam.kids[0], gradeId: w.g1, schoolClassType: 'S', electiveClassId: null }] });
      expect(again.status).toBe(422);
      expect(await post.retryPending()).toEqual({ fixed: 1 });
      expect((await admin.registrationPayment.findUniqueOrThrow({ where: { id: co.body.id } })).assignmentPending).toBe(false);
      expect(await admin.studentClassAssignment.count({ where: { studentId: fam.kids[0], schoolClassId: w.cls['1-S'] } })).toBe(1);
      expect((await admin.studentStatusFlag.findFirstOrThrow({ where: { studentId: fam.kids[0] } })).registered).toBe(true);
      expect(await post.retryPending()).toEqual({ fixed: 0 });
    });

    it('two payments settling at once cannot both take the last seat of a class', async () => {
      await admin.schoolClass.update({ where: { id: w.cls['1-S'] }, data: { maxSize: 1 } });
      const a = await parentFamily(admin, app, 'seatA', [['SA', 2020, 8]]);
      const b = await parentFamily(admin, app, 'seatB', [['SB', 2020, 8]]);
      const checkout = async (f: typeof a) =>
        (await api(app, 'post', '/registration/checkouts', f.sid, { schoolYearId: w.y1, items: [{ studentId: f.kids[0], gradeId: w.g1, schoolClassType: 'S', electiveClassId: null }] })).body.id as number;
      const [ida, idb] = [await checkout(a), await checkout(b)];
      await Promise.all([
        api(app, 'post', `/registration/payments/${ida}/pay`, a.sid, { token: 'tok_approve', expectedTotalInCents: await due(admin, ida) }, { 'Idempotency-Key': 'seat-a' }),
        api(app, 'post', `/registration/payments/${idb}/pay`, b.sid, { token: 'tok_approve', expectedTotalInCents: await due(admin, idb) }, { 'Idempotency-Key': 'seat-b' }),
      ]);
      expect(await admin.studentClassAssignment.count({ where: { schoolClassId: w.cls['1-S'], schoolYearId: w.y1 } })).toBe(1);
    });

    it('a successful pay assigns the class and registers the student in the same step', async () => {
      const fam = await parentFamily(admin, app, 'fam2', [['K2', 2020, 8]]);
      const co = await api(app, 'post', '/registration/checkouts', fam.sid, { schoolYearId: w.y1, items: [{ studentId: fam.kids[0], gradeId: w.g1, schoolClassType: 'S', electiveClassId: w.cls['E-open'] }] });
      const res = await api(app, 'post', `/registration/payments/${co.body.id}/pay`, fam.sid, { token: 'tok_approve', expectedTotalInCents: await due(admin, co.body.id) }, { 'Idempotency-Key': 'ok-1' });
      expect(res.body.payment.assignmentPending).toBe(false);
      expect(await admin.studentClassAssignment.findFirstOrThrow({ where: { studentId: fam.kids[0] } })).toMatchObject({ schoolClassId: w.cls['1-S'], electiveClassId: w.cls['E-open'] });
      expect((await admin.studentStatusFlag.findFirstOrThrow({ where: { studentId: fam.kids[0] } })).registered).toBe(true);
    });
  });
});
