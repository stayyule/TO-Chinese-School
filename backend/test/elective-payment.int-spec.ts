import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { seed } from '../prisma/seed';
import { AuditService } from '../src/audit/audit.service';
import { AppModule } from '../src/app.module';
import { Clock, FixedClock } from '../src/common/clock';
import { configureApp } from '../src/configure-app';
import { FakeGateway } from '../src/payments/gateway/fake-gateway';
import { PaymentGateway } from '../src/payments/gateway/payment-gateway';
import { PrismaService } from '../src/prisma/prisma.service';
import { appRoleUrl, resetDatabase, testDatabaseUrl } from './helpers/db';
import { api, buildWorld, parentFamily, SEASON_NOW, type World } from './helpers/registration-world';

describe('POST /registration/elective-payments (fake gateway, app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let gateway: FakeGateway;
  let w: World;
  let mine: { sid: string; parentId: number; kids: number[] };
  let theirs: { sid: string; kids: number[] };
  let paymentId: number;
  let n = 0;

  const submit = (sid: string, items: unknown[], token = 'tok_approve', key: string | null = `ek-${++n}`) =>
    api(app, 'post', '/registration/elective-payments', sid, { schoolYearId: w.y1, expectedTotalInCents: 5000, token, items }, key === null ? {} : { 'Idempotency-Key': key });
  const elective = (studentId: number, electiveClassId = w.cls['E-open']) => ({ studentId, electiveClassId });

  /** A registered, paid student with a class assignment and a preference (no elective yet). */
  async function registeredStudent(studentId: number, parentId: number): Promise<number> {
    const pay = await admin.registrationPayment.create({ data: { schoolYearId: w.y1, paidById: parentId, paid: true, pvaDueInCents: 0, cccaDueInCents: 0, grandTotalInCents: 42000 } });
    await admin.studentFeePayment.create({ data: { registrationPaymentId: pay.id, studentId, registrationFeeInCents: 2000, tuitionInCents: 38000, bookChargeInCents: 2000 } });
    await admin.studentStatusFlag.create({ data: { studentId, schoolYearId: w.y1, registered: true } });
    await admin.studentClassAssignment.create({ data: { studentId, gradeId: w.g1, schoolYearId: w.y1, schoolClassId: w.cls['1-S'] } });
    await admin.registrationPreference.create({ data: { studentId, schoolYearId: w.y1, gradeId: w.g1, schoolClassType: 'S' } });
    return pay.id;
  }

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
    gateway = app.get(PaymentGateway) as FakeGateway;
  });

  beforeEach(async () => {
    clock.set(SEASON_NOW);
    gateway.reset();
    await resetDatabase();
    await seed(appPrisma);
    w = await buildWorld(admin);
    mine = await parentFamily(admin, app, 'mine', [['A', 2020, 8], ['B', 2020, 8]]);
    theirs = await parentFamily(admin, app, 'theirs', [['X', 2020, 8]]);
    paymentId = await registeredStudent(mine.kids[0], mine.parentId);
    await registeredStudent(theirs.kids[0], (await admin.family.findFirstOrThrow({ where: { familiesChildren: { some: { childId: theirs.kids[0] } } } })).parentOneId as number);
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('refuses a second elective for a student who already has one (422 ELECTIVE_ALREADY_CHOSEN), no charge', async () => {
    await admin.studentClassAssignment.updateMany({ where: { studentId: mine.kids[0] }, data: { electiveClassId: w.cls['E-open'] } });
    const res = await submit(mine.sid, [elective(mine.kids[0])]);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('ELECTIVE_ALREADY_CHOSEN');
    expect(gateway.charges).toHaveLength(0);
  });

  it('refuses while another charge on the payment is in flight (409 PAYMENT_IN_PROGRESS)', async () => {
    await admin.gatewayTransaction.create({ data: { registrationPaymentId: paymentId, amountInCents: 5000, createdAt: clock.now(), updatedAt: clock.now() } });
    const res = await submit(mine.sid, [elective(mine.kids[0])]);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PAYMENT_IN_PROGRESS');
    expect(gateway.charges).toHaveLength(0);
  });

  it('an approved charge is recorded durably even when applying the elective fails afterwards', async () => {
    jest.spyOn(app.get(AuditService), 'record').mockRejectedValueOnce(new Error('db down')); // the first audit write is inside the apply transaction
    const res = await submit(mine.sid, [elective(mine.kids[0])]);
    expect(res.status).toBe(500);
    const rows = await admin.gatewayTransaction.findMany({ where: { registrationPaymentId: paymentId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].approvalStatus).toBe('APPROVED'); // not rolled back: the money is on record, reconcile will not misread it
    expect(await admin.mailOutbox.count({ where: { template: 'ops_alert' } })).toBeGreaterThan(0);
  });

  it('charges the year elective fee once and applies the elective to the fee row, payment total, preference and assignment', async () => {
    const res = await submit(mine.sid, [elective(mine.kids[0])]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ result: 'PAID', paid: [{ studentId: mine.kids[0], amount: 5000 }], message: null });
    const rows = await admin.gatewayTransaction.findMany({ where: { registrationPaymentId: paymentId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ approvalStatus: 'APPROVED', amountInCents: 5000 });
    expect(gateway.charges).toEqual([{ orderId: rows[0].id, amountInCents: 5000, token: 'tok_approve' }]);
    expect((await admin.studentFeePayment.findFirstOrThrow({ where: { registrationPaymentId: paymentId } })).electiveClassFeeInCents).toBe(5000);
    expect((await admin.registrationPayment.findUniqueOrThrow({ where: { id: paymentId } })).grandTotalInCents).toBe(47000);
    expect(await admin.registrationPreference.findFirstOrThrow({ where: { studentId: mine.kids[0] } })).toMatchObject({ electiveClassId: w.cls['E-open'], reRegisterElectiveClassId: w.cls['E-open'] });
    expect((await admin.studentClassAssignment.findFirstOrThrow({ where: { studentId: mine.kids[0] } })).electiveClassId).toBe(w.cls['E-open']);
    expect(await admin.auditLog.count({ where: { action: 'payments.elective_paid' } })).toBe(1);
  });

  it('a replay with the same Idempotency-Key charges once', async () => {
    const first = await submit(mine.sid, [elective(mine.kids[0])], 'tok_approve', 'same');
    const second = await submit(mine.sid, [elective(mine.kids[0])], 'tok_approve', 'same');
    expect(second.body).toEqual(first.body);
    expect(gateway.charges).toHaveLength(1);
    expect((await admin.registrationPayment.findUniqueOrThrow({ where: { id: paymentId } })).grandTotalInCents).toBe(47000);
  });

  it('a decline changes nothing and reports DECLINED', async () => {
    const res = await submit(mine.sid, [elective(mine.kids[0])], 'tok_decline');
    expect(res.body).toMatchObject({ result: 'DECLINED', paid: [] });
    expect((await admin.registrationPayment.findUniqueOrThrow({ where: { id: paymentId } })).grandTotalInCents).toBe(42000);
    expect((await admin.studentClassAssignment.findFirstOrThrow({ where: { studentId: mine.kids[0] } })).electiveClassId).toBeNull();
    expect((await admin.gatewayTransaction.findMany()).map((g) => g.approvalStatus)).toEqual(['DECLINED']);
  });

  it('422 STUDENT_NOT_REGISTERED for a student who has not paid, and nothing is charged', async () => {
    const res = await submit(mine.sid, [elective(mine.kids[1])]);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('STUDENT_NOT_REGISTERED');
    expect(gateway.charges).toHaveLength(0);
  });

  it('404s a student of another family', async () => {
    expect((await submit(mine.sid, [elective(theirs.kids[0])])).status).toBe(404);
    expect(gateway.charges).toHaveLength(0);
  });

  it('422 INVALID_CHOICE for an inactive class, a class that is not an elective, or a full elective', async () => {
    await admin.schoolClassActiveFlag.updateMany({ where: { schoolClassId: w.cls['E-open'] }, data: { active: false } });
    for (const classId of [w.cls['E-open'], w.cls['1-S'], 999_999]) {
      const res = await submit(mine.sid, [elective(mine.kids[0], classId)]);
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('INVALID_CHOICE');
    }
    await admin.schoolClassActiveFlag.updateMany({ where: { schoolClassId: w.cls['E-open'] }, data: { active: true } });
    await admin.schoolClass.update({ where: { id: w.cls['E-open'] }, data: { maxSize: 1 } });
    await admin.studentClassAssignment.updateMany({ where: { studentId: theirs.kids[0] }, data: { electiveClassId: w.cls['E-open'] } });
    expect((await submit(mine.sid, [elective(mine.kids[0])])).body.code).toBe('INVALID_CHOICE');
    expect(gateway.charges).toHaveLength(0);
  });

  it('takes one student per request (a gateway token is single-use), requires the key and the permission', async () => {
    expect((await submit(mine.sid, [elective(mine.kids[0]), elective(mine.kids[1])])).status).toBe(422);
    expect((await submit(mine.sid, [])).status).toBe(422);
    const noKey = await submit(mine.sid, [elective(mine.kids[0])], 'tok_approve', null);
    expect(noKey.status).toBe(422);
    expect(noKey.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect((await api(app, 'post', '/registration/elective-payments', undefined, { schoolYearId: w.y1, expectedTotalInCents: 5000, token: 'tok_approve', items: [elective(mine.kids[0])] }, { 'Idempotency-Key': 'x' })).status).toBe(401);
    expect(gateway.charges).toHaveLength(0);
  });
});
