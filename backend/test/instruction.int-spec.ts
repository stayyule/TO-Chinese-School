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
import { api, buildWorld, dbDate, parentFamily, personWithUser, type World } from './helpers/registration-world';

/** During the school year of y1, before the marks window. */
const OCTOBER = new Date('2026-10-01T19:00:00Z');

describe('instruction (app connected as tocs_app)', () => {
  const clock = new FixedClock(OCTOBER);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let w: World;
  let cls: number;
  let elective: number;
  let family: Awaited<ReturnType<typeof parentFamily>>;
  let amy: number;

  /** A person with the given role and, optionally, an assignment in `cls` for y1. Sessions are made at the current clock time. */
  const staff = async (username: string, role: string, assignment?: { as: string; schoolClassId?: number; endDate?: string }) => {
    const personId = (await admin.person.create({ data: { englishFirstName: username, englishLastName: 'Wu' } })).id;
    if (assignment) {
      await admin.instructorAssignment.create({
        data: { schoolYearId: w.y1, schoolClassId: assignment.schoolClassId ?? cls, instructorId: personId, role: assignment.as, startDate: dbDate('2026-09-06'), endDate: dbDate(assignment.endDate ?? '2027-06-06') },
      });
    }
    return { personId, sid: await personWithUser(admin, app, username, role, personId) };
  };
  const get = (path: string, sid?: string) => api(app, 'get', `/instruction${path}`, sid);
  const put = (path: string, sid: string, body: object) => api(app, 'put', `/instruction${path}`, sid, body);
  const mark = (studentId: number, over: object = {}) => ({ studentId, topThree: 1, progressAward: true, spiritAward: false, attendanceAward: true, talentAward: false, totalScore: 95.5, ...over });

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
    clock.set(OCTOBER);
    await resetDatabase();
    await seed(admin);
    w = await buildWorld(admin);
    await admin.schoolYear.update({ where: { id: w.y0 }, data: { startDate: dbDate('2025-01-01'), endDate: dbDate('2025-12-31') } });
    cls = w.cls['1-S'];
    elective = w.cls['E-open'];
    family = await parentFamily(admin, app, 'fam', [['Amy', 2019, 8]]);
    amy = family.kids[0];
    const address = await admin.address.create({ data: { email: 'fam@example.org', homePhone: '8055551234' } });
    await admin.family.update({ where: { id: family.familyId }, data: { addressId: address.id } });
    await admin.studentClassAssignment.create({ data: { schoolYearId: w.y1, studentId: amy, gradeId: w.g1, schoolClassId: cls, electiveClassId: elective } });
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('shows my classes to the teachers and room parents assigned to them, not to assistants or ended assignments', async () => {
    const primary = await staff('tea', 'Instructor', { as: 'Primary Instructor' });
    const room = await staff('room', 'Room Parent', { as: 'Room Parent' });
    const assistant = await staff('ta', 'Instructor', { as: 'Teaching Assistant' });
    const left = await staff('left', 'Instructor', { as: 'Secondary Instructor', endDate: '2026-09-30' });
    for (const s of [primary, room]) {
      expect((await get('/my-classes', s.sid)).body).toEqual([expect.objectContaining({ id: cls, name: '班1-S(1-S)', elective: false })]);
      expect((await get(`/classes/${cls}/students`, s.sid)).status).toBe(200);
    }
    for (const s of [assistant, left]) {
      expect((await get('/my-classes', s.sid)).body).toEqual([]);
      expect((await get(`/classes/${cls}/students`, s.sid)).status).toBe(403);
    }
    expect((await get(`/classes/${w.cls['2-S']}/students`, primary.sid)).status).toBe(403);
    expect((await get(`/classes/${cls}/students`)).status).toBe(401);
    expect((await get(`/classes/${cls}/students`, family.sid)).status).toBe(403);
  });

  it('lists the students with their parents and contact, and the homeroom in an elective class', async () => {
    const officer = await staff('act', 'Activity Officer');
    const res = await get(`/classes/${cls}/students`, officer.sid);
    expect(res.body.students).toEqual([
      expect.objectContaining({ studentId: amy, chineseName: '陈Amy', firstName: 'Amy', lastName: 'Chen', birthYear: 2019, birthMonth: 8, gender: 'M', homeroom: null, parents: ['陈fam-parent (fam-parent Chen)'], email: 'fam@example.org', phone: '8055551234' }),
    ]);
    const other = await get(`/classes/${elective}/students`, officer.sid);
    expect(other.body).toEqual(expect.objectContaining({ elective: true, students: [expect.objectContaining({ homeroom: '1-S' })] }));
    expect((await get('/classes/999999/students', officer.sid)).status).toBe(404);
  });

  it('answers empty when there is no current school year', async () => {
    const t = await staff('tea', 'Instructor', { as: 'Primary Instructor' });
    clock.set(new Date('2030-01-01T19:00:00Z'));
    const sid = await personWithUser(admin, app, 'late', 'Instructor', t.personId);
    expect((await get('/my-classes', sid)).body).toEqual([]);
    expect((await get(`/classes/${cls}/students`, sid)).status).toBe(404);
  });

  it('changes the room parent among the parents of the class, ending the previous one yesterday', async () => {
    const primary = await staff('tea', 'Instructor', { as: 'Primary Instructor' });
    const old = await staff('oldroom', 'Room Parent', { as: 'Room Parent' });
    const before = await get(`/classes/${cls}/room-parent`, primary.sid);
    expect(before.body.current).toEqual({ personId: old.personId, name: 'oldroom Wu' });
    expect(before.body.candidates).toEqual([{ personId: family.parentId, name: '陈fam-parent (fam-parent Chen)' }]);
    expect((await put(`/classes/${cls}/room-parent`, primary.sid, { personId: old.personId })).status).toBe(422);
    expect((await put(`/classes/${cls}/room-parent`, old.sid, { personId: family.parentId })).status).toBe(403);

    const res = await put(`/classes/${cls}/room-parent`, primary.sid, { personId: family.parentId });
    expect(res.body.current).toEqual({ personId: family.parentId, name: '陈fam-parent (fam-parent Chen)' });
    const rows = await admin.instructorAssignment.findMany({ where: { role: 'Room Parent' }, orderBy: { id: 'asc' } });
    expect(rows.map((r) => [r.instructorId, r.startDate?.toISOString().slice(0, 10), r.endDate?.toISOString().slice(0, 10)])).toEqual([
      [old.personId, '2026-09-06', '2026-09-30'],
      [family.parentId, '2026-10-01', '2027-06-06'],
    ]);
    const roles = await admin.roleUser.findMany({ where: { user: { personId: family.parentId } }, include: { role: true } });
    expect(roles.map((r) => r.role?.name)).toContain('Room Parent');

    // Changing again the same day removes the row that had only just started.
    await put(`/classes/${cls}/room-parent`, primary.sid, { personId: family.parentId });
    expect(await admin.instructorAssignment.count({ where: { role: 'Room Parent' } })).toBe(2);
  });

  it('lets the teachers of the class enter marks only from May 1 to the end of the school year', async () => {
    const primary = await staff('tea', 'Instructor', { as: 'Primary Instructor' });
    const early = await get(`/classes/${cls}/final-marks`, primary.sid);
    expect(early.body.editable).toBe(false);
    expect(early.body.students).toEqual([expect.objectContaining({ studentId: amy, topThree: null, totalScore: null, progressAward: false })]);
    expect(await admin.studentFinalMark.count()).toBe(0);
    expect((await put(`/classes/${cls}/final-marks`, primary.sid, { marks: [mark(amy)] })).status).toBe(403);

    for (const [now, status] of [['2027-05-01T07:00:00Z', 200], ['2027-06-06T19:00:00Z', 200], ['2027-04-30T19:00:00Z', 403]] as const) {
      clock.set(new Date(now));
      const sid = await personWithUser(admin, app, `u${now}`, 'Instructor', primary.personId);
      expect((await put(`/classes/${cls}/final-marks`, sid, { marks: [mark(amy)] })).status).toBe(status);
    }
    expect(await admin.studentFinalMark.count()).toBe(1);
  });

  it('lets the instruction officer enter marks at any time, updating the same row', async () => {
    const officer = await staff('ins', 'Instruction Officer');
    await put(`/classes/${cls}/final-marks`, officer.sid, { marks: [mark(amy)] });
    const res = await put(`/classes/${cls}/final-marks`, officer.sid, { marks: [mark(amy, { topThree: null, totalScore: 0 })] });
    expect(res.status).toBe(200);
    expect(res.body.editable).toBe(true);
    expect(res.body.students).toEqual([expect.objectContaining({ topThree: null, totalScore: 0, progressAward: true, attendanceAward: true })]);
    expect(await admin.studentFinalMark.count()).toBe(1);
  });

  it('refuses bad marks and elective classes, and hides marks from room parents', async () => {
    const officer = await staff('ins', 'Instruction Officer');
    const room = await staff('room', 'Room Parent', { as: 'Room Parent' });
    for (const bad of [mark(amy, { topThree: 4 }), mark(amy, { totalScore: -1 }), mark(family.parentId), mark(amy, { spiritAward: 'yes' })]) {
      expect((await put(`/classes/${cls}/final-marks`, officer.sid, { marks: [bad] })).status).toBe(422);
    }
    expect((await put(`/classes/${cls}/final-marks`, officer.sid, { marks: [mark(amy), mark(amy)] })).status).toBe(422);
    expect((await get(`/classes/${elective}/final-marks`, officer.sid)).status).toBe(422);
    expect((await get(`/classes/${cls}/final-marks`, room.sid)).status).toBe(403);
    expect(await admin.studentFinalMark.count()).toBe(0);
  });

  it('shows the total scores of the four previous school years to the instruction officer only', async () => {
    const officer = await staff('ins', 'Instruction Officer');
    const primary = await staff('tea', 'Instructor', { as: 'Primary Instructor' });
    const ids = [w.y0];
    for (const y of [2024, 2023, 2022, 2021]) {
      ids.push((await admin.schoolYear.create({ data: { name: `${y}`, startDate: dbDate(`${y}-01-01`), endDate: dbDate(`${y}-12-31`) } })).id);
    }
    const now = new Date();
    for (const [i, schoolYearId] of ids.entries()) await admin.studentFinalMark.create({ data: { schoolYearId, schoolClassId: cls, studentId: amy, totalScore: 80 + i, createdAt: now, updatedAt: now } });
    const res = await get('/final-marks/previous', officer.sid);
    expect(res.body.years.map((y: { name: string }) => y.name)).toEqual(['2025-2026', '2024', '2023', '2022']);
    expect(res.body.students).toEqual([expect.objectContaining({ studentId: amy, scores: [80, 81, 82, 83] })]);
    expect((await get('/final-marks/previous', primary.sid)).status).toBe(403);
  });
});
