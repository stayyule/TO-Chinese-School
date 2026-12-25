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

describe('accounting: in-person registration payments (app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let w: World;
  let sidAcct: string;
  let acctPersonId: number;
  let mine: { sid: string; parentId: number; kids: number[] };

  const checkout = async (fam = mine, requestInPerson = true): Promise<number> => {
    const co = await api(app, 'post', '/registration/checkouts', fam.sid, { schoolYearId: w.y1, items: fam.kids.map((studentId) => ({ studentId, gradeId: w.g1, schoolClassType: 'S', electiveClassId: null })) });
    if (requestInPerson) await api(app, 'post', `/registration/payments/${co.body.id}/request-in-person`, fam.sid);
    return co.body.id;
  };
  const record = (id: number, body: unknown, sid = sidAcct) => api(app, 'post', `/accounting/in-person-payments/${id}/record`, sid, body);
  const queued = async () => (await admin.mailOutbox.findMany({ orderBy: { id: 'asc' } })).map((m) => ({ template: m.template, vars: m.vars as Record<string, string> }));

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
    acctPersonId = (await admin.person.create({ data: { englishFirstName: 'Ann', englishLastName: 'Counter', chineseName: '会计' } })).id;
    sidAcct = await personWithUser(admin, app, 'acct', 'Accounting Officer', acctPersonId);
    mine = await parentFamily(admin, app, 'mine', [['A', 2020, 8], ['B', 2020, 8]]);
    const address = await admin.address.create({ data: { email: 'mine@example.com' } });
    await admin.person.update({ where: { id: mine.parentId }, data: { addressId: address.id } });
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('refuses to record while an online charge is in flight or approved (409 PAYMENT_IN_PROGRESS), so the family cannot pay twice', async () => {
    for (const status of [null, 'APPROVED']) {
      const id = await checkout();
      await admin.gatewayTransaction.create({ data: { registrationPaymentId: id, amountInCents: 1, approvalStatus: status, createdAt: new Date(), updatedAt: new Date() } });
      const res = await record(id, { paymentMethod: 'Cash' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('PAYMENT_IN_PROGRESS');
      expect((await admin.registrationPayment.findUniqueOrThrow({ where: { id } })).paid).toBe(false);
      await admin.gatewayTransaction.deleteMany({ where: { registrationPaymentId: id } });
      await admin.studentFeePayment.deleteMany({ where: { registrationPaymentId: id } });
      await admin.registrationPayment.delete({ where: { id } });
    }
  });

  it('requires the in-person permissions: 401 anonymous, 403 for a parent and for the registration officer', async () => {
    const id = await checkout();
    const reg = await personWithUser(admin, app, 'reg', 'Registration Officer');
    expect((await api(app, 'get', '/accounting/in-person-payments')).status).toBe(401);
    for (const sid of [mine.sid, reg]) {
      expect((await api(app, 'get', '/accounting/in-person-payments', sid)).status).toBe(403);
      expect((await record(id, { paymentMethod: 'Cash' }, sid)).status).toBe(403);
      expect((await api(app, 'delete', `/accounting/in-person-payments/${id}`, sid)).status).toBe(403);
    }
  });

  it('lists unpaid in-person requests of current and future years with the payer, excluding online-only, paid and already registered ones', async () => {
    const requested = await checkout();
    const other = await parentFamily(admin, app, 'other', [['X', 2020, 8]]);
    await checkout(other, false); // online only: not listed
    const paid = await parentFamily(admin, app, 'paid', [['P', 2020, 8]]);
    const paidId = await checkout(paid);
    await admin.registrationPayment.update({ where: { id: paidId }, data: { paid: true } });
    const reg = await parentFamily(admin, app, 'reg2', [['R', 2020, 8]]);
    const regId = await checkout(reg);
    await admin.studentStatusFlag.create({ data: { studentId: reg.kids[0], schoolYearId: w.y1, registered: true } });
    expect(regId).toBeGreaterThan(0);
    const res = await api(app, 'get', '/accounting/in-person-payments', sidAcct);
    expect(res.status).toBe(200);
    expect(res.body.map((p: { id: number }) => p.id)).toEqual([requested]);
    expect(res.body[0]).toMatchObject({ requestInPerson: true, paid: false, grandTotal: 87500, payer: { id: mine.parentId } });
    expect(res.body[0].students).toHaveLength(2);
  });

  it('records a check payment: paid, transaction stored with the recorder, classes assigned, receipt queued, audited', async () => {
    const id = await checkout();
    const res = await record(id, { paymentMethod: 'Check', checkNumber: '1042', note: 'front desk' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id, paid: true, gateway: null });
    const tx = await admin.inPersonRegistrationTransaction.findFirstOrThrow({ where: { registrationPaymentId: id } });
    expect(tx).toMatchObject({ recordedById: acctPersonId, paymentMethod: 'Check', checkNumber: '1042', note: 'front desk' });
    expect(await admin.studentClassAssignment.count({ where: { studentId: { in: mine.kids }, schoolClassId: w.cls['1-S'] } })).toBe(2);
    expect(await admin.studentStatusFlag.count({ where: { studentId: { in: mine.kids }, registered: true } })).toBe(2);
    const mails = await queued();
    expect(mails.map((m) => m.template)).toEqual(['payment_confirmation']);
    expect(mails[0].vars.payment).toContain('CHECK # 1042');
    expect(mails[0].vars.payment).toContain('会计');
    expect(await admin.auditLog.count({ where: { action: 'payments.in_person_recorded', targetId: String(id) } })).toBe(1);
  });

  it('cash needs no check number; a check without one, an unknown method and a missing method are 422', async () => {
    const a = await checkout();
    const bad = await record(a, { paymentMethod: 'Check' });
    expect(bad.status).toBe(422);
    expect(bad.body.details).toMatchObject({ checkNumber: 'REQUIRED' });
    expect((await record(a, { paymentMethod: 'Bitcoin' })).status).toBe(422);
    expect((await record(a, {})).status).toBe(422);
    expect((await admin.registrationPayment.findUniqueOrThrow({ where: { id: a } })).paid).toBe(false);
    expect((await record(a, { paymentMethod: 'Cash' })).status).toBe(200);
  });

  it('recording twice is 409 PAYMENT_ALREADY_PAID and stores one transaction', async () => {
    const id = await checkout();
    await record(id, { paymentMethod: 'Cash' });
    const again = await record(id, { paymentMethod: 'Cash' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('PAYMENT_ALREADY_PAID');
    expect(await admin.inPersonRegistrationTransaction.count({ where: { registrationPaymentId: id } })).toBe(1);
  });

  it('refuses a payment nobody asked to pay in person (409), one with a registered student (409), and an unknown id (404)', async () => {
    const online = await checkout(mine, false);
    const notRequested = await record(online, { paymentMethod: 'Cash' });
    expect(notRequested.status).toBe(409);
    expect(notRequested.body.code).toBe('PAYMENT_NOT_REQUESTED');
    await api(app, 'post', `/registration/payments/${online}/request-in-person`, mine.sid);
    await admin.studentStatusFlag.create({ data: { studentId: mine.kids[0], schoolYearId: w.y1, registered: true } });
    const registered = await record(online, { paymentMethod: 'Cash' });
    expect(registered.status).toBe(409);
    expect(registered.body.code).toBe('STUDENT_ALREADY_REGISTERED');
    expect((await record(2_000_000_000, { paymentMethod: 'Cash' })).status).toBe(404);
  });

  it('removes an unpaid payment without gateway rows (204) and refuses paid or processed ones (409)', async () => {
    const id = await checkout();
    expect((await api(app, 'delete', '/accounting/in-person-payments/2000000000', sidAcct)).status).toBe(404);
    expect((await api(app, 'delete', `/accounting/in-person-payments/${id}`, sidAcct)).status).toBe(204);
    expect(await admin.registrationPayment.count()).toBe(0);
    expect(await admin.studentFeePayment.count()).toBe(0);
    expect(await admin.auditLog.count({ where: { action: 'payments.in_person_removed' } })).toBe(1);
    const processed = await checkout();
    await admin.gatewayTransaction.create({ data: { registrationPaymentId: processed, amountInCents: 1 } });
    const res = await api(app, 'delete', `/accounting/in-person-payments/${processed}`, sidAcct);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PAYMENT_PROCESSED');
    const paid = await checkout();
    await record(paid, { paymentMethod: 'Cash' });
    expect((await api(app, 'delete', `/accounting/in-person-payments/${paid}`, sidAcct)).status).toBe(409);
  });
});
