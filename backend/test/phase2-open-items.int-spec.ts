import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { seed } from '../prisma/seed';
import { AppModule } from '../src/app.module';
import { Clock, FixedClock } from '../src/common/clock';
import { configureApp } from '../src/configure-app';
import { IdempotencyService } from '../src/payments/idempotency.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { appRoleUrl, resetDatabase, testDatabaseUrl } from './helpers/db';
import { api, buildWorld, dbDate, parentFamily, personWithUser, SEASON_NOW, type World } from './helpers/registration-world';

describe('phase 2 open items (app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let w: World;
  let fam: Awaited<ReturnType<typeof parentFamily>>;
  let sidReg: string;
  let n = 0;

  const item = (studentId: number) => ({ studentId, gradeId: w.g1, schoolClassType: 'S', electiveClassId: null });
  const checkout = async (kids: number[]) => (await api(app, 'post', '/registration/checkouts', fam.sid, { schoolYearId: w.y1, items: kids.map(item) })).body;
  const pay = (id: number, body: Record<string, unknown>) => api(app, 'post', `/registration/payments/${id}/pay`, fam.sid, body, { 'Idempotency-Key': `open-items-${++n}` });
  const register = (studentId: number) => admin.studentStatusFlag.create({ data: { studentId, schoolYearId: w.y1, registered: true } });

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
    fam = await parentFamily(admin, app, 'open', [['Amy', 2020, 8], ['Ben', 2020, 8]]);
    sidReg = await personWithUser(admin, app, 'openreg', 'Registration Officer', (await admin.person.create({ data: { englishFirstName: 'Reg', englishLastName: 'O' } })).id);
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('M3: a staff-registered student who has not paid does not waive the dues of the others', async () => {
    await register(fam.kids[0]);
    const payment = await checkout([fam.kids[1]]);
    expect(payment).toMatchObject({ pvaDue: 1500, cccaDue: 2000 });
  });

  it('M4: refuses to charge when the amount the parent saw is not the amount due', async () => {
    const payment = await checkout([fam.kids[0]]);
    expect((await pay(payment.id, { token: 'tok_approve' })).status).toBe(422);
    const stale = await pay(payment.id, { token: 'tok_approve', expectedTotalInCents: payment.grandTotal - 100 });
    expect([stale.status, stale.body.result]).toEqual([409, 'AMOUNT_CHANGED']);
    expect(await admin.gatewayTransaction.count()).toBe(0);
    const ok = await pay(payment.id, { token: 'tok_approve', expectedTotalInCents: payment.grandTotal });
    expect(ok.body.result).toBe('PAID');
  });

  it('M5: the payment report keeps a payment on the day it was paid, and dates older rows by their last update', async () => {
    const payment = await checkout([fam.kids[0]]);
    await pay(payment.id, { token: 'tok_approve', expectedTotalInCents: payment.grandTotal });
    const row = await admin.registrationPayment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(row.paidAt).toEqual(SEASON_NOW);
    await admin.registrationPayment.update({ where: { id: payment.id }, data: { updatedAt: new Date('2026-05-03T19:00:00Z') } });
    const sidAcc = await personWithUser(admin, app, 'openacc', 'Accounting Officer', (await admin.person.create({ data: { englishFirstName: 'Acc', englishLastName: 'O' } })).id);
    const on = async (date: string) => (await api(app, 'get', `/accounting/reports/payments-by-date?date=${date}`, sidAcc)).body.map((p: { id: number }) => p.id);
    expect(await on('2026-05-01')).toEqual([payment.id]);
    expect(await on('2026-05-03')).toEqual([]);
    await admin.registrationPayment.update({ where: { id: payment.id }, data: { paidAt: null } });
    expect(await on('2026-05-03')).toEqual([payment.id]);
  });

  it('M6: drops idempotency records older than 30 days', async () => {
    const user = await admin.user.findFirstOrThrow();
    const old = new Date(SEASON_NOW.getTime() - 31 * 86_400_000);
    await admin.idempotencyKey.create({ data: { userId: user.id, key: 'old', requestHash: 'h', status: 'done', createdAt: old } });
    await admin.idempotencyKey.create({ data: { userId: user.id, key: 'new', requestHash: 'h', status: 'done', createdAt: SEASON_NOW } });
    await app.get(IdempotencyService).purge();
    expect((await admin.idempotencyKey.findMany()).map((k) => k.key)).toEqual(['new']);
  });

  it('M8: counts the EC classes', async () => {
    await admin.studentClassAssignment.create({ data: { studentId: fam.kids[0], schoolYearId: w.y1, gradeId: w.g1, schoolClassId: w.cls['EC'] } });
    const res = await api(app, 'get', `/registration-office/class-counts?schoolYearId=${w.y1}`, sidReg);
    expect(res.body.everyday).toEqual([{ classId: w.cls['EC'], name: '班EC(EC)', count: 1 }]);
  });

  it('removes the assignment when the officer chooses no grade', async () => {
    await admin.studentClassAssignment.create({ data: { studentId: fam.kids[0], schoolYearId: w.y1, gradeId: w.g1, schoolClassId: w.cls['1-S'] } });
    const res = await api(app, 'put', `/registration-office/students/${fam.kids[0]}/assignment`, sidReg, { schoolYearId: w.y1, gradeId: null });
    expect(res.status).toBe(200);
    expect(await admin.studentClassAssignment.count()).toBe(0);
    const withClass = await api(app, 'put', `/registration-office/students/${fam.kids[0]}/assignment`, sidReg, { schoolYearId: w.y1, gradeId: null, schoolClassId: w.cls['1-S'] });
    expect(withClass.status).toBe(422);
  });

  describe('elective only, for a registered student', () => {
    const options = () => api(app, 'get', `/registration/elective-options?schoolYearId=${w.y1}`, fam.sid);
    const buy = (studentId: number, expectedTotalInCents: number) =>
      api(app, 'post', '/registration/elective-payments', fam.sid, { schoolYearId: w.y1, items: [{ studentId, electiveClassId: w.cls['E-open'] }], token: 'tok_approve', expectedTotalInCents }, { 'Idempotency-Key': `open-elective-${++n}` });

    it('offers electives to paid students without one, and buys one at the shown fee', async () => {
      const payment = await checkout([fam.kids[0]]);
      await pay(payment.id, { token: 'tok_approve', expectedTotalInCents: payment.grandTotal });
      await register(fam.kids[1]); // registered by staff, never paid: nothing to add an elective to
      const res = await options();
      expect(res.body).toEqual({ fee: 5000, students: [expect.objectContaining({ studentId: fam.kids[0], electiveClasses: [{ id: w.cls['E-open'], name: expect.any(String) }] })] });
      expect((await buy(fam.kids[0], 4000)).body.code).toBe('AMOUNT_CHANGED');
      expect((await buy(fam.kids[0], 5000)).body.result).toBe('PAID');
      expect((await options()).body.students).toEqual([]);
    });

    it('offers nothing once the school year is over', async () => {
      clock.set(new Date(dbDate('2027-07-01').getTime() + 19 * 3_600_000));
      await admin.session.updateMany({ data: { lastSeenAt: clock.now(), expiresAt: new Date(clock.now().getTime() + 3_600_000) } });
      expect((await options()).body.students).toEqual([]);
    });
  });
});
