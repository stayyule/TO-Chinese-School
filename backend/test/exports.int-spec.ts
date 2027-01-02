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

const OCTOBER = new Date('2026-10-01T19:00:00Z');

describe('CSV exports (app connected as tocs_app)', () => {
  const clock = new FixedClock(OCTOBER);
  const admin = new PrismaClient({ datasourceUrl: testDatabaseUrl() });
  const appPrisma = new PrismaService({ datasourceUrl: appRoleUrl() });
  let app: INestApplication;
  let w: World;
  let stay: Awaited<ReturnType<typeof parentFamily>>;
  let gone: Awaited<ReturnType<typeof parentFamily>>;
  let teacher: number;
  const sids: Record<string, string> = {};

  const csv = async (path: string, role: string) => {
    const res = await api(app, 'get', `/exports/${path}`, sids[role]);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="[a-z_-]+\.csv"$/);
    return res.text.replace('\uFEFF', '').trimEnd().split('\r\n');
  };
  const assign = (schoolYearId: number, studentId: number, over: Record<string, unknown> = {}) =>
    admin.studentClassAssignment.create({ data: { schoolYearId, studentId, gradeId: w.g1, schoolClassId: w.cls['1-S'], ...over } });
  const address = async (familyId: number, data: Record<string, string>) => {
    const a = await admin.address.create({ data });
    await admin.family.update({ where: { id: familyId }, data: { addressId: a.id } });
  };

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
    await admin.schoolYear.update({ where: { id: w.y0 }, data: { startDate: dbDate('2025-01-01'), endDate: dbDate('2025-12-31') } });
    await admin.schoolClass.update({ where: { id: w.cls['1-S'] }, data: { shortName: '1-S', location: 'Room 3' } });
    // "stay" has Amy in school last year and this year; "gone" had Bob last year only.
    stay = await parentFamily(admin, app, 'stay', [['Amy', 2019, 8]]);
    gone = await parentFamily(admin, app, 'gone', [['Bob', 2018, 12]]);
    await address(stay.familyId, { street: '1 Oak', city: 'TO', state: 'CA', zipcode: '91360-1234', homePhone: '8055550001', email: 'stay@example.org' });
    await address(gone.familyId, { street: '2 Elm', city: 'TO', state: 'CA', zipcode: '91362', homePhone: '+8055550002', email: 'gone@example.org' });
    await assign(w.y0, stay.kids[0]);
    await assign(w.y1, stay.kids[0]);
    await assign(w.y0, gone.kids[0]);
    teacher = (await admin.person.create({ data: { englishFirstName: 'Tea', englishLastName: 'Wu', chineseName: '吴老师' } })).id;
    await admin.instructorAssignment.create({ data: { schoolYearId: w.y1, schoolClassId: w.cls['1-S'], instructorId: teacher, role: 'Primary Instructor', startDate: dbDate('2026-09-06'), endDate: dbDate('2027-06-06') } });
    for (const [i, role] of ['Activity Officer', 'Communication Officer', 'Instruction Officer', 'CCCA Staff', 'Registration Officer'].entries()) {
      const p = await admin.person.create({ data: { englishFirstName: `Staff${i}`, englishLastName: 'Lee' } });
      sids[role] = await personWithUser(admin, app, `staff${i}`, role, p.id);
    }
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    await resetDatabase();
  });

  it('gives each group of reports to its own role only and records every export', async () => {
    const groups: Array<[string, string]> = [
      ['activity/students-by-class', 'Activity Officer'],
      ['communication/yearbook', 'Communication Officer'],
      ['instruction/final-marks', 'Instruction Officer'],
      ['ccca/mail-chimp', 'CCCA Staff'],
      ['registration/home-phones', 'Registration Officer'],
    ];
    for (const [path, owner] of groups) {
      expect((await api(app, 'get', `/exports/${path}`)).status).toBe(401);
      for (const [, role] of groups) {
        expect((await api(app, 'get', `/exports/${path}`, sids[role])).status).toBe(role === owner ? 200 : 403);
      }
      expect((await api(app, 'get', `/exports/${path}`, stay.sid)).status).toBe(403);
    }
    expect((await api(app, 'get', '/exports/ccca/nothing', sids['CCCA Staff'])).status).toBe(404);
    const logged = await admin.auditLog.findMany({ where: { action: 'exports.downloaded' } });
    expect(logged).toHaveLength(groups.length);
    expect(logged[0].meta).toEqual(expect.objectContaining({ report: 'students-by-class', rows: 1 }));
  });

  it('activity: students by class and class information', async () => {
    expect(await csv('activity/students-by-class', 'Activity Officer')).toEqual([
      'Class Short Name,English First Name,English Last Name,Chinese Name,Parent One,Parent Two,Family Email,Family Home Phone',
      '1-S,Amy,Chen,陈Amy,陈stay-parent(stay-parent Chen),,stay@example.org,8055550001',
    ]);
    const grade = await csv('activity/grade-classes', 'Activity Officer');
    expect(grade[0]).toBe('Chinese Name,English Name,Location,Student Count,Primary Instructor,Room Parent,Secondary Instructor,Teaching Assistant');
    expect(grade).toContain('班1-S,1-S,Room 3,1,吴老师(Tea Wu),,,');
    expect((await csv('activity/elective-classes', 'Activity Officer'))[1]).toBe('班E-open,E-open,,0,,,,');
  });

  it('communication and instruction: yearbook list and final marks with a blank row for unmarked students', async () => {
    expect(await csv('communication/yearbook', 'Communication Officer')).toEqual(['Class,Student ID,First Name,Last Name,Chinese Name,Gender', `1-S,${stay.kids[0]},Amy,Chen,陈Amy,M`]);
    const header = 'Class Short Name,English First Name,English Last Name,Chinese Name,前三名,進步獎,精神獎,全勤獎,博雄學藝獎,總成績';
    expect(await csv('instruction/final-marks', 'Instruction Officer')).toEqual([header, '1-S,Amy,Chen,陈Amy,,,,,,']);
    await admin.studentFinalMark.create({ data: { schoolYearId: w.y1, schoolClassId: w.cls['1-S'], studentId: stay.kids[0], topThree: 2, progressAward: true, totalScore: 91.5, createdAt: OCTOBER, updatedAt: OCTOBER } });
    expect((await csv('instruction/final-marks', 'Instruction Officer'))[1]).toBe('1-S,Amy,Chen,陈Amy,2,true,false,false,false,91.5');
  });

  it('ccca: members, friends, voters, families and the mailing list', async () => {
    expect((await csv('ccca/lifetime-with-student', 'CCCA Staff')).length).toBe(1);
    expect(await csv('ccca/recent-friends', 'CCCA Staff')).toEqual([
      'Parent One Name,Parent Two Name,Street,City,State,Zipcode,Home Phone,Email',
      "陈gone-parent (gone-parent Chen),,2 Elm,TO,CA,91362,'+8055550002,gone@example.org",
    ]);
    expect(await csv('ccca/regular-voters', 'CCCA Staff')).toEqual(['Parent One Name,Parent Two Name,Address,email', '陈stay-parent (stay-parent Chen),,"1 Oak, TO, CA 91360-1234",stay@example.org']);
    expect(await csv('ccca/student-families', 'CCCA Staff')).toEqual(['Parent Name,Street,City,State,Zipcode,Home Phone,Email', '陈stay-parent(stay-parent Chen),1 Oak,TO,CA,91360-1234,8055550001,stay@example.org']);
    const chimp = await csv('ccca/mail-chimp', 'CCCA Staff');
    expect(chimp).toEqual(['English First Name,English Last Name,Email Address,Current CCCA Member,Current TOCS family', 'stay-parent,Chen,stay@example.org,Y,Y', 'gone-parent,Chen,gone@example.org,N,N']);
    await admin.family.updateMany({ data: { cccaLifetimeMember: true } });
    expect((await csv('ccca/lifetime-with-student', 'CCCA Staff'))[1]).toBe('陈stay-parent(stay-parent Chen),');
    expect((await csv('ccca/recent-friends', 'CCCA Staff')).length).toBe(1);
    expect((await csv('ccca/regular-voters', 'CCCA Staff')).length).toBe(1);
  });

  it('ccca: the journal lists take one name per family, teachers first', async () => {
    const header = 'English First Name,English Last Name,Chinese Name,Class English Name,Class Chinese Name,Class Short Name,Location';
    expect(await csv('ccca/toj-teachers', 'CCCA Staff')).toEqual([header, 'Tea,Wu,吴老师,1-S,班1-S,1-S,Room 3']);
    expect(await csv('ccca/toj-students', 'CCCA Staff')).toEqual([header, 'Amy,Chen,陈Amy,1-S,班1-S,1-S,Room 3']);
    // Once the teacher belongs to Amy's family, Amy's family is already covered.
    await admin.family.update({ where: { id: stay.familyId }, data: { parentTwoId: teacher } });
    expect(await csv('ccca/toj-students', 'CCCA Staff')).toEqual([header]);
  });

  it('registration: phones, reminders, counts and the refund payees', async () => {
    expect((await csv('registration/home-phones', 'Registration Officer')).sort()).toEqual(["'+8055550002", '8055550001', 'Home Phone']);
    expect(await csv('registration/registration-reminder', 'Registration Officer')).toEqual(['Family Id,Family Email', `${gone.familyId},gone@example.org`]);
    expect(await csv('registration/count-by-school-age', 'Registration Officer')).toEqual(['School Age,Student Count', '7,1']);
    expect(await csv('registration/count-by-zip', 'Registration Officer')).toEqual(['Zipcode,Student Count', '91360,1']);
    expect(await csv(`registration/count-by-zip?schoolYearId=${w.y0}`, 'Registration Officer')).toEqual(['Zipcode,Student Count', '91360,1', '91362,1']);
    expect(await csv('registration/refund-payees', 'Registration Officer')).toEqual([
      'Payee Name,Payee Chinese Name,Payee Nickname,Street Address,City,State,Zip Code,Home Phone Number,Class,Student Chinese Name,Student English Name,Teacher Name',
      'stay-parent Chen,陈stay-parent,,1 Oak,TO,CA,91360-1234,8055550001,1-S,陈Amy,Amy Chen,Tea Wu',
    ]);
  });

  it('registration: lists by age take the range from the page', async () => {
    const range = 'fromYear=2018&fromMonth=12&toYear=2019&toMonth=7';
    expect(await csv(`registration/attendance-years?${range}`, 'Registration Officer')).toEqual(['Student Name,Attended 2025-2026,Attended 2026-2027', '陈Bob(Bob Chen),YES,NO']);
    expect(await csv(`registration/contact-by-age?${range}`, 'Registration Officer')).toEqual([
      'Student Name,Parent One Name,Parent Two Name,Family Email,Family Home Phone,Last Registered School Year',
      "陈Bob(Bob Chen),陈gone-parent(gone-parent Chen),,gone@example.org,'+8055550002,School Year 2025-2026",
    ]);
    expect((await api(app, 'get', '/exports/registration/contact-by-age', sids['Registration Officer'])).status).toBe(422);
    expect((await api(app, 'get', '/exports/registration/contact-by-age?fromYear=2019&fromMonth=13&toYear=2019&toMonth=1', sids['Registration Officer'])).status).toBe(422);
  });

  it('answers with just the header when there is no school year to report on', async () => {
    await admin.studentClassAssignment.deleteMany();
    await admin.instructorAssignment.deleteMany();
    clock.set(new Date('2031-01-01T19:00:00Z'));
    try {
      const p = await admin.person.create({ data: { englishFirstName: 'Late', englishLastName: 'Lee' } });
      sids['CCCA Staff'] = await personWithUser(admin, app, 'late', 'CCCA Staff', p.id);
      expect((await csv('ccca/regular-voters', 'CCCA Staff')).length).toBe(1);
    } finally {
      clock.set(OCTOBER);
    }
  });
});
