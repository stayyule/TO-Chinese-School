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

const AFTER_START = new Date('2026-10-01T19:00:00Z');
const AFTER_REFUND_END = new Date('2026-11-21T19:00:00Z');

describe('withdrawals (app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let w: World;
  let fam: Awaited<ReturnType<typeof parentFamily>>;
  let sidReg: string;
  let sidAcc: string;

  const self = (method: 'get' | 'post', path: string, body?: unknown, sid = fam.sid) => api(app, method, `/withdrawals/self${path}`, sid, body);
  const office = (method: 'get' | 'post', path: string, sid = sidReg, body?: unknown) => api(app, method, `/withdrawals/requests${path}`, sid, body);

  /** A paid, registered, assigned student. Returns the payment id. */
  const enrol = async (studentIds: number[], opts: { elective?: boolean; gradeId?: number; dues?: boolean; paidById?: number } = {}) => {
    const dues = opts.dues ?? true;
    const elective = opts.elective ? 5000 : 0;
    const payment = await admin.registrationPayment.create({
      data: {
        schoolYearId: w.y1, paidById: opts.paidById ?? fam.parentId, paid: true, pvaDueInCents: dues ? 1500 : 0, cccaDueInCents: dues ? 2000 : 0,
        grandTotalInCents: 0, createdAt: clock.now(), updatedAt: clock.now(),
      },
    });
    for (const studentId of studentIds) {
      await admin.studentFeePayment.create({ data: { registrationPaymentId: payment.id, studentId, registrationFeeInCents: 2000, tuitionInCents: 38000, bookChargeInCents: 2000, electiveClassFeeInCents: elective } });
      await admin.studentStatusFlag.create({ data: { studentId, schoolYearId: w.y1, registered: true, lastStatusChangeDate: dbDate('2026-05-01') } });
      await admin.studentClassAssignment.create({ data: { studentId, schoolYearId: w.y1, gradeId: opts.gradeId ?? w.g1, schoolClassId: w.cls['1-S'], electiveClassId: opts.elective ? w.cls['E-open'] : null } });
      await admin.registrationPreference.create({ data: { studentId, schoolYearId: w.y1, gradeId: opts.gradeId ?? w.g1, schoolClassType: 'S', electiveClassId: opts.elective ? w.cls['E-open'] : null } });
    }
    return payment.id;
  };

  /** Moves the clock and keeps the signed-in sessions alive across the jump. */
  const travel = async (to: Date) => {
    clock.set(to);
    await admin.session.updateMany({ data: { lastSeenAt: to, expiresAt: new Date(to.getTime() + 3_600_000) } });
  };

  const items = (...ids: number[]) => ids.map((studentId) => ({ studentId, electiveOnly: false }));
  const contact = { name: 'Pat Chen', address: '1 Main St, Thousand Oaks, CA 91360', phone: '(805) 555-1234' };
  const submit = async (list: Array<{ studentId: number; electiveOnly: boolean }>, sid = fam.sid) => {
    const preview = await self('post', '/preview', { schoolYearId: w.y1, items: list }, sid);
    if (preview.status !== 200) return preview;
    return self('post', '/requests', { schoolYearId: w.y1, items: list, expectedTotalInCents: preview.body.total, ...contact }, sid);
  };
  const mails = async () => (await admin.mailOutbox.findMany({ orderBy: { id: 'asc' } })).map((m) => `${m.template} ${m.toAddress}`);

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
    await admin.schoolYear.update({ where: { id: w.y1 }, data: { refund90PercentDate: dbDate('2026-09-20'), refund50PercentDate: dbDate('2026-10-20'), refundEndDate: dbDate('2026-11-20') } });
    fam = await parentFamily(admin, app, 'wparent', [['Amy', 2019, 5], ['Ben', 2019, 5]]);
    const address = await admin.address.create({ data: { street: '1 Main St', city: 'Thousand Oaks', state: 'CA', zipcode: '91360', homePhone: '8055551234', email: 'parent@example.org' } });
    await admin.family.update({ where: { id: fam.familyId }, data: { addressId: address.id } });
    sidReg = await personWithUser(admin, app, 'wreg', 'Registration Officer', (await admin.person.create({ data: { englishFirstName: 'Reg', englishLastName: 'Officer' } })).id);
    sidAcc = await personWithUser(admin, app, 'wacc', 'Accounting Officer', (await admin.person.create({ data: { englishFirstName: 'Acc', englishLastName: 'Officer' } })).id);
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await appPrisma.$disconnect();
  });

  describe('parent', () => {
    it('lists refund years, eligible students and the prefilled check details', async () => {
      await enrol(fam.kids, { elective: true });
      const years = await self('get', '/years');
      expect(years.body).toEqual([{ id: w.y1, name: '2026-2027' }]);
      const res = await self('get', `/options?schoolYearId=${w.y1}`);
      expect(res.status).toBe(200);
      expect(res.body.contact).toEqual({ name: 'wparent-parent Chen', address: '1 Main St, Thousand Oaks, CA 91360', phone: '8055551234' });
      expect(res.body.students).toHaveLength(2);
      expect(res.body.students[0]).toMatchObject({ studentId: fam.kids[0], className: expect.any(String), canWithdrawElectiveOnly: true });
    });

    it('does not offer elective-only to grades 9-11', async () => {
      const g9 = (await admin.grade.create({ data: { englishName: 'Nine', shortName: '9' } })).id;
      await enrol([fam.kids[0]], { elective: true, gradeId: g9 });
      const res = await self('get', `/options?schoolYearId=${w.y1}`);
      expect(res.body.students[0].canWithdrawElectiveOnly).toBe(false);
      const refused = await self('post', '/preview', { schoolYearId: w.y1, items: [{ studentId: fam.kids[0], electiveOnly: true }] });
      expect(refused.status).toBe(422);
    });

    it('previews tuition, book, elective and, when nobody stays, the dues', async () => {
      await enrol(fam.kids, { elective: true });
      const all = await self('post', '/preview', { schoolYearId: w.y1, items: items(...fam.kids) });
      expect(all.body).toMatchObject({ pva: 1500, ccca: 2000, total: 2 * (38000 + 2000 + 5000) + 3500 });
      const one = await self('post', '/preview', { schoolYearId: w.y1, items: items(fam.kids[0]) });
      expect(one.body).toMatchObject({ pva: 0, ccca: 0, total: 45000 });
    });

    it('returns the dues with the second request when the first is still pending', async () => {
      await enrol(fam.kids);
      expect((await submit(items(fam.kids[0]))).status).toBe(201);
      const second = await submit(items(fam.kids[1]));
      expect(second.status).toBe(201);
      expect(second.body).toMatchObject({ pva: 1500, ccca: 2000 });
    });

    it('stores the request, mails the parent and the office, and does not offer the student again', async () => {
      await enrol(fam.kids);
      const res = await submit(items(fam.kids[0]));
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'P', total: 40000, requestByName: 'Pat Chen', requestByHomePhone: '8055551234' });
      expect(await mails()).toEqual(['withdrawal_parent parent@example.org', 'withdrawal_staff registration@to-cs.org']);
      const options = await self('get', `/options?schoolYearId=${w.y1}`);
      expect(options.body.students.map((s: { studentId: number }) => s.studentId)).toEqual([fam.kids[1]]);
      expect((await submit(items(fam.kids[0]))).status).toBe(422);
    });

    it('answers 409 with the new amounts when the total changed since the preview', async () => {
      await enrol(fam.kids);
      const res = await self('post', '/requests', { schoolYearId: w.y1, items: items(fam.kids[0]), expectedTotalInCents: 1, ...contact });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('AMOUNT_CHANGED');
    });

    it('accepts only one of two concurrent submits for the same student', async () => {
      await enrol(fam.kids);
      const body = { schoolYearId: w.y1, items: items(fam.kids[0]), expectedTotalInCents: 40000, ...contact };
      const results = await Promise.all([self('post', '/requests', body), self('post', '/requests', body)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
      expect(await admin.withdrawRequest.count()).toBe(1);
    });

    it('requires the three check fields', async () => {
      await enrol(fam.kids);
      const res = await self('post', '/requests', { schoolYearId: w.y1, items: items(fam.kids[0]), expectedTotalInCents: 40000, name: ' ', address: '', phone: '12' });
      expect(res.status).toBe(422);
    });

    it('is closed after the refund end date', async () => {
      await enrol(fam.kids);
      await travel(AFTER_REFUND_END);
      expect((await self('get', '/years')).body).toEqual([]);
      expect((await self('post', '/preview', { schoolYearId: w.y1, items: items(fam.kids[0]) })).status).toBe(422);
    });

    it("hides another family's students and requests, and lets only the requester cancel a pending one", async () => {
      await enrol(fam.kids);
      const created = await submit(items(fam.kids[0]));
      const other = await parentFamily(admin, app, 'wother', [['Cat', 2019, 5]]);
      expect((await self('post', '/preview', { schoolYearId: w.y1, items: items(fam.kids[1]) }, other.sid)).status).toBe(404);
      expect((await self('get', '/requests', undefined, other.sid)).body).toEqual([]);
      expect((await self('post', `/requests/${created.body.id}/cancel`, undefined, other.sid)).status).toBe(404);
      const cancelled = await self('post', `/requests/${created.body.id}/cancel`);
      expect(cancelled.body.status).toBe('C');
      expect((await self('post', `/requests/${created.body.id}/cancel`)).status).toBe(409);
      expect((await submit(items(fam.kids[0]))).status).toBe(201);
    });
  });

  describe('office', () => {
    it('approval writes the records, unregisters, removes the assignment and mails', async () => {
      await enrol(fam.kids, { elective: true });
      const req = await submit(items(fam.kids[0]));
      await admin.mailOutbox.deleteMany();
      const res = await office('post', `/${req.body.id}/approve`);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('A');
      const record = await admin.withdrawalRecord.findFirstOrThrow();
      expect(record).toMatchObject({ studentId: fam.kids[0], schoolYearId: w.y1, gradeId: w.g1, schoolClassId: w.cls['1-S'], electiveClassId: w.cls['E-open'] });
      expect(record.registrationDate).toEqual(dbDate('2026-05-01'));
      expect((await admin.studentStatusFlag.findFirstOrThrow({ where: { studentId: fam.kids[0] } })).registered).toBe(false);
      expect(await admin.studentClassAssignment.count({ where: { studentId: fam.kids[0] } })).toBe(0);
      expect(await mails()).toEqual(['withdrawal_parent parent@example.org', 'withdrawal_staff treasurer@to-cs.org', 'withdrawal_pva pva@to-cs.org']);
    });

    it('elective-only approval keeps the class, clears the elective and never refunds it twice', async () => {
      await enrol(fam.kids, { elective: true });
      const req = await submit([{ studentId: fam.kids[0], electiveOnly: true }]);
      expect(req.body.total).toBe(5000);
      expect((await office('post', `/${req.body.id}/approve`)).status).toBe(200);
      const assignment = await admin.studentClassAssignment.findFirstOrThrow({ where: { studentId: fam.kids[0] } });
      expect(assignment).toMatchObject({ schoolClassId: w.cls['1-S'], electiveClassId: null });
      expect((await admin.registrationPreference.findFirstOrThrow({ where: { studentId: fam.kids[0] } })).electiveClassId).toBeNull();
      expect((await admin.studentStatusFlag.findFirstOrThrow({ where: { studentId: fam.kids[0] } })).registered).toBe(true);
      const later = await self('post', '/preview', { schoolYearId: w.y1, items: items(fam.kids[0]) });
      expect(later.body.details[0].electiveClassFee).toBe(0);
    });

    it('mails the current primary instructor once school is about to start', async () => {
      await enrol(fam.kids);
      const teacher = await admin.person.create({ data: { englishFirstName: 'Tea', englishLastName: 'Cher', addressId: (await admin.address.create({ data: { email: 'teacher@example.org' } })).id } });
      await admin.instructorAssignment.create({ data: { schoolYearId: w.y1, schoolClassId: w.cls['1-S'], instructorId: teacher.id, role: 'Primary Instructor', startDate: dbDate('2026-09-01'), endDate: dbDate('2027-06-01') } });
      await travel(AFTER_START);
      const req = await submit(items(fam.kids[0]));
      await admin.mailOutbox.deleteMany();
      await office('post', `/${req.body.id}/approve`);
      expect(await mails()).toContain('withdrawal_instructor teacher@example.org');
    });

    it('decline changes only the status and mails the parent', async () => {
      await enrol(fam.kids);
      const req = await submit(items(fam.kids[0]));
      await admin.mailOutbox.deleteMany();
      expect((await office('post', `/${req.body.id}/decline`)).body.status).toBe('D');
      expect(await admin.withdrawalRecord.count()).toBe(0);
      expect(await mails()).toEqual(['withdrawal_parent parent@example.org']);
      expect((await office('post', `/${req.body.id}/approve`)).status).toBe(409);
    });

    it('approves a request submitted in time even after the refund end date', async () => {
      await enrol(fam.kids);
      const req = await submit(items(fam.kids[0]));
      await travel(AFTER_REFUND_END);
      expect((await office('post', `/${req.body.id}/approve`)).status).toBe(200);
    });

    it('refuses approval when the dues no longer apply, the student is gone or the elective changed', async () => {
      await enrol(fam.kids, { elective: true });
      const first = await submit(items(fam.kids[0]));
      const second = await submit(items(fam.kids[1])); // carries the dues
      await self('post', `/requests/${first.body.id}/cancel`); // declining would end the full-withdrawal option for this student
      const dues = await office('post', `/${second.body.id}/approve`);
      expect([dues.status, dues.body.code]).toEqual([409, 'REQUEST_OUTDATED']);

      const third = await submit([{ studentId: fam.kids[0], electiveOnly: true }]);
      await admin.studentClassAssignment.updateMany({ where: { studentId: fam.kids[0] }, data: { electiveClassId: null } });
      expect((await office('post', `/${third.body.id}/approve`)).status).toBe(409);
      expect(await admin.withdrawalRecord.count()).toBe(0);
    });

    it('asks to cancel, not decline, when a request is outdated, since a declined one is final', async () => {
      await enrol(fam.kids);
      const first = await submit(items(fam.kids[0]));
      const second = await submit(items(fam.kids[1]));
      await self('post', `/requests/${first.body.id}/cancel`);
      const res = await office('post', `/${second.body.id}/approve`);
      expect(res.body.message).toContain('cancel it and submit again');
    });

    it('refuses a full approval that would keep an elective fee charged after the request was submitted', async () => {
      await enrol(fam.kids);
      const req = await submit(items(fam.kids[0]));
      await admin.studentFeePayment.updateMany({ where: { studentId: fam.kids[0] }, data: { electiveClassFeeInCents: 5000 } });
      const res = await office('post', `/${req.body.id}/approve`);
      expect([res.status, res.body.code]).toEqual([409, 'REQUEST_OUTDATED']);
    });

    it('decides a request carrying the dues only after the sibling requests are decided', async () => {
      await enrol(fam.kids);
      const first = await submit(items(fam.kids[0]));
      const second = await submit(items(fam.kids[1])); // carries the dues
      const early = await office('post', `/${second.body.id}/approve`);
      expect([early.status, early.body.code]).toEqual([409, 'SIBLING_REQUEST_PENDING']);
      expect((await office('post', `/${first.body.id}/approve`)).status).toBe(200);
      expect((await office('post', `/${second.body.id}/approve`)).status).toBe(200);
    });

    it('approves an elective-only request of a student who is not placed in a class yet', async () => {
      await enrol(fam.kids, { elective: true });
      await admin.studentClassAssignment.deleteMany({ where: { studentId: fam.kids[0] } });
      const req = await submit([{ studentId: fam.kids[0], electiveOnly: true }]);
      expect(req.status).toBe(201);
      expect((await office('post', `/${req.body.id}/approve`)).status).toBe(200);
      expect((await admin.registrationPreference.findFirstOrThrow({ where: { studentId: fam.kids[0] } })).electiveClassId).toBeNull();
      expect((await admin.withdrawalRecord.findFirstOrThrow()).electiveClassId).toBe(w.cls['E-open']);
    });

    it('the retry job skips a withdrawn student even after a later change to the payment', async () => {
      const paymentId = await enrol(fam.kids);
      await admin.registrationPayment.update({ where: { id: paymentId }, data: { paidAt: new Date('2026-05-01T19:00:00Z') } });
      const req = await submit(items(fam.kids[0]));
      await office('post', `/${req.body.id}/approve`);
      await admin.registrationPayment.update({ where: { id: paymentId }, data: { assignmentPending: true, updatedAt: new Date(clock.now().getTime() + 60_000) } });
      const { EnrollmentPostPaymentService } = await import('../src/enrollment/post-payment.service');
      await app.get(EnrollmentPostPaymentService).retryPending();
      expect((await admin.studentStatusFlag.findFirstOrThrow({ where: { studentId: fam.kids[0] } })).registered).toBe(false);
    });

    it('lists the school years for PVA, who cannot read the school year pages', async () => {
      const pva = await personWithUser(admin, app, 'wpva', 'PVA', (await admin.person.create({ data: { englishFirstName: 'Pv', englishLastName: 'A' } })).id);
      const res = await office('get', '/years', pva);
      expect(res.status).toBe(200);
      expect(res.body).toContainEqual({ id: w.y1, name: '2026-2027' });
    });

    it('lets accounting read but not decide, and refuses parents', async () => {
      await enrol(fam.kids);
      const req = await submit(items(fam.kids[0]));
      expect((await office('get', `?schoolYearId=${w.y1}`, sidAcc)).body).toHaveLength(1);
      expect((await office('get', `/${req.body.id}`, sidAcc)).status).toBe(200);
      expect((await office('post', `/${req.body.id}/approve`, sidAcc)).status).toBe(403);
      expect((await office('get', `?schoolYearId=${w.y1}`, fam.sid)).status).toBe(403);
    });

    it('the assignment retry job does not register a withdrawn student again', async () => {
      const paymentId = await enrol(fam.kids);
      const req = await submit(items(fam.kids[0]));
      await admin.registrationPayment.update({ where: { id: paymentId }, data: { assignmentPending: true } });
      await office('post', `/${req.body.id}/approve`);
      const { EnrollmentPostPaymentService } = await import('../src/enrollment/post-payment.service');
      await app.get(EnrollmentPostPaymentService).retryPending();
      expect((await admin.studentStatusFlag.findFirstOrThrow({ where: { studentId: fam.kids[0] } })).registered).toBe(false);
      expect(await admin.studentClassAssignment.count({ where: { studentId: fam.kids[0] } })).toBe(0);
    });

    it('refuses an elective purchase while a full withdrawal is pending', async () => {
      await enrol(fam.kids);
      await submit(items(fam.kids[0]));
      const res = await api(app, 'post', '/registration/elective-payments', fam.sid, { schoolYearId: w.y1, expectedTotalInCents: 5000, items: [{ studentId: fam.kids[0], electiveClassId: w.cls['E-open'] }], token: 'tok_approve' }, { 'Idempotency-Key': 'wd-elective-key-000001' });
      expect([res.status, res.body.code]).toEqual([422, 'WITHDRAWAL_PENDING']);
    });
  });
});
