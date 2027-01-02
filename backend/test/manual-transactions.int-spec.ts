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

describe('accounting: manual transactions (app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let w: World;
  let sidAcct: string;
  let acctPersonId: number;
  let family: { sid: string; parentId: number; kids: number[] };

  const body = (over: Record<string, unknown> = {}) => ({
    studentId: family.kids[0],
    transactionById: family.parentId,
    transactionType: 'Textbook Purchase',
    transactionDate: '2026-05-01',
    paymentMethod: 'Cash',
    amountInCents: 2500,
    note: 'workbook',
    ...over,
  });
  const create = (data: unknown, sid = sidAcct) => api(app, 'post', '/accounting/manual-transactions', sid, data);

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
    acctPersonId = (await admin.person.create({ data: { englishFirstName: 'Ann', englishLastName: 'Counter' } })).id;
    sidAcct = await personWithUser(admin, app, 'acct', 'Accounting Officer', acctPersonId);
    family = await parentFamily(admin, app, 'fam', [['A', 2020, 8]]);
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('requires permission: 401 anonymous, 403 for a parent', async () => {
    expect((await api(app, 'get', '/accounting/manual-transactions')).status).toBe(401);
    for (const [method, url, data] of [['get', '/accounting/manual-transactions', undefined], ['post', '/accounting/manual-transactions', body()], ['get', '/accounting/manual-transactions/1', undefined]] as const) {
      expect((await api(app, method, url, family.sid, data)).status).toBe(403);
    }
  });

  it('creates a transaction recorded by the accountant and shows it by id and in the list (newest first)', async () => {
    const first = await create(body());
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ studentId: family.kids[0], transactionById: family.parentId, recordedById: acctPersonId, transactionType: 'Textbook Purchase', transactionDate: '2026-05-01', paymentMethod: 'Cash', checkNumber: null, amountInCents: 2500, signedAmountInCents: 2500, note: 'workbook' });
    const refund = await create(body({ transactionType: 'Other Refund', paymentMethod: 'Check', checkNumber: '77', amountInCents: 1000 }));
    expect(refund.body.signedAmountInCents).toBe(-1000);
    const shown = await api(app, 'get', `/accounting/manual-transactions/${first.body.id}`, sidAcct);
    expect(shown.status).toBe(200);
    expect(shown.body.studentName).toBe('A Chen');
    const list = await api(app, 'get', '/accounting/manual-transactions', sidAcct);
    expect(list.body.map((t: { id: number }) => t.id)).toEqual([refund.body.id, first.body.id]);
    expect(await admin.auditLog.count({ where: { action: 'payments.manual_recorded' } })).toBe(2);
  });

  it('lists only transactions newer than the previous year early-registration start of the current year', async () => {
    await admin.schoolYear.update({ where: { id: w.y0 }, data: { previousSchoolYearId: (await admin.schoolYear.create({ data: { name: 'older', startDate: new Date('2024-09-01T00:00:00Z'), endDate: new Date('2025-06-01T00:00:00Z'), earlyRegistrationStartDate: new Date('2025-02-01T00:00:00Z') } })).id } });
    const old = await create(body());
    await admin.manualTransaction.update({ where: { id: old.body.id }, data: { updatedAt: new Date('2025-01-31T00:00:00Z') } });
    const recent = await create(body());
    const list = await api(app, 'get', '/accounting/manual-transactions', sidAcct);
    expect(list.body.map((t: { id: number }) => t.id)).toEqual([recent.body.id]);
  });

  it('validates: negative amount, unknown type or method, bad date, a check without number, missing student/transactionBy are 422', async () => {
    for (const bad of [{ amountInCents: -1 }, { amountInCents: 1.5 }, { transactionType: 'Withdrawal' }, { transactionType: 'Registration' }, { paymentMethod: 'Bitcoin' }, { transactionDate: '2026-13-40' }, { transactionDate: 'yesterday' }, { studentId: undefined }, { transactionById: undefined }]) {
      expect((await create(body(bad))).status).toBe(422);
    }
    const noNumber = await create(body({ paymentMethod: 'Check' }));
    expect(noNumber.status).toBe(422);
    expect(noNumber.body.details).toMatchObject({ checkNumber: 'REQUIRED' });
    expect(await admin.manualTransaction.count()).toBe(0);
  });

  it('404s an unknown student or person and an unknown transaction id; zero amounts are allowed', async () => {
    expect((await create(body({ studentId: 2_000_000_000 }))).status).toBe(404);
    expect((await create(body({ transactionById: 2_000_000_000 }))).status).toBe(404);
    expect((await api(app, 'get', '/accounting/manual-transactions/2000000000', sidAcct)).status).toBe(404);
    expect((await create(body({ amountInCents: 0 }))).status).toBe(201);
  });

  it('is append-only: no update or delete routes exist', async () => {
    const t = await create(body());
    expect((await api(app, 'patch', `/accounting/manual-transactions/${t.body.id}`, sidAcct, { amountInCents: 1 })).status).toBe(404);
    expect((await api(app, 'put', `/accounting/manual-transactions/${t.body.id}`, sidAcct, body())).status).toBe(404);
    expect((await api(app, 'delete', `/accounting/manual-transactions/${t.body.id}`, sidAcct)).status).toBe(404);
  });
});
