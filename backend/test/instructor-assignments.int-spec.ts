import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { seed } from '../prisma/seed';
import { RoleDerivationService } from '../src/access/role-derivation.service';
import { AppModule } from '../src/app.module';
import { Clock, FixedClock } from '../src/common/clock';
import { configureApp } from '../src/configure-app';
import { PrismaService } from '../src/prisma/prisma.service';
import { appRoleUrl, resetDatabase, testDatabaseUrl } from './helpers/db';
import { api, buildWorld, personWithUser, SEASON_NOW, type World } from './helpers/registration-world';

describe('instructor assignments (app connected as tocs_app)', () => {
  const clock = new FixedClock(SEASON_NOW);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let w: World;
  let sidReg: string;
  let teacher: number;

  const person = async (first: string) => (await admin.person.create({ data: { englishFirstName: first, englishLastName: 'Wu' } })).id;
  const body = (over: Record<string, unknown> = {}) => ({ schoolYearId: w.y1, schoolClassId: w.cls['1-S'], role: 'Primary Instructor', startDate: '2026-09-06', endDate: '2027-06-06', ...over });
  const add = (personId: number, over: Record<string, unknown> = {}, sid = sidReg) => api(app, 'post', `/people/${personId}/instructor-assignments`, sid, body(over));
  const rolesOf = async (personId: number) =>
    (await admin.roleUser.findMany({ where: { user: { personId } }, include: { role: true } })).map((r) => r.role?.name).sort();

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
    // y0 ended 2026-06-07; move it into the past so y1 is the current year.
    await admin.schoolYear.update({ where: { id: w.y0 }, data: { startDate: new Date('2025-01-01'), endDate: new Date('2025-12-31') } });
    sidReg = await personWithUser(admin, app, 'iareg', 'Registration Officer', await person('Reg'));
    teacher = await person('Tea');
    await personWithUser(admin, app, 'iateacher', 'Student Parent', teacher);
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('is for the registration office only', async () => {
    const sidParent = await personWithUser(admin, app, 'iaparent', 'Student Parent', await person('Par'));
    expect((await api(app, 'get', `/people/${teacher}/instructor-assignments`)).status).toBe(401);
    expect((await api(app, 'get', `/people/${teacher}/instructor-assignments`, sidParent)).status).toBe(403);
    expect((await add(teacher, {}, sidParent)).status).toBe(403);
  });

  it('lists the assignments with the years and classes that can be chosen', async () => {
    await add(teacher);
    const res = await api(app, 'get', `/people/${teacher}/instructor-assignments`, sidReg);
    expect(res.body.assignments).toEqual([expect.objectContaining({ role: 'Primary Instructor', schoolYearName: '2026-2027', className: '班1-S(1-S)', startDate: '2026-09-06', endDate: '2027-06-06', editable: true })]);
    expect(res.body.years.map((y: { id: number }) => y.id)).toEqual([w.y1]);
    expect(res.body.years[0].classes).toContainEqual({ id: w.cls['1-S'], name: '班1-S(1-S)' });
    expect((await api(app, 'get', '/people/999999/instructor-assignments', sidReg)).status).toBe(404);
  });

  it('refuses bad input: past year, inactive class, unknown role, end before start, overlap', async () => {
    expect((await add(teacher, { schoolYearId: w.y0 })).status).toBe(422);
    const idle = (await admin.schoolClass.create({ data: { englishName: 'Idle', schoolClassType: 'S' } })).id;
    expect((await add(teacher, { schoolClassId: idle })).status).toBe(422);
    expect((await add(teacher, { role: 'Boss' })).status).toBe(422);
    expect((await add(teacher, { startDate: '2027-01-01', endDate: '2026-12-31' })).status).toBe(422);
    expect((await add(teacher, { endDate: '2026-12-31' })).status).toBe(201);
    const other = await person('Oth');
    const overlap = await add(other, { startDate: '2026-12-31' });
    expect([overlap.status, overlap.body.code]).toEqual([422, 'OVERLAP']);
    expect((await add(other, { startDate: '2027-01-01' })).status).toBe(201);
    expect((await add(other, { role: 'Room Parent' })).status).toBe(201);
  });

  it('grants the derived role on add and removes it on delete', async () => {
    const created = await add(teacher);
    expect(await rolesOf(teacher)).toEqual(['Instructor', 'Student Parent']);
    const id = created.body.assignments[0].id;
    expect((await api(app, 'patch', `/instructor-assignments/${id}`, sidReg, body({ role: 'Room Parent' }))).status).toBe(200);
    expect(await rolesOf(teacher)).toEqual(['Room Parent', 'Student Parent']);
    expect((await api(app, 'delete', `/instructor-assignments/${id}`, sidReg)).status).toBe(200);
    expect(await rolesOf(teacher)).toEqual(['Student Parent']);
    expect(await admin.auditLog.count({ where: { targetType: 'instructor_assignment' } })).toBe(3);
  });

  it('derives the roles again when the current school year changes', async () => {
    await add(teacher);
    clock.set(new Date('2027-07-01T19:00:00Z'));
    await app.get(RoleDerivationService).adjustAll();
    expect(await rolesOf(teacher)).toEqual(['Student Parent']);
    clock.set(SEASON_NOW);
    await app.get(RoleDerivationService).adjustAll();
    expect(await rolesOf(teacher)).toEqual(['Instructor', 'Student Parent']);
  });
});
