import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { seed } from '../prisma/seed';
import { AppModule } from '../src/app.module';
import { Clock, FixedClock } from '../src/common/clock';
import { configureApp } from '../src/configure-app';
import { DocumentsService } from '../src/documents/documents.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { appRoleUrl, resetDatabase, testDatabaseUrl } from './helpers/db';
import { api, buildWorld, dbDate, parentFamily, personWithUser, type World } from './helpers/registration-world';

const OCTOBER = new Date('2026-10-01T19:00:00Z');
/** Every string of a pdfmake definition, in order. */
const texts = (node: unknown): string[] => {
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap(texts);
  if (node && typeof node === 'object') return Object.entries(node).flatMap(([k, v]) => (['text', 'content', 'table', 'body', 'stack', 'columns'].includes(k) ? texts(v) : []));
  return [];
};

describe('PDF forms (app connected as tocs_app)', () => {
  const clock = new FixedClock(OCTOBER);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let w: World;
  let family: Awaited<ReturnType<typeof parentFamily>>;
  let docs: DocumentsService;

  const staff = async (username: string, role: string) => personWithUser(admin, app, username, role, (await admin.person.create({ data: { englishFirstName: username, englishLastName: 'Wu' } })).id);
  const download = (path: string, sid: string) =>
    request(app.getHttpServer())
      .get(`/api/v1/documents/${path}`)
      .set('Cookie', `tocs_session=${sid}`)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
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
    docs = app.get(DocumentsService);
  });

  beforeEach(async () => {
    await resetDatabase();
    await seed(admin);
    w = await buildWorld(admin);
    await admin.schoolYear.update({ where: { id: w.y0 }, data: { startDate: dbDate('2025-01-01'), endDate: dbDate('2025-12-31') } });
    family = await parentFamily(admin, app, 'fam', [['Zed', 2019, 8], ['Amy', 2019, 8]]);
    for (const studentId of family.kids) {
      await admin.studentClassAssignment.create({ data: { schoolYearId: w.y1, studentId, gradeId: w.g1, schoolClassId: w.cls['1-S'], electiveClassId: w.cls['E-open'] } });
    }
    await admin.schoolClass.update({ where: { id: w.cls['1-S'] }, data: { location: 'Room 3', shortName: '1-S' } });
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('gives each form to its own office only, as a PDF with the Chinese font embedded, and records it', async () => {
    const forms: Array<[string, string]> = [
      ['class-lists.pdf', 'Registration Officer'],
      ['class-lists.pdf?elective=true', 'Registration Officer'],
      ['students-by-name.pdf', 'Registration Officer'],
      ['picture-taking-form.pdf', 'Communication Officer'],
      ['fire-drill-form.pdf', 'Activity Officer'],
    ];
    const sids: Record<string, string> = {};
    for (const [i, role] of ['Registration Officer', 'Communication Officer', 'Activity Officer'].entries()) sids[role] = await staff(`u${i}`, role);
    for (const [path, role] of forms) {
      const res = await download(path, sids[role]);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="[a-z_]+\.pdf"$/);
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      expect((res.body as Buffer).toString('latin1')).toContain('/FontFile2');
      expect((await download(path, family.sid)).status).toBe(403);
      expect((await api(app, 'get', `/documents/${path}`)).status).toBe(401);
    }
    expect((await download('fire-drill-form.pdf', sids['Communication Officer'])).status).toBe(403);
    expect(await admin.auditLog.count({ where: { action: 'documents.generated' } })).toBe(forms.length);
  });

  it('lists the students of each class by last then first name, with a blank where no teacher is assigned', async () => {
    const body = texts(await docs.classLists(false));
    expect(body).toContain('班1-S(1-S) : Classroom Room 3');
    expect(body).toContain('Teacher Name:  老師');
    expect(body.indexOf('Amy')).toBeLessThan(body.indexOf('Zed'));
    expect(texts(await docs.classLists(true))).toContain('班E-open(E-open) : Classroom ');
  });

  it('fills the forms with the teacher, the room parent, and the other columns', async () => {
    const add = async (role: string, first: string) => {
      const p = await admin.person.create({ data: { englishFirstName: first, englishLastName: 'Wu' } });
      await admin.instructorAssignment.create({ data: { schoolYearId: w.y1, schoolClassId: w.cls['1-S'], instructorId: p.id, role, startDate: dbDate('2026-09-06'), endDate: dbDate('2027-06-06') } });
    };
    await add('Primary Instructor', 'Tea');
    await add('Room Parent', 'Rosa');
    const picture = texts(await docs.pictureTakingForm());
    expect(picture).toEqual(expect.arrayContaining(['班1-S(1-S) : Room 3', 'Teacher Name: Tea Wu 老師', 'Room Parent Name: Rosa Wu', String(family.kids[1]), 'M']));
    const drill = texts(await docs.fireDrillForm());
    expect(drill).toEqual(expect.arrayContaining(['2026-2027 Thousand Oaks Chinese School Fire Drill Form', 'Classroom #: Room 3', 'Teacher Signature:', '5']));
    expect(drill).not.toContain('6'); // two students and three spare lines
    expect(texts(await docs.studentsByName())).toEqual(expect.arrayContaining(['Chen', 'Amy', '陈Amy', '1-S', 'Room 3', '班E-open']));
  });

  it('still produces a document when there is nothing to list', async () => {
    await admin.studentClassAssignment.deleteMany();
    const sid = await staff('act', 'Activity Officer');
    expect((await download('fire-drill-form.pdf', sid)).status).toBe(200);
  });
});
