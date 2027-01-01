import type { Person } from '@prisma/client';
import { assignmentsOf, byClassThenName, chosenYear, familiesOfChildren, familiesOfParents, fullName, shortClass, studentIds, text, type Builder, type Context } from './data';

const ROLES = ['Primary Instructor', 'Room Parent', 'Secondary Instructor', 'Teaching Assistant'];

/** The current year's students who have a class, in class-list order. */
async function classLists(ctx: Context) {
  const year = await chosenYear({ ...ctx, query: {} });
  if (!year) return { year, rows: [] };
  return { year, rows: (await assignmentsOf(ctx.prisma, year.id)).filter((a) => a.schoolClass !== null).sort(byClassThenName) };
}

export const studentsByClass: Builder = async (ctx) => {
  const { rows } = await classLists(ctx);
  const ids = studentIds(rows);
  const [asChild, asParent] = await Promise.all([familiesOfChildren(ctx.prisma, ids), familiesOfParents(ctx.prisma, ids)]);
  return {
    header: ['Class Short Name', 'English First Name', 'English Last Name', 'Chinese Name', 'Parent One', 'Parent Two', 'Family Email', 'Family Home Phone'],
    rows: rows.map((a) => {
      const s = a.student!;
      const family = asChild.get(s.id)?.[0];
      // An adult student has no parents but still has contact data.
      const contact = (family ?? asParent.get(s.id)?.[0])?.address;
      return [shortClass(a), s.englishFirstName, s.englishLastName, s.chineseName, fullName(family?.parentOne), fullName(family?.parentTwo), contact?.email, contact?.homePhone];
    }),
  };
};

const classInfo = (elective: boolean): Builder => async (ctx) => {
  const header = ['Chinese Name', 'English Name', 'Location', 'Student Count', 'Primary Instructor', 'Room Parent', 'Secondary Instructor', 'Teaching Assistant'];
  const year = await chosenYear({ ...ctx, query: {} });
  if (!year) return { header, rows: [] };
  const flags = await ctx.prisma.schoolClassActiveFlag.findMany({ where: { schoolYearId: year.id, active: true }, include: { schoolClass: true } });
  const classes = flags
    .map((f) => f.schoolClass!)
    .filter((c) => (elective ? c.schoolClassType === 'ELECTIVE' : c.schoolClassType !== 'ELECTIVE' && c.gradeId !== null))
    .sort((a, b) => (elective ? text(a.englishName).localeCompare(text(b.englishName)) : a.gradeId! - b.gradeId! || a.id - b.id));
  const assignments = await assignmentsOf(ctx.prisma, year.id);
  const staff = await ctx.prisma.instructorAssignment.findMany({
    where: { schoolYearId: year.id, instructorId: { not: null } },
    include: { instructor: true },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
  });
  return {
    header,
    rows: classes.map((c) => {
      const named = (role: string): string => {
        const people = staff.filter((s) => s.schoolClassId === c.id && s.role === role).map((s) => s.instructor as Person);
        return [...new Set(people.map(fullName))].join(';');
      };
      const size = assignments.filter((a) => (elective ? a.electiveClassId : a.schoolClassId) === c.id).length;
      return [c.chineseName, c.englishName, c.location, size, ...ROLES.map(named)];
    }),
  };
};

export const gradeClasses = classInfo(false);
export const electiveClasses = classInfo(true);

export const yearbook: Builder = async (ctx) => {
  const { rows } = await classLists(ctx);
  return {
    header: ['Class', 'Student ID', 'First Name', 'Last Name', 'Chinese Name', 'Gender'],
    rows: rows.map((a) => [shortClass(a), a.studentId, a.student!.englishFirstName, a.student!.englishLastName, a.student!.chineseName, a.student!.gender]),
  };
};

export const finalMarks: Builder = async (ctx) => {
  const { year, rows } = await classLists(ctx);
  const marks = year ? await ctx.prisma.studentFinalMark.findMany({ where: { schoolYearId: year.id }, orderBy: { id: 'asc' } }) : [];
  return {
    header: ['Class Short Name', 'English First Name', 'English Last Name', 'Chinese Name', '前三名', '進步獎', '精神獎', '全勤獎', '博雄學藝獎', '總成績'],
    rows: rows.map((a) => {
      const s = a.student!;
      const m = marks.filter((x) => x.studentId === a.studentId && x.schoolClassId === a.schoolClassId).at(-1);
      // Six mark columns even without a row (the old file came out one column short there).
      const values = m ? [m.topThree, m.progressAward, m.spiritAward, m.attendanceAward, m.talentAward ?? false, m.totalScore] : ['', '', '', '', '', ''];
      return [shortClass(a), s.englishFirstName, s.englishLastName, s.chineseName, ...values];
    }),
  };
};
