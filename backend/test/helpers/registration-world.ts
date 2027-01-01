import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { SessionService } from '../../src/auth/session.service';

export const CSRF = 'csrf-token-for-tests';
export const dbDate = (s: string): Date => new Date(`${s}T00:00:00Z`);

/** Frozen "now" used by the registration suites: regular-price season, registration open, school not started. */
export const SEASON_NOW = new Date('2026-05-01T19:00:00Z');

export interface World {
  y0: number;
  y1: number;
  gPre: number;
  gK: number;
  g1: number;
  g2: number;
  cls: Record<string, number>;
}

/**
 * Two school years (y1 open for registration 2026-03-01..2026-09-01, starts 2026-09-06, fees 2000/38000/early 36000 until
 * 2026-04-01, 75% date 2026-07-01), grades Pre -> K -> 1 -> 2 with 2000-cent book charges in y1, and active classes:
 * K-S, 1-S, 2-S (max 25 each), EC, elective E-open.
 */
export async function buildWorld(admin: PrismaClient): Promise<World> {
  const y0 = (await admin.schoolYear.create({ data: { name: '2025-2026', startDate: dbDate('2025-09-07'), endDate: dbDate('2026-06-07') } })).id;
  const y1 = (
    await admin.schoolYear.create({
      data: {
        name: '2026-2027', startDate: dbDate('2026-09-06'), endDate: dbDate('2027-06-06'), previousSchoolYearId: y0, ageCutoffMonth: 9,
        earlyRegistrationStartDate: dbDate('2026-03-01'), registrationStartDate: dbDate('2026-04-02'), registrationEndDate: dbDate('2026-09-01'),
        registrationFeeInCents: 2000, tuitionInCents: 38000, earlyRegistrationTuitionInCents: 36000, earlyRegistrationEndDate: dbDate('2026-04-01'),
        registration75PercentDate: dbDate('2026-07-01'), electiveClassFeeInCents: 5000, pvaMembershipDueInCents: 1500, cccaMembershipDueInCents: 2000,
        tuitionDiscountForThreeOrMoreChildInCents: 3800, tuitionDiscountForPreKInCents: 4000, tuitionDiscountForInstructorInCents: 10000,
        parentAndStudentClassFeeInCents: 3000, earlyRegistrationParentAndStudentClassFeeInCents: 2800,
      },
    })
  ).id;
  const g2 = (await admin.grade.create({ data: { englishName: 'Two', chineseName: '二年级', shortName: '2' } })).id;
  const g1 = (await admin.grade.create({ data: { englishName: 'One', chineseName: '一年级', shortName: '1', nextGrade: g2 } })).id;
  const gK = (await admin.grade.create({ data: { englishName: 'K', chineseName: '幼稚园', shortName: 'K', nextGrade: g1 } })).id;
  const gPre = (await admin.grade.create({ data: { englishName: 'Pre', chineseName: '学前', shortName: 'Pre', nextGrade: gK } })).id;
  for (const gradeId of [gPre, gK, g1, g2]) await admin.bookCharge.create({ data: { gradeId, schoolYearId: y1, bookChargeInCents: 2000 } });
  const cls: Record<string, number> = {};
  const klass = async (key: string, type: string, gradeId: number | null): Promise<void> => {
    const c = await admin.schoolClass.create({ data: { englishName: key, chineseName: `班${key}`, schoolClassType: type, gradeId, maxSize: 25 } });
    cls[key] = c.id;
    await admin.schoolClassActiveFlag.create({ data: { schoolClassId: c.id, schoolYearId: y1, active: true } });
  };
  await klass('K-S', 'S', gK);
  await klass('1-S', 'S', g1);
  await klass('2-S', 'S', g2);
  await klass('EC', 'EC', null);
  await klass('E-open', 'ELECTIVE', null);
  return { y0, y1, gPre, gK, g1, g2, cls };
}

export async function personWithUser(
  admin: PrismaClient,
  app: INestApplication,
  username: string,
  roleName: string,
  personId?: number,
): Promise<string> {
  const user = await admin.user.create({ data: { username, personId } });
  const role = await admin.role.findFirstOrThrow({ where: { name: roleName } });
  await admin.roleUser.create({ data: { roleId: role.id, userId: user.id } });
  return (await app.get(SessionService).create(user.id, {})).id;
}

/** A parent (Student Parent role, with a session) and children with given birth data, all in one family. */
export async function parentFamily(
  admin: PrismaClient,
  app: INestApplication,
  username: string,
  children: Array<[string, number?, number?]>,
): Promise<{ sid: string; parentId: number; familyId: number; kids: number[] }> {
  const mk = (first: string, by?: number, bm?: number) =>
    admin.person.create({ data: { englishFirstName: first, englishLastName: 'Chen', chineseName: `陈${first}`, gender: 'M', birthYear: by, birthMonth: bm } });
  const parent = await mk(`${username}-parent`);
  const family = await admin.family.create({ data: { parentOneId: parent.id } });
  const kids: number[] = [];
  for (const [name, by, bm] of children) {
    const c = await mk(name, by, bm);
    await admin.familyChild.create({ data: { familyId: family.id, childId: c.id } });
    kids.push(c.id);
  }
  const sid = await personWithUser(admin, app, username, 'Student Parent', parent.id);
  return { sid, parentId: parent.id, familyId: family.id, kids };
}

export const api = (app: INestApplication, method: 'get' | 'post' | 'put' | 'patch' | 'delete', url: string, sid?: string, body?: unknown, headers: Record<string, string> = {}) => {
  let r = request(app.getHttpServer())[method](`/api/v1${url}`).set('Cookie', [...(sid ? [`tocs_session=${sid}`] : []), `tocs_csrf=${CSRF}`]).set('X-CSRF-Token', CSRF);
  for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
  return body === undefined ? r : r.send(body as object);
};

/** The total a parent would have been shown for a registration payment (0 when there is none). */
export async function due(admin: PrismaClient, paymentId: number): Promise<number> {
  return (await admin.registrationPayment.findUnique({ where: { id: paymentId }, select: { grandTotalInCents: true } }))?.grandTotalInCents ?? 0;
}
