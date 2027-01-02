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

describe('registration officer: class counts, unassigned queue, adjustment, auto-assignment (app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let w: World;
  let sidReg: string;
  let sidParent: string;
  let seq = 0;

  const q = (path: string, sid = sidReg) => api(app, 'get', `/registration-office${path}`, sid);
  const put = (studentId: number, data: Record<string, unknown>, sid = sidReg) => api(app, 'put', `/registration-office/students/${studentId}/assignment`, sid, { schoolYearId: w.y1, ...data });
  const auto = (sid = sidReg) => api(app, 'post', '/registration-office/auto-assign', sid, { schoolYearId: w.y1 });
  const student = async (gender = 'M', familyId?: number) => {
    const p = await admin.person.create({ data: { englishFirstName: `S${++seq}`, englishLastName: 'T', gender, birthYear: 2020, birthMonth: 8 } });
    if (familyId) await admin.familyChild.create({ data: { familyId, childId: p.id } });
    return p.id;
  };
  /** A registered student of grade 1 with the given class (null = unassigned) and preferred class type. */
  const registered = async (opts: { classId?: number | null; gradeId?: number; type?: string; gender?: string; familyId?: number; yearId?: number }) => {
    const id = await student(opts.gender ?? 'M', opts.familyId);
    const yearId = opts.yearId ?? w.y1;
    await admin.studentStatusFlag.create({ data: { studentId: id, schoolYearId: yearId, registered: true } });
    await admin.studentClassAssignment.create({ data: { studentId: id, gradeId: opts.gradeId ?? w.g1, schoolYearId: yearId, schoolClassId: opts.classId ?? null } });
    await admin.registrationPreference.create({ data: { studentId: id, schoolYearId: yearId, gradeId: opts.gradeId ?? w.g1, schoolClassType: opts.type ?? 'S' } });
    return id;
  };
  const extraClass = async (key: string, over: { maxSize?: number; type?: string; gradeId?: number | null; active?: boolean } = {}) => {
    const c = await admin.schoolClass.create({ data: { englishName: key, chineseName: `班${key}`, schoolClassType: over.type ?? 'S', gradeId: over.gradeId === undefined ? w.g1 : over.gradeId, maxSize: over.maxSize ?? 25 } });
    await admin.schoolClassActiveFlag.create({ data: { schoolClassId: c.id, schoolYearId: w.y1, active: over.active ?? true } });
    return c.id;
  };
  const classOf = async (studentId: number) => (await admin.studentClassAssignment.findFirstOrThrow({ where: { studentId, schoolYearId: w.y1 } })).schoolClassId;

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
    sidReg = await personWithUser(admin, app, 'reg', 'Registration Officer');
    sidParent = (await parentFamily(admin, app, 'par', [['P', 2020, 8]])).sid;
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('requires registration.assignments.*: 401 anonymous, 403 for a parent', async () => {
    expect((await api(app, 'get', `/registration-office/class-counts?schoolYearId=${w.y1}`)).status).toBe(401);
    expect((await q(`/class-counts?schoolYearId=${w.y1}`, sidParent)).status).toBe(403);
    expect((await q(`/unassigned?schoolYearId=${w.y1}`, sidParent)).status).toBe(403);
    expect((await put(1, { gradeId: w.g1, schoolClassId: null, electiveClassId: null }, sidParent)).status).toBe(403);
    expect((await auto(sidParent)).status).toBe(403);
  });

  describe('class counts', () => {
    it('counts students per grade, class and elective for the year; unassigned and other years are not in a class', async () => {
      await registered({ classId: w.cls['1-S'] });
      const withElective = await registered({ classId: w.cls['1-S'] });
      await admin.studentClassAssignment.updateMany({ where: { studentId: withElective }, data: { electiveClassId: w.cls['E-open'] } });
      await registered({ classId: null }); // grade count only
      await registered({ classId: w.cls['2-S'], gradeId: w.g2 });
      await registered({ classId: w.cls['1-S'], yearId: w.y0 }); // another year
      const res = await q(`/class-counts?schoolYearId=${w.y1}`);
      expect(res.status).toBe(200);
      const grade1 = res.body.grades.find((g: { gradeId: number }) => g.gradeId === w.g1);
      expect(grade1.count).toBe(3);
      expect(grade1.classes).toEqual([{ classId: w.cls['1-S'], name: '班1-S(1-S)', count: 2 }]);
      expect(res.body.grades.find((g: { gradeId: number }) => g.gradeId === w.g2).count).toBe(1);
      expect(res.body.electives).toEqual([{ classId: w.cls['E-open'], name: '班E-open(E-open)', count: 1 }]);
      expect(res.body.unassigned).toBe(1);
    });

    it('404s an unknown year and 422s a bad schoolYearId', async () => {
      expect((await q('/class-counts?schoolYearId=2000000000')).status).toBe(404);
      expect((await q('/class-counts?schoolYearId=x')).status).toBe(422);
    });
  });

  describe('unassigned queue', () => {
    it('lists registered students without a class, each with the reason they were not placed', async () => {
      const full = await extraClass('1-T', { type: 'T', maxSize: 1 });
      await registered({ classId: full, type: 'T' }); // fills the only T class
      const needsOfficer = await extraClass('1-S2'); // grade 1 now has two S classes
      expect(needsOfficer).toBeGreaterThan(0);
      const a = await registered({ classId: null, type: 'S' });
      const b = await registered({ classId: null, type: 'T' });
      const c = await registered({ classId: null, type: 'M' });
      const res = await q(`/unassigned?schoolYearId=${w.y1}`);
      expect(res.status).toBe(200);
      const byId = Object.fromEntries(res.body.map((s: { studentId: number; reason: string }) => [s.studentId, s.reason]));
      expect(byId).toEqual({ [a]: 'NEEDS_OFFICER', [b]: 'FULL', [c]: 'NO_CLASS' });
      expect(res.body[0]).toMatchObject({ gradeId: w.g1, preferredType: expect.any(String) });
    });
  });

  describe('adjust an assignment', () => {
    it('saves grade, class and elective, creating the assignment when there is none, and audits before and after', async () => {
      const s = await student();
      const res = await put(s, { gradeId: w.g1, schoolClassId: w.cls['1-S'], electiveClassId: w.cls['E-open'] });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ studentId: s, gradeId: w.g1, schoolClassId: w.cls['1-S'], electiveClassId: w.cls['E-open'], warning: null });
      const again = await put(s, { gradeId: w.g1, schoolClassId: null, electiveClassId: null });
      expect(again.body).toMatchObject({ schoolClassId: null, electiveClassId: null });
      expect(await admin.studentClassAssignment.count({ where: { studentId: s, schoolYearId: w.y1 } })).toBe(1);
      expect(await admin.auditLog.count({ where: { action: 'enrollment.adjusted', targetId: String(s) } })).toBe(2);
    });

    it('leaves the elective alone when electiveClassId is absent and clears it only for an explicit null', async () => {
      const id = await registered({ classId: null });
      await admin.studentClassAssignment.updateMany({ where: { studentId: id }, data: { electiveClassId: w.cls['E-open'] } });
      const electiveOf = async () => (await admin.studentClassAssignment.findFirstOrThrow({ where: { studentId: id, schoolYearId: w.y1 } })).electiveClassId;
      expect((await put(id, { gradeId: w.g1, schoolClassId: w.cls['1-S'] })).status).toBe(200);
      expect(await electiveOf()).toBe(w.cls['E-open']); // a paid elective survives the officer choosing a class
      expect((await put(id, { gradeId: w.g1, schoolClassId: w.cls['1-S'], electiveClassId: null })).status).toBe(200);
      expect(await electiveOf()).toBeNull();
    });

    it('rejects a class of another grade, an inactive class, a non-elective elective, and unknown ids', async () => {
      const s = await student();
      const inactive = await extraClass('1-off', { active: false });
      for (const [bad, expectedStatus] of [
        [{ gradeId: w.g1, schoolClassId: w.cls['2-S'], electiveClassId: null }, 422],
        [{ gradeId: w.g1, schoolClassId: inactive, electiveClassId: null }, 422],
        [{ gradeId: w.g1, schoolClassId: w.cls['1-S'], electiveClassId: w.cls['1-S'] }, 422],
        [{ gradeId: 2_000_000_000, schoolClassId: null, electiveClassId: null }, 422],
        [{ gradeId: w.g1, schoolClassId: 2_000_000_000, electiveClassId: null }, 422],
      ] as const) {
        expect((await put(s, bad)).status).toBe(expectedStatus);
      }
      expect((await put(2_000_000_000, { gradeId: w.g1, schoolClassId: null, electiveClassId: null })).status).toBe(404);
      expect(await admin.studentClassAssignment.count({ where: { studentId: s } })).toBe(0);
    });

    it('allows an EC class (not tied to a grade) and warns OVER_CAPACITY instead of refusing when the class is full', async () => {
      const s = await student();
      expect((await put(s, { gradeId: w.g1, schoolClassId: w.cls.EC, electiveClassId: null })).body.warning).toBeNull();
      await admin.schoolClass.update({ where: { id: w.cls['1-S'] }, data: { maxSize: 1 } });
      await registered({ classId: w.cls['1-S'] });
      const res = await put(s, { gradeId: w.g1, schoolClassId: w.cls['1-S'], electiveClassId: null });
      expect(res.status).toBe(200);
      expect(res.body.warning).toBe('OVER_CAPACITY');
      expect(await classOf(s)).toBe(w.cls['1-S']);
    });
  });

  describe('automatic assignment', () => {
    it('refuses with 409 AUTO_ASSIGN_DISABLED while the year flag is off', async () => {
      await registered({ classId: null });
      const res = await auto();
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('AUTO_ASSIGN_DISABLED');
    });

    it('with the flag on: siblings of a grade share one class, the rest balance within one, and EC / unmatched preferences stay unassigned', async () => {
      await admin.schoolYear.update({ where: { id: w.y1 }, data: { autoClassAssignment: true } });
      const b = await extraClass('1-S2');
      const family = (await admin.family.create({ data: { parentOneId: (await student()) } })).id;
      const twin1 = await registered({ classId: null, familyId: family });
      const twin2 = await registered({ classId: null, familyId: family });
      const loners = [];
      for (let i = 0; i < 4; i++) loners.push(await registered({ classId: null }));
      const ec = await registered({ classId: null, type: 'EC' });
      const noType = await registered({ classId: null, type: 'M' });
      const res = await auto();
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ assigned: 6, left: 2 });
      expect(await classOf(twin1)).not.toBeNull();
      expect(await classOf(twin1)).toBe(await classOf(twin2));
      const counts = await Promise.all([w.cls['1-S'], b].map((id) => admin.studentClassAssignment.count({ where: { schoolClassId: id, schoolYearId: w.y1 } })));
      expect(counts.reduce((a, c) => a + c, 0)).toBe(6);
      expect(Math.abs(counts[0] - counts[1])).toBeLessThanOrEqual(2); // the sibling pair moves together, so the split is within the pair
      expect(await classOf(ec)).toBeNull();
      expect(await classOf(noType)).toBeNull();
      expect(await admin.auditLog.count({ where: { action: 'enrollment.auto_assigned' } })).toBe(1);
    });

    it('is idempotent: a second run assigns nothing new and keeps every placement', async () => {
      await admin.schoolYear.update({ where: { id: w.y1 }, data: { autoClassAssignment: true } });
      await extraClass('1-S2');
      const s = await registered({ classId: null });
      await auto();
      const placed = await classOf(s);
      expect(placed).not.toBeNull();
      expect((await auto()).body).toMatchObject({ assigned: 0 });
      expect(await classOf(s)).toBe(placed);
    });

    it('does not place a student into a full class', async () => {
      await admin.schoolYear.update({ where: { id: w.y1 }, data: { autoClassAssignment: true } });
      await admin.schoolClass.update({ where: { id: w.cls['1-S'] }, data: { maxSize: 1 } });
      await registered({ classId: w.cls['1-S'] });
      const s = await registered({ classId: null });
      expect((await auto()).body).toEqual({ assigned: 0, left: 1 });
      expect(await classOf(s)).toBeNull();
    });
  });
});
