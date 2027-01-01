import type { Person } from '@prisma/client';
import {
  assignmentsOf,
  chosenYear,
  familiesOfChildren,
  familiesOfParents,
  fullName,
  requireYear,
  spacedName,
  studentIds,
  text,
  type Builder,
  type Context,
  type FullFamily,
} from './data';

/** The first family of each student of the chosen year, one entry per family. */
async function enrolledFamilies(ctx: Context, classOnly: boolean): Promise<FullFamily[]> {
  const year = await chosenYear(ctx);
  if (!year) return [];
  const rows = (await assignmentsOf(ctx.prisma, year.id)).filter((a) => !classOnly || a.schoolClass !== null);
  const families = await familiesOfChildren(ctx.prisma, studentIds(rows));
  const unique = new Map<number, FullFamily>();
  for (const id of studentIds(rows)) {
    const f = families.get(id)?.[0];
    if (f) unique.set(f.id, f);
  }
  return [...unique.values()].sort((a, b) => a.id - b.id);
}

export const lifetimeWithStudent: Builder = async (ctx) => ({
  header: ['Parent One Name', 'Parent Two Name'],
  rows: (await enrolledFamilies(ctx, false)).filter((f) => f.cccaLifetimeMember).map((f) => [fullName(f.parentOne), fullName(f.parentTwo)]),
});

/** Families with a student last year and no child at all this year, lifetime members left out. */
export const recentFriends: Builder = async (ctx) => {
  const header = ['Parent One Name', 'Parent Two Name', 'Street', 'City', 'State', 'Zipcode', 'Home Phone', 'Email'];
  const year = await chosenYear(ctx);
  const previousId = ctx.query.previousSchoolYearId ?? year?.previousSchoolYearId;
  if (!year || !previousId) return { header, rows: [] };
  await requireYear(ctx.prisma, previousId);
  const current = new Set(studentIds(await assignmentsOf(ctx.prisma, year.id)));
  const left = studentIds(await assignmentsOf(ctx.prisma, previousId)).filter((id) => !current.has(id));
  const families = await familiesOfChildren(ctx.prisma, left);
  const links = await ctx.prisma.familyChild.findMany({ where: { familyId: { in: [...families.values()].flat().map((f) => f.id) } } });
  const stillHere = new Set(links.filter((l) => current.has(l.childId)).map((l) => l.familyId));
  const unique = new Map<number, FullFamily>();
  for (const id of left) {
    const f = families.get(id)?.[0];
    if (f && !stillHere.has(f.id) && !f.cccaLifetimeMember) unique.set(f.id, f);
  }
  return {
    header,
    rows: [...unique.values()].map((f) => [
      spacedName(f.parentOne),
      spacedName(f.parentTwo),
      f.address?.street,
      f.address?.city,
      f.address?.state,
      f.address?.zipcode,
      f.address?.homePhone,
      f.address?.email,
    ]),
  };
};

export const regularVoters: Builder = async (ctx) => {
  const name = (p: Person | null): string => (p?.englishLastName ? spacedName(p) : '');
  const families = (await enrolledFamilies(ctx, true)).filter((f) => !f.cccaLifetimeMember).sort((a, b) => text(a.address?.street).localeCompare(text(b.address?.street)));
  return {
    header: ['Parent One Name', 'Parent Two Name', 'Address', 'email'],
    rows: families.map((f) => {
      const a = f.address;
      return [name(f.parentOne), name(f.parentTwo), a ? `${text(a.street)}, ${text(a.city)}, ${text(a.state)} ${text(a.zipcode)}` : '', a?.email];
    }),
  };
};

export const studentFamilies: Builder = async (ctx) => ({
  header: ['Parent Name', 'Street', 'City', 'State', 'Zipcode', 'Home Phone', 'Email'],
  rows: (await enrolledFamilies(ctx, false)).map((f) => {
    const a = f.address;
    return [fullName(f.parentOne ?? f.parentTwo), a?.street, a?.city, a?.state, a?.zipcode, a?.homePhone, a?.email];
  }),
});

const TOJ_HEADER = ['English First Name', 'English Last Name', 'Chinese Name', 'Class English Name', 'Class Chinese Name', 'Class Short Name', 'Location'];

/** One name per family across both journal lists; the teachers are taken first. */
const journal = (which: 'teachers' | 'students'): Builder => async (ctx) => {
  const year = await chosenYear(ctx);
  if (!year) return { header: TOJ_HEADER, rows: [] };
  const teachers = await ctx.prisma.instructorAssignment.findMany({
    where: { schoolYearId: year.id, role: { in: ['Primary Instructor', 'Secondary Instructor'] }, instructorId: { not: null }, schoolClassId: { not: null } },
    include: { instructor: true, schoolClass: true },
    orderBy: { id: 'asc' },
  });
  const students = (await assignmentsOf(ctx.prisma, year.id)).filter((a) => a.schoolClass !== null).sort((a, b) => (a.gradeId ?? 0) - (b.gradeId ?? 0));
  const ids = [...teachers.map((t) => t.instructorId as number), ...studentIds(students)];
  const [asParent, asChild] = await Promise.all([familiesOfParents(ctx.prisma, ids), familiesOfChildren(ctx.prisma, ids)]);
  const taken = new Set<string>();
  const first = (personId: number): boolean => {
    const family = (asParent.get(personId) ?? asChild.get(personId))?.[0];
    const key = family ? `f${family.id}` : `p${personId}`;
    if (taken.has(key)) return false;
    taken.add(key);
    return true;
  };
  const row = (p: Person, c: NonNullable<(typeof students)[number]['schoolClass']>) => [p.englishFirstName, p.englishLastName, p.chineseName, c.englishName, c.chineseName, c.shortName, c.location];
  const teacherRows = teachers.filter((t) => first(t.instructorId as number)).map((t) => row(t.instructor!, t.schoolClass!));
  if (which === 'teachers') return { header: TOJ_HEADER, rows: teacherRows };
  return { header: TOJ_HEADER, rows: students.filter((a) => first(a.studentId as number)).map((a) => row(a.student!, a.schoolClass!)) };
};

export const tojTeachers = journal('teachers');
export const tojStudents = journal('students');

export const mailChimp: Builder = async (ctx) => {
  const header = ['English First Name', 'English Last Name', 'Email Address', 'Current CCCA Member', 'Current TOCS family'];
  const enrolled = new Set<number>();
  const year = await chosenYear(ctx);
  if (year) {
    const links = await ctx.prisma.familyChild.findMany({ where: { childId: { in: studentIds(await assignmentsOf(ctx.prisma, year.id)) } } });
    for (const l of links) enrolled.add(l.familyId);
  }
  const families = await ctx.prisma.family.findMany({
    where: { address: { email: { not: '' } }, OR: [{ parentOneId: { not: null } }, { parentTwoId: { not: null } }] },
    include: { parentOne: true, parentTwo: true, address: true },
    orderBy: { id: 'asc' },
  });
  return {
    header,
    rows: families
      .filter((f) => f.address?.email)
      .map((f) => {
        const p = f.parentOne ?? f.parentTwo;
        const flags = enrolled.has(f.id) ? ['Y', 'Y'] : [f.cccaLifetimeMember ? 'Y' : 'N', 'N'];
        return [p?.englishFirstName, p?.englishLastName, f.address!.email, ...flags];
      }),
  };
};
