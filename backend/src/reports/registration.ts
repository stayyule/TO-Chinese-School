import type { Person } from '@prisma/client';
import { AppError } from '../common/errors';
import { fromDbDate } from '../common/pacific-date';
import {
  assignmentsOf,
  byClassThenName,
  chosenYear,
  familiesOfChildren,
  fullName,
  plainName,
  requireYear,
  shortClass,
  studentIds,
  text,
  type Builder,
  type Context,
} from './data';

export const homePhones: Builder = async ({ prisma }) => {
  const rows = await prisma.address.findMany({ where: { homePhone: { not: null } }, select: { homePhone: true }, distinct: ['homePhone'], orderBy: { homePhone: 'asc' } });
  return { header: ['Home Phone'], rows: rows.filter((r) => r.homePhone).map((r) => [r.homePhone]) };
};

/** Families of students below grade id 12 last year who have no assignment this year (the old script's conditions). */
export const registrationReminder: Builder = async (ctx) => {
  const header = ['Family Id', 'Family Email'];
  const year = await chosenYear(ctx);
  const previousId = ctx.query.previousSchoolYearId ?? year?.previousSchoolYearId;
  if (!year || !previousId) return { header, rows: [] };
  await requireYear(ctx.prisma, previousId);
  const current = new Set(studentIds(await assignmentsOf(ctx.prisma, year.id)));
  const ids = studentIds((await assignmentsOf(ctx.prisma, previousId)).filter((a) => a.gradeId !== null && a.gradeId < 12)).filter((id) => !current.has(id));
  const families = await familiesOfChildren(ctx.prisma, ids);
  const emails = new Map<number, string | null>();
  for (const id of ids) {
    const f = families.get(id)?.find((x) => x.address !== null);
    if (f) emails.set(f.id, f.address!.email);
  }
  return { header, rows: [...emails] };
};

/** People born in the chosen range who were ever assigned, with the school years they were assigned in. */
async function peopleByAge({ prisma, query }: Context) {
  const { fromYear, fromMonth, toYear, toMonth } = query;
  if (!fromYear || !fromMonth || !toYear || !toMonth) throw new AppError(422, 'VALIDATION_ERROR', 'Validation failed', ['fromYear, fromMonth, toYear and toMonth are required']);
  const born = await prisma.person.findMany({ where: { birthYear: { gte: fromYear, lte: toYear } }, orderBy: { id: 'asc' } });
  // A missing month does not exclude anyone.
  const inRange = born.filter(
    (p) => !(p.birthMonth && ((p.birthYear === fromYear && p.birthMonth < fromMonth) || (p.birthYear === toYear && p.birthMonth > toMonth))),
  );
  const assignments = await prisma.studentClassAssignment.findMany({
    where: { studentId: { in: inRange.map((p) => p.id) }, schoolYearId: { not: null } },
    select: { studentId: true, schoolYearId: true },
  });
  const years = new Map<number, Set<number>>();
  for (const a of assignments) years.set(a.studentId!, (years.get(a.studentId!) ?? new Set()).add(a.schoolYearId!));
  const people = inRange.filter((p) => years.has(p.id));
  const all = await prisma.schoolYear.findMany({ orderBy: [{ startDate: 'asc' }, { id: 'asc' }] });
  return { people, years, all };
}

/** Attendance in the four school years ending with the chosen (default current) one. */
export const attendanceYears: Builder = async (ctx) => {
  const { people, years, all } = await peopleByAge(ctx);
  const last = await chosenYear(ctx);
  const end = last ? all.findIndex((y) => y.id === last.id) : all.length - 1;
  const shown = all.slice(Math.max(0, end - 3), end + 1);
  return {
    header: ['Student Name', ...shown.map((y) => `Attended ${text(y.name)}`)],
    rows: people.map((p) => [fullName(p), ...shown.map((y) => (years.get(p.id)!.has(y.id) ? 'YES' : 'NO'))]),
  };
};

export const contactByAge: Builder = async (ctx) => {
  const { people, years, all } = await peopleByAge(ctx);
  const families = await familiesOfChildren(ctx.prisma, people.map((p) => p.id));
  return {
    header: ['Student Name', 'Parent One Name', 'Parent Two Name', 'Family Email', 'Family Home Phone', 'Last Registered School Year'],
    rows: people.map((p) => {
      const f = families.get(p.id)?.[0];
      const last = all.filter((y) => years.get(p.id)!.has(y.id)).at(-1);
      return [fullName(p), fullName(f?.parentOne), fullName(f?.parentTwo), f?.address?.email, f?.address?.homePhone, `School Year ${text(last?.name)}`];
    }),
  };
};

/** Each assigned student of the chosen year, once. */
async function studentsOfYear(ctx: Context): Promise<{ year: Awaited<ReturnType<typeof chosenYear>>; students: Person[] }> {
  const year = await chosenYear(ctx);
  const rows = year ? await assignmentsOf(ctx.prisma, year.id) : [];
  return { year, students: [...new Map(rows.map((a) => [a.studentId, a.student!])).values()] };
}

/** Counts per key, sorted, with the blank (unknown) bucket last. */
function counted(keys: string[]): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => Number(a === '') - Number(b === '') || a.localeCompare(b, 'en', { numeric: true }));
}

export const countBySchoolAge: Builder = async (ctx) => {
  const { year, students } = await studentsOfYear(ctx);
  const start = year?.startDate ? Number(fromDbDate(year.startDate).slice(0, 4)) : null;
  const age = (p: Person): string => {
    if (start === null || !p.birthYear || !p.birthMonth) return '';
    return String(start - p.birthYear - ((year!.ageCutoffMonth ?? 12) <= p.birthMonth ? 1 : 0));
  };
  return { header: ['School Age', 'Student Count'], rows: counted(students.map(age)) };
};

export const countByZip: Builder = async (ctx) => {
  const { students } = await studentsOfYear(ctx);
  const families = await familiesOfChildren(ctx.prisma, students.map((s) => s.id));
  return { header: ['Zipcode', 'Student Count'], rows: counted(students.map((s) => text(families.get(s.id)?.[0]?.address?.zipcode).slice(0, 5))) };
};

export const refundPayees: Builder = async (ctx) => {
  const header = ['Payee Name', 'Payee Chinese Name', 'Payee Nickname', 'Street Address', 'City', 'State', 'Zip Code', 'Home Phone Number', 'Class', 'Student Chinese Name', 'Student English Name', 'Teacher Name'];
  const year = await chosenYear(ctx);
  if (!year) return { header, rows: [] };
  const rows = (await assignmentsOf(ctx.prisma, year.id)).sort(byClassThenName);
  const families = await familiesOfChildren(ctx.prisma, studentIds(rows));
  const teachers = await ctx.prisma.instructorAssignment.findMany({
    where: { schoolYearId: year.id, role: 'Primary Instructor', instructorId: { not: null } },
    include: { instructor: true },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
  });
  return {
    header,
    rows: rows.map((a) => {
      const f = families.get(a.studentId as number)?.[0];
      const address = f?.address;
      const teacher = teachers.filter((t) => t.schoolClassId === a.schoolClassId && a.schoolClassId !== null).at(-1)?.instructor;
      return [
        plainName(f?.parentOne),
        f?.parentOne?.chineseName,
        '',
        address?.street,
        address?.city,
        address?.state,
        address?.zipcode,
        address?.homePhone,
        shortClass(a),
        a.student!.chineseName,
        plainName(a.student),
        plainName(teacher),
      ];
    }),
  };
};
