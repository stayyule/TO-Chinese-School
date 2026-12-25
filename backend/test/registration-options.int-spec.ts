import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { seed } from '../prisma/seed';
import { AppModule } from '../src/app.module';
import { SessionService } from '../src/auth/session.service';
import { Clock, FixedClock } from '../src/common/clock';
import { configureApp } from '../src/configure-app';
import { PrismaService } from '../src/prisma/prisma.service';
import { appRoleUrl, resetDatabase, testDatabaseUrl } from './helpers/db';

const CSRF = 'csrf-token-for-tests';
const d = (s: string): Date => new Date(`${s}T00:00:00Z`);

describe('GET /registration/options (app connected as tocs_app)', () => {
  const clock = new FixedClock(new Date('2026-05-01T19:00:00Z'));
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let sidReg: string;
  let y0: number, y1: number;
  let gK: number, g1: number, g2: number;
  let cls: Record<string, number>;

  const get = (url: string, sid?: string) =>
    request(app.getHttpServer())
      .get(`/api/v1${url}`)
      .set('Cookie', [...(sid ? [`tocs_session=${sid}`] : []), `tocs_csrf=${CSRF}`]);

  const person = (first: string, birthYear?: number, birthMonth?: number) =>
    admin.person.create({ data: { englishFirstName: first, englishLastName: 'Chen', chineseName: `陈${first}`, gender: 'M', birthYear, birthMonth } });
  async function userWithSession(username: string, roleName: string, personId?: number): Promise<string> {
    const user = await admin.user.create({ data: { username, personId } });
    const role = await admin.role.findFirstOrThrow({ where: { name: roleName } });
    await admin.roleUser.create({ data: { roleId: role.id, userId: user.id } });
    return (await app.get(SessionService).create(user.id, {})).id;
  }
  const klass = (key: string, data: { type: string; gradeId?: number; maxSize?: number; minAge?: number; english?: string }) =>
    admin.schoolClass
      .create({ data: { englishName: data.english ?? key, chineseName: `班${key}`, schoolClassType: data.type, gradeId: data.gradeId ?? null, maxSize: data.maxSize ?? 25, minAge: data.minAge ?? null } })
      .then(async (c) => {
        cls[key] = c.id;
        await admin.schoolClassActiveFlag.create({ data: { schoolClassId: c.id, schoolYearId: y1, active: true } });
        return c;
      });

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
    await seed(appPrisma);
    cls = {};
    y0 = (await admin.schoolYear.create({ data: { name: '2025-2026', startDate: d('2025-09-07'), endDate: d('2026-06-07') } })).id;
    y1 = (
      await admin.schoolYear.create({
        data: {
          name: '2026-2027', startDate: d('2026-09-06'), endDate: d('2027-06-06'), previousSchoolYearId: y0, ageCutoffMonth: 9,
          earlyRegistrationStartDate: d('2026-03-01'), registrationStartDate: d('2026-04-02'), registrationEndDate: d('2026-09-01'),
        },
      })
    ).id;
    g2 = (await admin.grade.create({ data: { englishName: 'Two', chineseName: '二年级', shortName: '2' } })).id;
    g1 = (await admin.grade.create({ data: { englishName: 'One', chineseName: '一年级', shortName: '1', nextGrade: g2 } })).id;
    gK = (await admin.grade.create({ data: { englishName: 'K', chineseName: '幼稚园', shortName: 'K', nextGrade: g1 } })).id;
    await admin.grade.create({ data: { englishName: 'Pre', chineseName: '学前', shortName: 'Pre', nextGrade: gK } });
    await klass('K-S', { type: 'S', gradeId: gK });
    await klass('1-S', { type: 'S', gradeId: g1, maxSize: 2 });
    await klass('1-T', { type: 'T', gradeId: g1, maxSize: 1 });
    await klass('2-S', { type: 'S', gradeId: g2 });
    await klass('EC', { type: 'EC' });
    await klass('E-open', { type: 'ELECTIVE', english: 'Painting' });
    await klass('E-old', { type: 'ELECTIVE', minAge: 10, english: 'Debate' });
    await klass('E-full', { type: 'ELECTIVE', maxSize: 1, english: 'Chess' });
    await klass('E-ap', { type: 'ELECTIVE', english: 'Chinese AP' });
    const inactive = await admin.schoolClass.create({ data: { englishName: 'Dormant', chineseName: '休眠', schoolClassType: 'ELECTIVE', maxSize: 25 } });
    await admin.schoolClassActiveFlag.create({ data: { schoolClassId: inactive.id, schoolYearId: y1, active: false } });
    sidReg = await userWithSession('reg', 'Registration Officer');
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  /** A family whose parent has a user session; children created with the given birth data. */
  async function family(username: string, children: Array<[string, number?, number?]>): Promise<{ sid: string; kids: number[] }> {
    const parent = await person(`${username}-parent`);
    const f = await admin.family.create({ data: { parentOneId: parent.id } });
    const kids: number[] = [];
    for (const [name, by, bm] of children) {
      const c = await person(name, by, bm);
      await admin.familyChild.create({ data: { familyId: f.id, childId: c.id } });
      kids.push(c.id);
    }
    return { sid: await userWithSession(username, 'Student Parent', parent.id), kids };
  }
  const classOf = (studentId: number, gradeId: number, yearId: number, classId: number | null = null) =>
    admin.studentClassAssignment.create({ data: { studentId, gradeId, schoolYearId: yearId, schoolClassId: classId } });

  it('requires a session (401) and registration.self.checkout (403)', async () => {
    expect((await get(`/registration/options?schoolYearId=${y1}`)).status).toBe(401);
    expect((await get(`/registration/options?schoolYearId=${y1}`, sidReg)).status).toBe(403);
  });

  it('404s an unknown school year and 422s a bad schoolYearId', async () => {
    const { sid } = await family('p', [['Amy', 2020, 8]]);
    expect((await get('/registration/options?schoolYearId=2000000000', sid)).status).toBe(404);
    expect((await get('/registration/options?schoolYearId=abc', sid)).status).toBe(422);
    expect((await get('/registration/options', sid)).status).toBe(422);
  });

  it('refuses a year outside its registration window with 422 REGISTRATION_CLOSED', async () => {
    clock.set(new Date('2026-09-02T19:00:00Z')); // after registrationEndDate (set before the session is created: sessions idle out)
    const { sid } = await family('p', [['Amy', 2020, 8]]);
    try {
      const res = await get(`/registration/options?schoolYearId=${y1}`, sid);
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('REGISTRATION_CLOSED');
    } finally {
      clock.set(new Date('2026-05-01T19:00:00Z'));
    }
  });

  it('shows only the caller family; registered students are listed apart from the ones that can register', async () => {
    const mine = await family('mine', [['Reg', 2019, 8], ['New', 2020, 8]]);
    await family('theirs', [['Other', 2020, 8]]);
    await admin.studentStatusFlag.create({ data: { studentId: mine.kids[0], schoolYearId: y1, registered: true } });
    const res = await get(`/registration/options?schoolYearId=${y1}`, mine.sid);
    expect(res.status).toBe(200);
    expect(res.body.schoolYear).toEqual({ id: y1, name: '2026-2027' });
    expect(res.body.registered.map((s: { studentId: number }) => s.studentId)).toEqual([mine.kids[0]]);
    expect(res.body.students.map((s: { studentId: number }) => s.studentId)).toEqual([mine.kids[1]]);
    expect(res.body.students[0]).toMatchObject({ englishName: 'New Chen', chineseName: '陈New' });
  });

  it('promotes a returning student one grade and snaps down to the first grade with an active class', async () => {
    const { sid, kids } = await family('p', [['Back', 2019, 8]]);
    await classOf(kids[0], g1, y0);
    let res = await get(`/registration/options?schoolYearId=${y1}`, sid);
    expect(res.body.students[0]).toMatchObject({ suggestedGradeId: g2, suggestedGradeName: '二年级(Two)', previousGradeId: g1 });
    await admin.schoolClassActiveFlag.updateMany({ where: { schoolClassId: cls['2-S'] }, data: { active: false } }); // grade 2 has no active class
    res = await get(`/registration/options?schoolYearId=${y1}`, sid);
    expect(res.body.students[0]).toMatchObject({ suggestedGradeId: g1, previousGradeId: g1 });
  });

  it('places a new student by age, honouring the cutoff month (same birth year, month before/after the cutoff)', async () => {
    const { sid } = await family('p', [['Aug', 2020, 8], ['Oct', 2020, 10]]);
    const res = await get(`/registration/options?schoolYearId=${y1}`, sid);
    const byName = Object.fromEntries(res.body.students.map((s: { englishName: string; suggestedGradeId: number }) => [s.englishName.split(' ')[0], s.suggestedGradeId]));
    expect(byName).toEqual({ Aug: g1, Oct: gK }); // age 6 -> grade 1, age 5 -> K
  });

  it('omits students who are too young, have no birth data, or have no active grade at or below their age grade', async () => {
    const { sid } = await family('p', [['Baby', 2024, 8], ['NoDob'], ['Pre', 2022, 1]]); // age 2, unknown, age 4 -> Pre has no active class
    const res = await get(`/registration/options?schoolYearId=${y1}`, sid);
    expect(res.body.students).toEqual([]);
  });

  it('lists class types of the grade with EC last (added when any EC class is active), and only EC after an EC year', async () => {
    const { sid, kids } = await family('p', [['Kid', 2020, 8], ['Ec', 2019, 8]]);
    let res = await get(`/registration/options?schoolYearId=${y1}`, sid);
    const kid = res.body.students.find((s: { studentId: number }) => s.studentId === kids[0]);
    expect(kid.classTypes).toEqual([{ type: 'S', full: false }, { type: 'T', full: false }, { type: 'EC', full: false }]);
    await classOf(kids[1], g1, y0, cls.EC); // previous class was EC
    await admin.schoolClass.update({ where: { id: cls.EC }, data: { schoolClassType: 'EC' } });
    res = await get(`/registration/options?schoolYearId=${y1}`, sid);
    const ec = res.body.students.find((s: { studentId: number }) => s.studentId === kids[1]);
    expect(ec.classTypes).toEqual([{ type: 'EC', full: false }]);
  });

  it('marks a class type full when assigned plus unassigned-with-that-preference students reach its capacity, and a grade full at its total capacity', async () => {
    const { sid } = await family('p', [['Kid', 2020, 8]]);
    const others = await family('others', [['A', 2020, 8], ['B', 2020, 8], ['C', 2020, 8]]);
    await classOf(others.kids[0], g1, y1, cls['1-T']); // class type T capacity 1 -> full
    let res = await get(`/registration/options?schoolYearId=${y1}`, sid);
    const types = (): Array<{ type: string; full: boolean }> => res.body.students[0].classTypes;
    expect(types().find((t) => t.type === 'T')?.full).toBe(true);
    expect(types().find((t) => t.type === 'S')?.full).toBe(false);
    expect(res.body.students[0].gradeFull).toBe(false);
    await classOf(others.kids[1], g1, y1, cls['1-S']);
    await classOf(others.kids[2], g1, y1, cls['1-S']); // 3 assigned in grade 1 = 2 + 1 capacity
    res = await get(`/registration/options?schoolYearId=${y1}`, sid);
    expect(res.body.students[0].gradeFull).toBe(true);
  });

  it('offers only active, age-appropriate, non-full electives; Chinese AP is for grades 9-11 only', async () => {
    const { sid } = await family('p', [['Kid', 2020, 8]]);
    const others = await family('others', [['A', 2020, 8]]);
    await admin.studentClassAssignment.create({ data: { studentId: others.kids[0], gradeId: g1, schoolYearId: y1, schoolClassId: cls['1-S'], electiveClassId: cls['E-full'] } });
    const res = await get(`/registration/options?schoolYearId=${y1}`, sid);
    expect(res.body.students[0].electiveClasses.map((e: { id: number }) => e.id).sort()).toEqual([cls['E-open']]);
    expect(res.body.students[0].electiveClasses[0]).toEqual({ id: cls['E-open'], name: '班E-open(Painting)' });
  });
  it('GET /registration/current-year names the year open for registration, or null', async () => {
    const { sid } = await family('p', [['Amy', 2020, 8]]);
    expect((await get('/registration/current-year')).status).toBe(401);
    expect((await get('/registration/current-year', sidReg)).status).toBe(403);
    let res = await get('/registration/current-year', sid);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ schoolYear: { id: y1, name: '2026-2027' } });
    clock.set(new Date('2026-10-01T19:00:00Z')); // registration ended 2026-09-01; the earlier session has expired
    const later = await userWithSession('late', 'Student Parent');
    res = await get('/registration/current-year', later);
    expect(res.body).toEqual({ schoolYear: null });
    clock.set(new Date('2026-05-01T19:00:00Z'));
  });

  it('GET /registration/gateway-config tells the front end which gateway is configured', async () => {
    const { sid } = await family('p', [['Amy', 2020, 8]]);
    expect((await get('/registration/gateway-config')).status).toBe(401);
    expect((await get('/registration/gateway-config', sidReg)).status).toBe(403);
    const res = await get('/registration/gateway-config', sid);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ gateway: 'fake' });
  });

  it('GET /registration/my-assignments lists only the payer family students with grade, class and elective names', async () => {
    const mine = await family('p', [['Amy', 2020, 8], ['Bo', 2019, 8]]);
    const other = await family('o', [['Zed', 2020, 8]]);
    await admin.studentClassAssignment.create({ data: { studentId: mine.kids[0], gradeId: g1, schoolYearId: y1, schoolClassId: cls['1-S'], electiveClassId: cls['E-open'] } });
    await classOf(mine.kids[1], g1, y1, null); // not placed yet
    await classOf(other.kids[0], g1, y1, cls['1-S']);
    await classOf(mine.kids[0], g1, y0, cls['1-S']); // another year
    expect((await get(`/registration/my-assignments?schoolYearId=${y1}`)).status).toBe(401);
    expect((await get(`/registration/my-assignments?schoolYearId=${y1}`, sidReg)).status).toBe(403);
    expect((await get('/registration/my-assignments?schoolYearId=x', mine.sid)).status).toBe(422);
    const res = await get(`/registration/my-assignments?schoolYearId=${y1}`, mine.sid);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { studentId: mine.kids[0], englishName: 'Amy Chen', chineseName: '陈Amy', gradeName: '一年级(One)', schoolClassName: '班1-S(1-S)', electiveClassName: '班E-open(Painting)' },
      { studentId: mine.kids[1], englishName: 'Bo Chen', chineseName: '陈Bo', gradeName: '一年级(One)', schoolClassName: null, electiveClassName: null },
    ]);
  });
});
