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

describe('accounting: payment reports (app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let w: World;
  let sidAcct: string;
  let fam: { sid: string; parentId: number; kids: number[] };

  const payment = async (opts: { paid?: boolean; updatedAt?: string; yearId?: number; pva?: number; ccca?: number; fee?: Partial<{ reg: number; tuition: number; elective: number; book: number }> }) => {
    const p = await admin.registrationPayment.create({
      data: { schoolYearId: opts.yearId ?? w.y1, paidById: fam.parentId, paid: opts.paid ?? true, pvaDueInCents: opts.pva ?? 0, cccaDueInCents: opts.ccca ?? 0, grandTotalInCents: 1, updatedAt: new Date(opts.updatedAt ?? '2026-05-01T20:00:00Z') },
    });
    await admin.studentFeePayment.create({
      data: { registrationPaymentId: p.id, studentId: fam.kids[0], registrationFeeInCents: opts.fee?.reg ?? 0, tuitionInCents: opts.fee?.tuition ?? 0, electiveClassFeeInCents: opts.fee?.elective ?? 0, bookChargeInCents: opts.fee?.book ?? 0 },
    });
    return p.id;
  };
  const byDate = (date: string, sid = sidAcct) => api(app, 'get', `/accounting/reports/payments-by-date?date=${date}`, sid);
  const ids = (res: { body: Array<{ id: number }> }) => res.body.map((p) => p.id);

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
    sidAcct = await personWithUser(admin, app, 'acct', 'Accounting Officer');
    fam = await parentFamily(admin, app, 'fam', [['A', 2020, 8]]);
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('requires reports.payments.view (401 / 403) and validates the query', async () => {
    expect((await api(app, 'get', '/accounting/reports/payments-by-date?date=2026-05-01')).status).toBe(401);
    expect((await byDate('2026-05-01', fam.sid)).status).toBe(403);
    expect((await api(app, 'get', `/accounting/reports/charges-collected?schoolYearId=${w.y1}`, fam.sid)).status).toBe(403);
    expect((await byDate('not-a-date')).status).toBe(422);
    expect((await byDate('2026-02-30')).status).toBe(422);
    expect((await api(app, 'get', '/accounting/reports/charges-collected', sidAcct)).status).toBe(422);
    expect((await api(app, 'get', '/accounting/reports/charges-collected?schoolYearId=2000000000', sidAcct)).status).toBe(404);
  });

  it('payments-by-date returns paid payments of that Pacific day only, newest first, with payer and gateway reference', async () => {
    const early = await payment({ updatedAt: '2026-05-01T07:00:00Z' }); // 00:00 PDT, first instant of the day
    const late = await payment({ updatedAt: '2026-05-02T06:59:59Z' }); // 23:59:59 PDT, last instant of the day
    await payment({ updatedAt: '2026-05-01T06:59:59Z' }); // the day before
    await payment({ updatedAt: '2026-05-02T07:00:00Z' }); // the day after
    await payment({ paid: false, updatedAt: '2026-05-01T20:00:00Z' }); // unpaid
    await admin.gatewayTransaction.create({ data: { registrationPaymentId: late, amountInCents: 1, approvalStatus: 'APPROVED', referenceNumber: 'REF-9', creditCardType: 'Visa', creditCardLastDigits: '4242' } });
    const res = await byDate('2026-05-01');
    expect(res.status).toBe(200);
    expect(ids(res)).toEqual([late, early]);
    expect(res.body[0]).toMatchObject({ paid: true, payer: { id: fam.parentId }, gateway: { referenceNumber: 'REF-9' } });
  });

  it('splits Pacific days correctly in winter and on the two daylight-saving changes', async () => {
    const cases: Array<[string, string, string]> = [
      ['2027-01-15', '2027-01-16T07:59:59Z', '2027-01-16T08:00:00Z'], // PST: UTC-8
      ['2027-03-14', '2027-03-15T06:59:59Z', '2027-03-15T07:00:00Z'], // spring forward: a 23-hour day
      ['2027-11-07', '2027-11-08T07:59:59Z', '2027-11-08T08:00:00Z'], // fall back: a 25-hour day
    ];
    for (const [day, lastInstant, firstOfNext] of cases) {
      const inside = await payment({ updatedAt: lastInstant });
      const outside = await payment({ updatedAt: firstOfNext });
      const res = await byDate(day);
      expect(ids(res)).toContain(inside);
      expect(ids(res)).not.toContain(outside);
    }
  });

  it('charges-collected sums the fee rows and dues of paid payments of the year only', async () => {
    await payment({ fee: { reg: 2000, tuition: 38000, elective: 5000, book: 2000 }, pva: 1500, ccca: 2000 });
    await payment({ fee: { reg: 2000, tuition: -1000, elective: 0, book: 2000 }, pva: 0, ccca: 0 });
    await payment({ paid: false, fee: { reg: 99999 }, pva: 99999 });
    await payment({ yearId: w.y0, fee: { reg: 88888 }, pva: 88888 });
    const res = await api(app, 'get', `/accounting/reports/charges-collected?schoolYearId=${w.y1}`, sidAcct);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ schoolYearId: w.y1, registrationFee: 4000, tuition: 37000, electiveClassFee: 5000, bookCharge: 4000, pvaDue: 1500, cccaDue: 2000 });
  });

  it('manual transactions are not part of either report', async () => {
    await admin.manualTransaction.create({ data: { studentId: fam.kids[0], transactionById: fam.parentId, amountInCents: 5000, transactionType: 'Other Payment', transactionDate: new Date('2026-05-01T00:00:00Z'), paymentMethod: 'Cash' } });
    expect((await byDate('2026-05-01')).body).toEqual([]);
    const res = await api(app, 'get', `/accounting/reports/charges-collected?schoolYearId=${w.y1}`, sidAcct);
    expect(res.body).toMatchObject({ registrationFee: 0, tuition: 0, pvaDue: 0 });
  });
});
