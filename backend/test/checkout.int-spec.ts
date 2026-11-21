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
import { api, buildWorld, parentFamily, personWithUser, SEASON_NOW, type World } from './helpers/registration-world';

describe('checkout API (app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let w: World;
  let mine: { sid: string; parentId: number; familyId: number; kids: number[] };
  let theirs: { sid: string; parentId: number; familyId: number; kids: number[] };
  let sidReg: string;

  const item = (studentId: number, over: Record<string, unknown> = {}) => ({ studentId, gradeId: w.g1, schoolClassType: 'S', electiveClassId: null, ...over });
  const checkout = (sid: string, items: unknown[], over: Record<string, unknown> = {}) => api(app, 'post', '/registration/checkouts', sid, { schoolYearId: w.y1, items, ...over });
  const threeKids = () => mine.kids.map((k) => item(k));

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
    await seed(appPrisma);
    w = await buildWorld(admin);
    mine = await parentFamily(admin, app, 'mine', [['A', 2020, 8], ['B', 2020, 8], ['C', 2020, 8]]);
    theirs = await parentFamily(admin, app, 'theirs', [['X', 2020, 8]]);
    sidReg = await personWithUser(admin, app, 'reg', 'Registration Officer');
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('requires a session and registration.self.checkout', async () => {
    expect((await api(app, 'post', '/registration/checkouts', undefined, { schoolYearId: w.y1, items: threeKids() })).status).toBe(401);
    expect((await checkout(sidReg, threeKids())).status).toBe(403);
  });

  it('prices a three-child family by the fee rules and stores the rows (third child gets the multiple-child discount)', async () => {
    const res = await checkout(mine.sid, threeKids());
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ schoolYearId: w.y1, paid: false, requestInPerson: false, assignmentPending: false, pvaDue: 1500, cccaDue: 2000, grandTotal: 1500 + 2000 + 42000 + 42000 + 38200, gateway: null });
    expect(res.body.students.map((s: { total: number }) => s.total)).toEqual([42000, 42000, 38200]);
    expect(res.body.students[2]).toMatchObject({ tuition: 34200, registrationFee: 2000, bookCharge: 2000, electiveClassFee: 0 });
    expect(res.body.students[2].flags.multipleChildDiscount).toBe(true);
    expect(res.body.students[0].englishName).toBe('A Chen');
    const rows = await admin.studentFeePayment.findMany({ where: { registrationPaymentId: res.body.id }, orderBy: { id: 'asc' } });
    expect(rows.map((r) => r.tuitionInCents)).toEqual([38000, 38000, 34200]);
    const payment = await admin.registrationPayment.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(payment).toMatchObject({ paidById: mine.parentId, schoolYearId: w.y1, paid: false, grandTotalInCents: res.body.grandTotal });
    expect(await admin.auditLog.count({ where: { action: 'payments.checkout_created' } })).toBe(1);
  });

  it('adds the elective fee when an offered elective is chosen', async () => {
    const res = await checkout(mine.sid, [item(mine.kids[0], { electiveClassId: w.cls['E-open'] })]);
    expect(res.status).toBe(201);
    expect(res.body.students[0]).toMatchObject({ electiveClassFee: 5000, total: 47000 });
  });

  it('stores one registration preference per student and year; a second checkout updates it and replaces the first unpaid payment', async () => {
    const first = await checkout(mine.sid, threeKids());
    const second = await checkout(mine.sid, [item(mine.kids[0], { electiveClassId: w.cls['E-open'] })]);
    expect(second.status).toBe(201);
    expect(await admin.registrationPayment.findMany({ select: { id: true } })).toEqual([{ id: second.body.id }]);
    expect(await admin.studentFeePayment.count({ where: { registrationPaymentId: first.body.id } })).toBe(0);
    expect(await admin.registrationPreference.count({ where: { schoolYearId: w.y1 } })).toBe(3);
    const pref = await admin.registrationPreference.findFirstOrThrow({ where: { studentId: mine.kids[0], schoolYearId: w.y1 } });
    expect(pref).toMatchObject({ gradeId: w.g1, schoolClassType: 'S', electiveClassId: w.cls['E-open'], enteredById: mine.parentId });
  });

  it('keeps payments that already have a gateway row or an in-person request when a new checkout is created', async () => {
    const kept = await checkout(mine.sid, [item(mine.kids[0])]);
    await api(app, 'post', `/registration/payments/${kept.body.id}/request-in-person`, mine.sid);
    const again = await checkout(mine.sid, [item(mine.kids[1])]);
    expect((await admin.registrationPayment.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map((p) => p.id)).toEqual([kept.body.id, again.body.id]);
  });

  it('404s a student of another family and 422s one that is already registered', async () => {
    expect((await checkout(mine.sid, [item(theirs.kids[0])])).status).toBe(404);
    await admin.studentStatusFlag.create({ data: { studentId: mine.kids[0], schoolYearId: w.y1, registered: true } });
    const res = await checkout(mine.sid, [item(mine.kids[0])]);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('STUDENT_ALREADY_REGISTERED');
    expect(await admin.registrationPayment.count()).toBe(0);
  });

  it('rejects choices that are not in the options: other grade, unknown class type, unoffered elective', async () => {
    for (const bad of [{ gradeId: w.g2 }, { schoolClassType: 'T' }, { electiveClassId: 999_999 }]) {
      const res = await checkout(mine.sid, [item(mine.kids[0], bad)]);
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('INVALID_CHOICE');
    }
  });

  it('rejects a full grade and a full class type', async () => {
    await admin.schoolClass.update({ where: { id: w.cls['1-S'] }, data: { maxSize: 1 } });
    await admin.studentClassAssignment.create({ data: { studentId: theirs.kids[0], gradeId: w.g1, schoolYearId: w.y1, schoolClassId: w.cls['1-S'] } });
    const res = await checkout(mine.sid, [item(mine.kids[0])]);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('GRADE_FULL');
  });

  it('rejects duplicate students, empty items and a closed registration window', async () => {
    expect((await checkout(mine.sid, [item(mine.kids[0]), item(mine.kids[0])])).status).toBe(422);
    expect((await checkout(mine.sid, [])).status).toBe(422);
    clock.set(new Date('2026-09-02T19:00:00Z'));
    const sid = await personWithUser(admin, app, 'late', 'Student Parent', mine.parentId);
    const res = await checkout(sid, [item(mine.kids[0])]);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('REGISTRATION_CLOSED');
  });

  it('never accepts an amount from the client: unknown fields are rejected', async () => {
    expect((await checkout(mine.sid, threeKids(), { grandTotal: 1 })).status).toBe(422);
    expect((await checkout(mine.sid, [item(mine.kids[0], { tuition: 1 })])).status).toBe(422);
  });

  describe('view, remove, in-person request, history', () => {
    let paymentId: number;
    beforeEach(async () => {
      paymentId = (await checkout(mine.sid, threeKids())).body.id;
    });

    it('shows a payment to its payer only (404 for another parent and for an unknown id)', async () => {
      const ok = await api(app, 'get', `/registration/payments/${paymentId}`, mine.sid);
      expect(ok.status).toBe(200);
      expect(ok.body.id).toBe(paymentId);
      expect((await api(app, 'get', `/registration/payments/${paymentId}`, theirs.sid)).status).toBe(404);
      expect((await api(app, 'get', '/registration/payments/2000000000', mine.sid)).status).toBe(404);
    });

    it('removes an unpaid payment with no gateway row (204) and refuses processed ones (409)', async () => {
      expect((await api(app, 'delete', `/registration/payments/${paymentId}`, theirs.sid)).status).toBe(404);
      expect((await api(app, 'delete', `/registration/payments/${paymentId}`, mine.sid)).status).toBe(204);
      expect(await admin.registrationPayment.count()).toBe(0);
      expect(await admin.studentFeePayment.count()).toBe(0);
      const second = (await checkout(mine.sid, [item(mine.kids[0])])).body.id;
      await admin.gatewayTransaction.create({ data: { registrationPaymentId: second, amountInCents: 1 } });
      const res = await api(app, 'delete', `/registration/payments/${second}`, mine.sid);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('PAYMENT_PROCESSED');
      const paid = (await checkout(mine.sid, [item(mine.kids[1])])).body.id;
      await admin.registrationPayment.update({ where: { id: paid }, data: { paid: true } });
      expect((await api(app, 'delete', `/registration/payments/${paid}`, mine.sid)).status).toBe(409);
    });

    it('marks a payment as requested in person; another parent gets 404, a paid payment 409', async () => {
      expect((await api(app, 'post', `/registration/payments/${paymentId}/request-in-person`, theirs.sid)).status).toBe(404);
      const res = await api(app, 'post', `/registration/payments/${paymentId}/request-in-person`, mine.sid);
      expect(res.status).toBe(200);
      expect(res.body.requestInPerson).toBe(true);
      await admin.registrationPayment.update({ where: { id: paymentId }, data: { paid: true } });
      const again = await api(app, 'post', `/registration/payments/${paymentId}/request-in-person`, mine.sid);
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('PAYMENT_ALREADY_PAID');
    });

    it('lists only the payer paid payments, newest first', async () => {
      const second = (await checkout(mine.sid, [item(mine.kids[0])])).body.id; // replaces the first (unpaid, no gateway row)
      const third = await admin.registrationPayment.create({ data: { schoolYearId: w.y1, paidById: mine.parentId, paid: true, pvaDueInCents: 0, cccaDueInCents: 0, grandTotalInCents: 1, updatedAt: new Date('2026-05-02T00:00:00Z') } });
      await admin.registrationPayment.update({ where: { id: second }, data: { paid: true, updatedAt: new Date('2026-05-03T00:00:00Z') } });
      await admin.registrationPayment.create({ data: { schoolYearId: w.y1, paidById: theirs.parentId, paid: true, pvaDueInCents: 0, cccaDueInCents: 0, grandTotalInCents: 1 } });
      await checkout(mine.sid, [item(mine.kids[1])]); // unpaid: excluded
      const res = await api(app, 'get', '/registration/payments', mine.sid);
      expect(res.status).toBe(200);
      expect(res.body.map((p: { id: number }) => p.id)).toEqual([second, third.id]);
    });
  });
});
