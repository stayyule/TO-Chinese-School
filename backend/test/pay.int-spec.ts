import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { seed } from '../prisma/seed';
import { AppModule } from '../src/app.module';
import { Clock, FixedClock } from '../src/common/clock';
import { configureApp } from '../src/configure-app';
import { FakeGateway } from '../src/payments/gateway/fake-gateway';
import { PaymentGateway } from '../src/payments/gateway/payment-gateway';
import { ReconcileService } from '../src/payments/reconcile.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { appRoleUrl, resetDatabase, testDatabaseUrl } from './helpers/db';
import { due, api, buildWorld, parentFamily, personWithUser, SEASON_NOW, type World } from './helpers/registration-world';

const TOTAL = (2000 + 38000 + 2000) * 2 + 1500 + 2000; // two grade-1 students, regular season, plus both dues

describe('POST /registration/payments/:id/pay (fake gateway, app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let gateway: FakeGateway;
  let reconcile: ReconcileService;
  let w: World;
  let mine: { sid: string; parentId: number; kids: number[] };
  let theirs: { sid: string };
  let n = 0;

  const item = (studentId: number) => ({ studentId, gradeId: w.g1, schoolClassType: 'S', electiveClassId: null });
  const createPayment = async (sid = mine.sid, kids = mine.kids): Promise<number> => (await api(app, 'post', '/registration/checkouts', sid, { schoolYearId: w.y1, items: kids.map(item) })).body.id;
  const pay = async (sid: string, id: number, token: string, key: string | null = `key-${++n}`) =>
    api(app, 'post', `/registration/payments/${id}/pay`, sid, { token, expectedTotalInCents: await due(admin, id) }, key === null ? {} : { 'Idempotency-Key': key });
  const gatewayRows = (paymentId: number) => admin.gatewayTransaction.findMany({ where: { registrationPaymentId: paymentId }, orderBy: { id: 'asc' } });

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
    reconcile = app.get(ReconcileService);
  });

  beforeEach(async () => {
    clock.set(SEASON_NOW);
    gateway.reset();
    await resetDatabase();
    await seed(appPrisma);
    w = await buildWorld(admin);
    mine = await parentFamily(admin, app, 'mine', [['A', 2020, 8], ['B', 2020, 8]]);
    theirs = await parentFamily(admin, app, 'theirs', [['X', 2020, 8]]);
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('approved: marks the payment paid and stores one gateway row; the gateway order id is that row id', async () => {
    const id = await createPayment();
    const res = await pay(mine.sid, id, 'tok_approve');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ result: 'PAID', message: null, payment: { id, paid: true, grandTotal: TOTAL } });
    expect(res.body.payment.gateway).toMatchObject({ approvalStatus: 'APPROVED', creditCardType: 'Visa', creditCardLastDigits: '4242' });
    const rows = await gatewayRows(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ approvalStatus: 'APPROVED', amountInCents: TOTAL });
    expect(rows[0].approvalCode).toEqual(expect.any(String));
    expect(rows[0].referenceNumber).toBe(`FAKE-${rows[0].id}`);
    expect(gateway.charges).toEqual([{ orderId: rows[0].id, amountInCents: TOTAL, token: 'tok_approve' }]);
    expect((await admin.registrationPayment.findUniqueOrThrow({ where: { id } })).paid).toBe(true);
    expect(await admin.auditLog.count({ where: { action: 'payments.paid', targetId: String(id) } })).toBe(1);
  });

  it('declined: stays unpaid, and a retry with another token and a new key pays', async () => {
    const id = await createPayment();
    const declined = await pay(mine.sid, id, 'tok_decline');
    expect(declined.status).toBe(200);
    expect(declined.body).toMatchObject({ result: 'DECLINED', payment: { paid: false } });
    expect((await pay(mine.sid, id, 'tok_approve')).body.result).toBe('PAID');
    expect((await gatewayRows(id)).map((r) => r.approvalStatus)).toEqual(['DECLINED', 'APPROVED']);
  });

  it('held for review and unknown tokens are errors: unpaid, ERROR row, HELD_FOR_REVIEW recorded', async () => {
    const id = await createPayment();
    const held = await pay(mine.sid, id, 'tok_held');
    expect(held.body).toMatchObject({ result: 'ERROR', payment: { paid: false } });
    expect(held.body.message).toEqual(expect.any(String));
    expect((await pay(mine.sid, id, 'tok_error')).body.result).toBe('ERROR');
    const rows = await gatewayRows(id);
    expect(rows.map((r) => [r.approvalStatus, r.errorMessage])).toEqual([['ERROR', 'HELD_FOR_REVIEW'], ['ERROR', expect.any(String)]]);
  });

  it('a gateway exception leaves the row pending (approval_status null) with an error message and the payment unpaid', async () => {
    const id = await createPayment();
    const res = await pay(mine.sid, id, 'tok_throw');
    expect(res.body).toMatchObject({ result: 'PENDING', payment: { paid: false } }); // outcome unknown: not a definite error
    const [row] = await gatewayRows(id);
    expect(row.approvalStatus).toBeNull();
    expect(row.errorMessage).toEqual(expect.any(String));
  });

  it('the same Idempotency-Key twice charges once and returns the identical response', async () => {
    const id = await createPayment();
    const first = await pay(mine.sid, id, 'tok_approve', 'same-key');
    const second = await pay(mine.sid, id, 'tok_approve', 'same-key');
    expect(second.status).toBe(first.status);
    expect(second.body).toEqual(first.body);
    expect(await gatewayRows(id)).toHaveLength(1);
    expect(gateway.charges).toHaveLength(1);
  });

  it('two concurrent submits charge once; the other gets 409 IDEMPOTENCY_IN_PROGRESS', async () => {
    const id = await createPayment();
    gateway.delayMs = 250;
    const [a, b] = await Promise.all([pay(mine.sid, id, 'tok_approve', 'dup'), pay(mine.sid, id, 'tok_approve', 'dup')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((a.status === 409 ? a : b).body.code).toBe('IDEMPOTENCY_IN_PROGRESS');
    expect(gateway.charges).toHaveLength(1);
  });

  it('different keys on an unpaid payment: the second is refused (409 PAYMENT_IN_PROGRESS) while the first is in flight, one charge', async () => {
    const id = await createPayment();
    gateway.delayMs = 250;
    const [a, b] = await Promise.all([pay(mine.sid, id, 'tok_approve', 'tab-1'), pay(mine.sid, id, 'tok_approve', 'tab-2')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((a.status === 409 ? a : b).body.code).toBe('PAYMENT_IN_PROGRESS');
    expect(gateway.charges).toHaveLength(1);
    expect(await gatewayRows(id)).toHaveLength(1);
  });

  it('an unknown outcome blocks a new charge until reconcile resolves it, then paying works', async () => {
    const id = await createPayment();
    expect((await pay(mine.sid, id, 'tok_throw')).body.result).toBe('PENDING');
    const retry = await pay(mine.sid, id, 'tok_approve');
    expect(retry.status).toBe(409);
    expect(retry.body.code).toBe('PAYMENT_IN_PROGRESS');
    expect(gateway.charges).toHaveLength(1);
    clock.advanceMs(6 * 60_000);
    expect(await reconcile.run()).toEqual({ resolved: 1 });
    expect((await pay(mine.sid, id, 'tok_approve')).body).toMatchObject({ result: 'PAID' });
  });

  it('a charge that was approved but not yet settled blocks a new charge', async () => {
    const id = await createPayment();
    await admin.gatewayTransaction.create({ data: { registrationPaymentId: id, amountInCents: TOTAL, approvalStatus: 'APPROVED', createdAt: clock.now(), updatedAt: clock.now() } });
    const res = await pay(mine.sid, id, 'tok_approve');
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PAYMENT_IN_PROGRESS');
    expect(gateway.charges).toHaveLength(0);
  });

  it('two submits with different keys on a paid payment do not charge twice', async () => {
    const id = await createPayment();
    await pay(mine.sid, id, 'tok_approve');
    const again = await pay(mine.sid, id, 'tok_approve');
    expect(again.body).toMatchObject({ result: 'PAID' });
    expect(await gatewayRows(id)).toHaveLength(1);
  });

  it('requires the Idempotency-Key header (422) and charges nothing without it', async () => {
    const id = await createPayment();
    const res = await pay(mine.sid, id, 'tok_approve', null);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    expect(await gatewayRows(id)).toHaveLength(0);
  });

  it('404s another parent payment and 401s anonymous', async () => {
    const id = await createPayment();
    expect((await pay(theirs.sid, id, 'tok_approve')).status).toBe(404);
    expect((await api(app, 'post', `/registration/payments/${id}/pay`, undefined, { token: 'tok_approve', expectedTotalInCents: await due(admin, id) }, { 'Idempotency-Key': 'x' })).status).toBe(401);
    expect(await gatewayRows(id)).toHaveLength(0);
  });

  it('refuses a card-number-looking token and never stores the token', async () => {
    const id = await createPayment();
    const pan = await pay(mine.sid, id, '4111111111111111');
    expect(pan.status).toBe(422);
    for (const disguised of ['4111-1111-1111-1111', '4111 1111 1111 1111', '4111111111111111=2512', '4111.1111.1111.1111', '411111111111/1111']) {
      expect((await pay(mine.sid, id, disguised)).status).toBe(422);
    }
    expect(await gatewayRows(id)).toHaveLength(0);
    const ok = await pay(mine.sid, id, 'tok_approve');
    expect(JSON.stringify(ok.body)).not.toContain('tok_approve');
    const everything = [await admin.auditLog.findMany(), await admin.gatewayTransaction.findMany(), await admin.idempotencyKey.findMany({ select: { responseBody: true } })];
    const stored = JSON.stringify(everything, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
    expect(stored).not.toContain('tok_approve');
    expect(stored).not.toContain('4111111111111111');
  });

  it('422s when a student of the payment is already registered', async () => {
    const id = await createPayment();
    await admin.studentStatusFlag.create({ data: { studentId: mine.kids[0], schoolYearId: w.y1, registered: true } });
    const res = await pay(mine.sid, id, 'tok_approve');
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('STUDENT_ALREADY_REGISTERED');
    expect(await gatewayRows(id)).toHaveLength(0);
  });

  it('409 AMOUNT_CHANGED when the price moved since the page was shown: new breakdown, no charge, and paying again at the new amount works', async () => {
    clock.set(new Date('2026-03-15T19:00:00Z')); // early-registration price
    const sid = (await parentFamily(admin, app, 'early', [['E1', 2020, 8]])).sid;
    const kid = (await admin.person.findFirstOrThrow({ where: { englishFirstName: 'E1' } })).id;
    const id = await createPayment(sid, [kid]);
    const shown = (await api(app, 'get', `/registration/payments/${id}`, sid)).body;
    expect(shown.students[0].tuition).toBe(36000);
    clock.set(new Date('2026-05-01T19:00:00Z')); // after the early deadline
    const sid2 = await personWithUser(admin, app, 'early2', 'Student Parent', (await admin.registrationPayment.findUniqueOrThrow({ where: { id } })).paidById as number);
    const res = await pay(sid2, id, 'tok_approve');
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ result: 'AMOUNT_CHANGED', payment: { paid: false } });
    expect(res.body.payment.students[0].tuition).toBe(38000);
    expect(res.body.payment.grandTotal).toBe(shown.grandTotal + 2000);
    expect(await gatewayRows(id)).toHaveLength(0);
    expect((await admin.studentFeePayment.findFirstOrThrow({ where: { registrationPaymentId: id } })).tuitionInCents).toBe(38000);
    const again = await pay(sid2, id, 'tok_approve');
    expect(again.body).toMatchObject({ result: 'PAID', payment: { grandTotal: shown.grandTotal + 2000 } });
  });

  describe('totals of zero or below', () => {
    const zeroOut = async () => {
      await admin.schoolYear.update({ where: { id: w.y1 }, data: { registrationFeeInCents: 0, tuitionInCents: 0, earlyRegistrationTuitionInCents: 0, pvaMembershipDueInCents: 0, cccaMembershipDueInCents: 0 } });
      await admin.bookCharge.updateMany({ where: { schoolYearId: w.y1 }, data: { bookChargeInCents: 0 } });
    };

    it('a zero total skips the gateway and is marked paid (NO_CHARGE)', async () => {
      await zeroOut();
      const id = await createPayment();
      const res = await pay(mine.sid, id, 'tok_approve');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ result: 'NO_CHARGE', payment: { paid: true, grandTotal: 0 } });
      expect(await gatewayRows(id)).toHaveLength(0);
      expect(gateway.charges).toHaveLength(0);
    });

    it('a negative total is refused with 422 NEGATIVE_TOTAL and nothing is charged', async () => {
      await zeroOut();
      await admin.instructorAssignment.create({ data: { schoolYearId: w.y1, instructorId: mine.parentId, role: 'Primary Instructor' } });
      const id = await createPayment(mine.sid, [mine.kids[0]]);
      expect((await api(app, 'get', `/registration/payments/${id}`, mine.sid)).body.grandTotal).toBe(-10000);
      const res = await pay(mine.sid, id, 'tok_approve');
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('NEGATIVE_TOTAL');
      expect(await gatewayRows(id)).toHaveLength(0);
      expect((await admin.registrationPayment.findUniqueOrThrow({ where: { id } })).paid).toBe(false);
    });
  });

  describe('reconcile (the process died between the gateway approving and the local update)', () => {
    /** Simulates the crash: a pending row exists and the gateway charged it, but nothing was recorded locally. */
    const crashAfterCharge = async (id: number, token: string) => {
      const row = await admin.gatewayTransaction.create({ data: { registrationPaymentId: id, amountInCents: TOTAL, createdAt: clock.now(), updatedAt: clock.now() } });
      await gateway.charge({ token, amountInCents: TOTAL as never, orderId: row.id });
      return row.id;
    };

    it('marks the payment paid exactly once, and a second run is a no-op', async () => {
      const id = await createPayment();
      const rowId = await crashAfterCharge(id, 'tok_approve');
      expect(await reconcile.run()).toEqual({ resolved: 0 }); // too young: the original request may still be running
      clock.advanceMs(6 * 60_000);
      expect(await reconcile.run()).toEqual({ resolved: 1 });
      expect((await admin.registrationPayment.findUniqueOrThrow({ where: { id } })).paid).toBe(true);
      expect((await admin.gatewayTransaction.findUniqueOrThrow({ where: { id: rowId } })).approvalStatus).toBe('APPROVED');
      expect(await reconcile.run()).toEqual({ resolved: 0 });
      expect(await admin.auditLog.count({ where: { action: 'payments.paid', targetId: String(id) } })).toBe(1);
    });

    it('records DECLINED as declined and leaves the payment unpaid', async () => {
      const id = await createPayment();
      const rowId = await crashAfterCharge(id, 'tok_decline');
      clock.advanceMs(6 * 60_000);
      await reconcile.run();
      expect((await admin.gatewayTransaction.findUniqueOrThrow({ where: { id: rowId } })).approvalStatus).toBe('DECLINED');
      expect((await admin.registrationPayment.findUniqueOrThrow({ where: { id } })).paid).toBe(false);
    });

    it('records ERROR NO_GATEWAY_RECORD when the gateway never saw the order', async () => {
      const id = await createPayment();
      const row = await admin.gatewayTransaction.create({ data: { registrationPaymentId: id, amountInCents: TOTAL, createdAt: clock.now(), updatedAt: clock.now() } });
      clock.advanceMs(6 * 60_000);
      await reconcile.run();
      expect(await admin.gatewayTransaction.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ approvalStatus: 'ERROR', errorMessage: 'NO_GATEWAY_RECORD' });
      expect((await admin.registrationPayment.findUniqueOrThrow({ where: { id } })).paid).toBe(false);
    });
  });
});
