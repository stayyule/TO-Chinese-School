import 'reflect-metadata';
import { INestApplication, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { ROLE_GRANTS, seed } from '../prisma/seed';
import { ACCESS_RULE, type AccessRule } from '../src/access/permission.decorators';
import { SUPER_USER_ROLE } from '../src/access/permission-codes';
import { AppModule } from '../src/app.module';
import { Clock, FixedClock } from '../src/common/clock';
import { configureApp } from '../src/configure-app';
import { FakeGateway } from '../src/payments/gateway/fake-gateway';
import { PaymentGateway } from '../src/payments/gateway/payment-gateway';
import { PrismaService } from '../src/prisma/prisma.service';
import { appRoleUrl, resetDatabase, testDatabaseUrl } from './helpers/db';
import { due, api, buildWorld, parentFamily, personWithUser, SEASON_NOW, type World } from './helpers/registration-world';

const PHASE2_CODE = /^(registration\.(self|assignments)\.|payments\.|reports\.payments\.)/;

describe('phase 2 end to end (fake gateway, frozen clock, app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let gateway: FakeGateway;
  let w: World;
  let sidAcct: string;
  let sidReg: string;

  const items = (kids: number[]) => kids.map((studentId) => ({ studentId, gradeId: w.g1, schoolClassType: 'S', electiveClassId: null }));
  const withEmail = async (personId: number, email: string): Promise<void> => {
    const address = await admin.address.create({ data: { email } });
    await admin.person.update({ where: { id: personId }, data: { addressId: address.id } });
  };
  const classOf = async (studentId: number) => (await admin.studentClassAssignment.findFirst({ where: { studentId, schoolYearId: w.y1 } }))?.schoolClassId ?? null;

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
    const acct = await admin.person.create({ data: { englishFirstName: 'Ann', englishLastName: 'Counter' } });
    sidAcct = await personWithUser(admin, app, 'acct', 'Accounting Officer', acct.id);
    const reg = await admin.person.create({ data: { englishFirstName: 'Rae', englishLastName: 'Office' } });
    sidReg = await personWithUser(admin, app, 'reg', 'Registration Officer', reg.id);
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('two families register (online and in person), accounting and the registration office see the results, a replayed key charges nothing', async () => {
    // Family one: three children, pays online after one decline.
    const one = await parentFamily(admin, app, 'one', [['A1', 2020, 8], ['A2', 2020, 8], ['A3', 2020, 8]]);
    await withEmail(one.parentId, 'one@example.com');
    const options = await api(app, 'get', `/registration/options?schoolYearId=${w.y1}`, one.sid);
    expect(options.status).toBe(200);
    expect(options.body.students).toHaveLength(3);

    const co = await api(app, 'post', '/registration/checkouts', one.sid, { schoolYearId: w.y1, items: items(one.kids) });
    expect(co.status).toBe(201);
    const idOne: number = co.body.id;
    expect((await api(app, 'get', `/registration/payments/${idOne}`, one.sid)).body).toMatchObject({ id: idOne, paid: false });

    const declined = await api(app, 'post', `/registration/payments/${idOne}/pay`, one.sid, { token: 'tok_decline', expectedTotalInCents: await due(admin, idOne) }, { 'Idempotency-Key': 'one-1' });
    expect(declined.body).toMatchObject({ result: 'DECLINED' });
    expect((await admin.registrationPayment.findUniqueOrThrow({ where: { id: idOne } })).paid).toBe(false);
    expect(await admin.studentClassAssignment.count()).toBe(0);

    const approved = await api(app, 'post', `/registration/payments/${idOne}/pay`, one.sid, { token: 'tok_approve', expectedTotalInCents: await due(admin, idOne) }, { 'Idempotency-Key': 'one-2' });
    expect(approved.body).toMatchObject({ result: 'PAID', payment: { id: idOne, paid: true } });
    const paidOne = approved.body.payment;
    for (const kid of one.kids) expect(await classOf(kid)).toBe(w.cls['1-S']);
    expect((await admin.mailOutbox.findMany()).map((m) => m.template)).toContain('payment_confirmation');

    // Family two: one child, asks to pay in person; accounting records the cash.
    const two = await parentFamily(admin, app, 'two', [['B1', 2020, 8]]);
    await withEmail(two.parentId, 'two@example.com');
    const coTwo = await api(app, 'post', '/registration/checkouts', two.sid, { schoolYearId: w.y1, items: items(two.kids) });
    const idTwo: number = coTwo.body.id;
    expect((await api(app, 'post', `/registration/payments/${idTwo}/request-in-person`, two.sid)).status).toBe(200);
    const pending = await api(app, 'get', '/accounting/in-person-payments', sidAcct);
    expect(pending.body.map((p: { id: number }) => p.id)).toEqual([idTwo]);
    const recorded = await api(app, 'post', `/accounting/in-person-payments/${idTwo}/record`, sidAcct, { paymentMethod: 'Cash' });
    expect(recorded.status).toBe(200);
    expect(recorded.body).toMatchObject({ id: idTwo, paid: true });
    expect(await classOf(two.kids[0])).toBe(w.cls['1-S']);

    // Accounting reports: both payments are listed for the Pacific date, and the sums equal the stored fee rows.
    const byDate = await api(app, 'get', '/accounting/reports/payments-by-date?date=2026-05-01', sidAcct);
    expect(byDate.status).toBe(200);
    expect(byDate.body.map((p: { id: number }) => p.id).sort()).toEqual([idOne, idTwo].sort());
    const sum = (key: 'registrationFee' | 'tuition' | 'electiveClassFee' | 'bookCharge') =>
      [paidOne, recorded.body].flatMap((p: { students: Record<string, number>[] }) => p.students).reduce((n, s) => n + s[key], 0);
    const charges = await api(app, 'get', `/accounting/reports/charges-collected?schoolYearId=${w.y1}`, sidAcct);
    expect(charges.body).toEqual({
      schoolYearId: w.y1,
      registrationFee: sum('registrationFee'),
      tuition: sum('tuition'),
      electiveClassFee: sum('electiveClassFee'),
      bookCharge: sum('bookCharge'),
      pvaDue: paidOne.pvaDue + recorded.body.pvaDue,
      cccaDue: paidOne.cccaDue + recorded.body.cccaDue,
    });
    expect(charges.body.registrationFee).toBeGreaterThan(0);

    // The registration office: a registered student without a class shows in the queue and is placed by hand.
    const stray = (await admin.person.create({ data: { englishFirstName: 'Stray', englishLastName: 'Kid', gender: 'M', birthYear: 2020, birthMonth: 8 } })).id;
    await admin.studentStatusFlag.create({ data: { studentId: stray, schoolYearId: w.y1, registered: true } });
    await admin.studentClassAssignment.create({ data: { studentId: stray, gradeId: w.g1, schoolYearId: w.y1, schoolClassId: null } });
    const queue = await api(app, 'get', `/registration-office/unassigned?schoolYearId=${w.y1}`, sidReg);
    expect(queue.body.map((s: { studentId: number }) => s.studentId)).toEqual([stray]);
    const placed = await api(app, 'put', `/registration-office/students/${stray}/assignment`, sidReg, { schoolYearId: w.y1, gradeId: w.g1, schoolClassId: w.cls['1-S'], electiveClassId: null });
    expect(placed.status).toBe(200);
    expect(await classOf(stray)).toBe(w.cls['1-S']);
    const counts = await api(app, 'get', `/registration-office/class-counts?schoolYearId=${w.y1}`, sidReg);
    expect(counts.body.unassigned).toBe(0);
    expect(counts.body.grades.find((g: { gradeId: number }) => g.gradeId === w.g1).count).toBe(5);

    // Replaying the first family's approved key returns the stored response and never reaches the gateway again.
    const rowsBefore = await admin.gatewayTransaction.count({ where: { registrationPaymentId: idOne } });
    const replay = await api(app, 'post', `/registration/payments/${idOne}/pay`, one.sid, { token: 'tok_approve', expectedTotalInCents: await due(admin, idOne) }, { 'Idempotency-Key': 'one-2' });
    expect(replay.body).toEqual(approved.body);
    expect(await admin.gatewayTransaction.count({ where: { registrationPaymentId: idOne } })).toBe(rowsBefore);
  });

  it('IDOR: another family gets 404 on checkout (student of another family), show, delete, request-in-person and pay', async () => {
    const mine = await parentFamily(admin, app, 'mine', [['M1', 2020, 8]]);
    const theirs = await parentFamily(admin, app, 'theirs', [['T1', 2020, 8]]);
    const id: number = (await api(app, 'post', '/registration/checkouts', mine.sid, { schoolYearId: w.y1, items: items(mine.kids) })).body.id;
    expect((await api(app, 'post', '/registration/checkouts', theirs.sid, { schoolYearId: w.y1, items: items(mine.kids) })).status).toBe(404);
    expect((await api(app, 'get', `/registration/payments/${id}`, theirs.sid)).status).toBe(404);
    expect((await api(app, 'delete', `/registration/payments/${id}`, theirs.sid)).status).toBe(404);
    expect((await api(app, 'post', `/registration/payments/${id}/request-in-person`, theirs.sid)).status).toBe(404);
    expect((await api(app, 'post', `/registration/payments/${id}/pay`, theirs.sid, { token: 'tok_approve', expectedTotalInCents: await due(admin, id) }, { 'Idempotency-Key': 'idor-1' })).status).toBe(404);
    expect((await api(app, 'get', `/registration/my-assignments?schoolYearId=${w.y1}`, theirs.sid)).body).not.toContainEqual(expect.objectContaining({ studentId: mine.kids[0] }));
  });
});

interface RouteInfo {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  code: string;
  label: string;
}

const METHODS: Partial<Record<RequestMethod, RouteInfo['method']>> = {
  [RequestMethod.GET]: 'get',
  [RequestMethod.POST]: 'post',
  [RequestMethod.PUT]: 'put',
  [RequestMethod.PATCH]: 'patch',
  [RequestMethod.DELETE]: 'delete',
};

/** Every route of the running app guarded by a phase 2 permission code, read from the controllers' metadata. */
function phase2Routes(app: INestApplication): RouteInfo[] {
  const scanner = new MetadataScanner();
  const out: RouteInfo[] = [];
  for (const wrapper of app.get(DiscoveryService).getControllers()) {
    const type = wrapper.metatype as (new (...args: never[]) => unknown) | null;
    if (!type?.prototype) continue;
    const base = String(Reflect.getMetadata(PATH_METADATA, type) ?? '');
    const classRule = Reflect.getMetadata(ACCESS_RULE, type) as AccessRule | undefined;
    for (const name of scanner.getAllMethodNames(type.prototype)) {
      const handler = (type.prototype as Record<string, unknown>)[name];
      if (typeof handler !== 'function') continue;
      const sub = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
      const verb = METHODS[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod];
      const rule = (Reflect.getMetadata(ACCESS_RULE, handler) as AccessRule | undefined) ?? classRule;
      if (sub === undefined || !verb || rule?.kind !== 'permission' || !PHASE2_CODE.test(rule.code)) continue;
      const path = `/${base}/${sub}`.replace(/\/+/g, '/').replace(/\/$/, '').replace(/:\w+/g, '1');
      out.push({ method: verb, path, code: rule.code, label: `${verb.toUpperCase()} ${path} [${rule.code}]` });
    }
  }
  return out;
}

describe('phase 2 permission matrix (every phase 2 route x every seeded role)', () => {
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  const sessions = new Map<string, string>();
  const roles = [SUPER_USER_ROLE, ...ROLE_GRANTS.map(([name]) => name).filter((n) => n !== SUPER_USER_ROLE)];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(Clock)
      .useValue(new FixedClock(SEASON_NOW))
      .overrideProvider(PrismaService)
      .useValue(appPrisma)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    await resetDatabase();
    await seed(appPrisma);
    let n = 0;
    for (const role of new Set(roles)) {
      const person = await admin.person.create({ data: { englishFirstName: `P${++n}`, englishLastName: 'Matrix' } });
      sessions.set(role, await personWithUser(admin, app, `matrix${n}`, role, person.id));
    }
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  // The matrix below derives each route's code from the route itself, so the table is pinned here: a swapped or
  // dropped code (or a new phase 2 route) must be changed on purpose, with its grants reviewed.
  const EXPECTED_ROUTES = [
    'DELETE /accounting/in-person-payments/1 [payments.in_person.remove]',
    'DELETE /registration/payments/1 [registration.self.checkout]',
    'GET /accounting/in-person-payments [payments.in_person.read]',
    'GET /accounting/manual-transactions [payments.manual.read]',
    'GET /accounting/manual-transactions/1 [payments.manual.read]',
    'GET /accounting/registration-payments/1 [payments.detail.read]',
    'GET /accounting/reports/charges-collected [reports.payments.view]',
    'GET /accounting/reports/payments-by-date [reports.payments.view]',
    'GET /registration-office/unassigned [registration.assignments.read]',
    'GET /registration/current-year [registration.self.checkout]',
    'GET /registration/elective-options [registration.self.checkout]',
    'GET /registration/gateway-config [registration.self.checkout]',
    'GET /registration/manual-transactions [registration.self.checkout]',
    'GET /registration/manual-transactions/1 [registration.self.checkout]',
    'GET /registration/my-assignments [registration.self.checkout]',
    'GET /registration/options [registration.self.checkout]',
    'GET /registration/payments [registration.self.checkout]',
    'GET /registration/payments/1 [registration.self.checkout]',
    'POST /accounting/in-person-payments/1/record [payments.in_person.record]',
    'POST /accounting/manual-transactions [payments.manual.create]',
    'POST /registration-office/auto-assign [registration.assignments.auto]',
    'POST /registration/checkouts [registration.self.checkout]',
    'POST /registration/elective-payments [registration.self.checkout]',
    'POST /registration/payments/1/pay [registration.self.checkout]',
    'POST /registration/payments/1/request-in-person [registration.self.checkout]',
    'PUT /registration-office/students/1/assignment [registration.assignments.edit]',
  ];

  it('has exactly the expected phase 2 routes and codes', () => {
    expect(phase2Routes(app).map((r) => r.label).sort()).toEqual(EXPECTED_ROUTES);
  });

  it('answers 401 to anonymous callers, 403 to roles without the code, and anything but 401/403 to roles with it', async () => {
    const wrong: string[] = [];
    for (const route of phase2Routes(app)) {
      const anon = await api(app, route.method, route.path, undefined, route.method === 'get' || route.method === 'delete' ? undefined : {});
      if (anon.status !== 401) wrong.push(`${route.label}: anonymous got ${anon.status}`);
      for (const role of new Set(roles)) {
        const granted = role === SUPER_USER_ROLE || (ROLE_GRANTS.find(([name]) => name === role)?.[1] ?? []).some((c) => c === route.code);
        const res = await api(app, route.method, route.path, sessions.get(role), route.method === 'get' || route.method === 'delete' ? undefined : {}, { 'Idempotency-Key': 'matrix' });
        const ok = granted ? res.status !== 401 && res.status !== 403 : res.status === 403;
        if (!ok) wrong.push(`${route.label}: ${role} ${granted ? 'is granted' : 'is not granted'} but got ${res.status}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 180_000);
});
