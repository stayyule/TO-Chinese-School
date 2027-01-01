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

describe('transaction history (app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let w: World;
  let fam: Awaited<ReturnType<typeof parentFamily>>;
  let other: Awaited<ReturnType<typeof parentFamily>>;
  let sidReg: string;
  let sidAcc: string;
  let paymentId: number;
  let manualId: number;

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
    await resetDatabase();
    await seed(admin);
    w = await buildWorld(admin);
    fam = await parentFamily(admin, app, 'thfam', [['Amy', 2020, 8]]);
    other = await parentFamily(admin, app, 'thother', [['Cat', 2020, 8]]);
    const person = async () => (await admin.person.create({ data: { englishFirstName: 'Off', englishLastName: 'Icer' } })).id;
    sidReg = await personWithUser(admin, app, 'threg', 'Registration Officer', await person());
    sidAcc = await personWithUser(admin, app, 'thacc', 'Accounting Officer', await person());
    const payment = await admin.registrationPayment.create({ data: { schoolYearId: w.y1, paidById: fam.parentId, paid: true, paidAt: clock.now(), grandTotalInCents: 42000, pvaDueInCents: 0, cccaDueInCents: 0, updatedAt: clock.now() } });
    paymentId = payment.id;
    await admin.studentFeePayment.create({ data: { registrationPaymentId: paymentId, studentId: fam.kids[0], registrationFeeInCents: 2000, tuitionInCents: 38000, bookChargeInCents: 2000 } });
    manualId = (
      await admin.manualTransaction.create({
        data: { studentId: fam.kids[0], transactionById: fam.parentId, amountInCents: 1500, transactionType: 'Other Refund', transactionDate: dbDate('2026-05-01'), paymentMethod: 'Cash', createdAt: clock.now(), updatedAt: clock.now() },
      })
    ).id;
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it("shows the registration office a student's paid payments and manual transactions", async () => {
    const res = await api(app, 'get', `/people/${fam.kids[0]}/transactions`, sidReg);
    expect(res.body.payments).toEqual([expect.objectContaining({ id: paymentId, grandTotal: 42000 })]);
    expect(res.body.manual).toEqual([expect.objectContaining({ id: manualId, signedAmountInCents: -1500 })]);
    expect((await api(app, 'get', `/people/${fam.kids[0]}/transactions`, fam.sid)).status).toBe(403);
    expect((await api(app, 'get', `/people/${fam.kids[0]}/transactions`, sidAcc)).status).toBe(403);
    expect((await api(app, 'get', '/people/999999/transactions', sidReg)).status).toBe(404);
  });

  it('lets registration and accounting read a paid payment, not parents', async () => {
    for (const sid of [sidReg, sidAcc]) {
      const res = await api(app, 'get', `/accounting/registration-payments/${paymentId}`, sid);
      expect(res.body).toMatchObject({ id: paymentId, payer: { id: fam.parentId } });
    }
    expect((await api(app, 'get', `/accounting/registration-payments/${paymentId}`, fam.sid)).status).toBe(403);
    await admin.registrationPayment.update({ where: { id: paymentId }, data: { paid: false } });
    expect((await api(app, 'get', `/accounting/registration-payments/${paymentId}`, sidAcc)).status).toBe(404);
  });

  it('shows parents only the manual transactions they paid', async () => {
    expect((await api(app, 'get', '/registration/manual-transactions', fam.sid)).body.map((m: { id: number }) => m.id)).toEqual([manualId]);
    expect((await api(app, 'get', `/registration/manual-transactions/${manualId}`, fam.sid)).body.id).toBe(manualId);
    expect((await api(app, 'get', '/registration/manual-transactions', other.sid)).body).toEqual([]);
    expect((await api(app, 'get', `/registration/manual-transactions/${manualId}`, other.sid)).status).toBe(404);
  });

  it('gives the Registration Officer the in-person and manual transaction pages, as the old system did', async () => {
    expect((await api(app, 'get', '/accounting/in-person-payments', sidReg)).status).toBe(200);
    expect((await api(app, 'get', '/accounting/manual-transactions', sidReg)).status).toBe(200);
  });
});
