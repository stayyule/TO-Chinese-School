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
import { PrismaService } from '../src/prisma/prisma.service';
import { appRoleUrl, resetDatabase, testDatabaseUrl } from './helpers/db';
import { due, api, buildWorld, parentFamily, SEASON_NOW, type World } from './helpers/registration-world';

describe('mail queued around payments (app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let gateway: FakeGateway;
  let w: World;
  let n = 0;

  const queued = async () => (await admin.mailOutbox.findMany({ orderBy: { id: 'asc' } })).map((m) => ({ template: m.template, to: m.toAddress, vars: m.vars as Record<string, string> }));
  const templates = async () => (await queued()).map((m) => m.template);

  async function family(username: string, email: string | null = 'parent@example.com') {
    const fam = await parentFamily(admin, app, username, [['K1', 2020, 8]]);
    if (email) {
      const address = await admin.address.create({ data: { email } });
      await admin.person.update({ where: { id: fam.parentId }, data: { addressId: address.id } });
    }
    return fam;
  }
  async function payFor(fam: { sid: string; kids: number[] }, token = 'tok_approve') {
    const co = await api(app, 'post', '/registration/checkouts', fam.sid, { schoolYearId: w.y1, items: fam.kids.map((studentId) => ({ studentId, gradeId: w.g1, schoolClassType: 'S', electiveClassId: null })) });
    expect(co.status).toBe(201);
    return api(app, 'post', `/registration/payments/${co.body.id}/pay`, fam.sid, { token, expectedTotalInCents: await due(admin, co.body.id) }, { 'Idempotency-Key': `mail-${++n}` });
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
    await admin.schoolYear.update({ where: { id: w.y1 }, data: { registrationEndDate: new Date('2026-12-31T00:00:00Z') } });
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('early in the season: only the receipt, to the payer, with the Chinese student name, the total and the card', async () => {
    const res = await payFor(await family('early'));
    expect(res.body.result).toBe('PAID');
    const mails = await queued();
    expect(mails.map((m) => m.template)).toEqual(['payment_confirmation']);
    expect(mails[0].to).toBe('parent@example.com');
    expect(mails[0].vars.students).toContain('陈K1');
    expect(mails[0].vars.total).toBe('$455.00'); // 20 + 380 + 20 for the student, plus 15 PVA and 20 CCCA dues
  });

  it('one day before school starts: receipt and text-book notice, no staff notice', async () => {
    clock.set(new Date('2026-09-05T19:00:00Z')); // Pacific noon, school starts 2026-09-06
    await payFor(await family('eve'));
    const mails = await queued();
    expect(mails.map((m) => m.template)).toEqual(['payment_confirmation', 'text_book_notification']);
    expect(mails[1].to).toBe('academic-book@to-cs.org');
    expect(mails[1].vars.students).toContain('陈K1');
    expect(mails[1].vars.students).toContain('班1-S(1-S)');
  });

  it('after school has started: receipt, text-book notice and registration staff notice', async () => {
    clock.set(new Date('2026-09-07T19:00:00Z'));
    await payFor(await family('late'));
    const mails = await queued();
    expect(mails.map((m) => m.template)).toEqual(['payment_confirmation', 'text_book_notification', 'registration_staff_notification']);
    expect(mails[2].to).toBe('registration@to-cs.org');
  });

  it('a decline queues nothing; an error or a held payment queues a card error alert to engineering; an exception an ops alert', async () => {
    await payFor(await family('declined'), 'tok_decline');
    expect(await templates()).toEqual([]);
    await payFor(await family('error'), 'tok_error');
    await payFor(await family('held'), 'tok_held');
    await payFor(await family('thrown'), 'tok_throw');
    const mails = await queued();
    expect(mails.map((m) => m.template)).toEqual(['card_error_alert', 'card_error_alert', 'ops_alert']);
    expect(mails.every((m) => m.to === 'engineering@to-cs.org')).toBe(true);
    expect(mails[0].vars.details).toMatch(/paymentId/);
    expect(JSON.stringify(mails)).not.toContain('tok_');
  });

  it('a payer without an email address gets no receipt, and the skip is audited', async () => {
    await payFor(await family('noaddr', null));
    expect(await templates()).toEqual([]);
    expect(await admin.auditLog.count({ where: { action: 'mail.receipt_skipped_no_address' } })).toBe(1);
  });

  it('an elective-only payment queues a receipt but no text-book or staff notice', async () => {
    clock.set(new Date('2026-09-07T19:00:00Z'));
    const fam = await family('elective');
    await payFor(fam);
    await admin.mailOutbox.deleteMany();
    const res = await api(app, 'post', '/registration/elective-payments', fam.sid, { schoolYearId: w.y1, expectedTotalInCents: 5000, token: 'tok_approve', items: [{ studentId: fam.kids[0], electiveClassId: w.cls['E-open'] }] }, { 'Idempotency-Key': 'el-1' });
    expect(res.body.result).toBe('PAID');
    const mails = await queued();
    expect(mails.map((m) => m.template)).toEqual(['payment_confirmation']);
    expect(mails[0].vars.total).toBe('$50.00');
  });
});
