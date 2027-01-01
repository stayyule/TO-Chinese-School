import type { Address, Family, Person, SchoolYear } from '@prisma/client';
import { AppError } from '../common/errors';
import type { PrismaService } from '../prisma/prisma.service';
import type { SchoolYearLookup } from '../school-year/school-year.lookup';
import type { Cell } from './csv';
import type { ExportQueryDto } from './dto';

export interface Report {
  header: string[];
  rows: Cell[][];
}
export interface Context {
  prisma: PrismaService;
  schoolYears: SchoolYearLookup;
  query: ExportQueryDto;
}
export type Builder = (ctx: Context) => Promise<Report>;

export type FullFamily = Family & { parentOne: Person | null; parentTwo: Person | null; address: Address | null };

export const text = (v: string | null | undefined): string => v ?? '';
/** "中文(First Last)", as the old application prints a person. */
export const fullName = (p: Person | null | undefined): string => (p ? `${text(p.chineseName)}(${text(p.englishFirstName)} ${text(p.englishLastName)})` : '');
/** The same with a space, as several of the old export scripts print it. */
export const spacedName = (p: Person | null | undefined): string => (p ? `${text(p.chineseName)} (${text(p.englishFirstName)} ${text(p.englishLastName)})` : '');
export const plainName = (p: Person | null | undefined): string => (p ? [p.englishFirstName, p.englishLastName].filter(Boolean).join(' ') : '');

/** The chosen school year, or the current one; null when there is neither. */
export async function chosenYear({ prisma, schoolYears, query }: Context): Promise<SchoolYear | null> {
  const id = query.schoolYearId ?? (await schoolYears.current())?.id;
  return id === undefined ? null : requireYear(prisma, id);
}

export async function requireYear(prisma: PrismaService, id: number): Promise<SchoolYear> {
  const year = await prisma.schoolYear.findUnique({ where: { id } });
  if (!year) throw new AppError(404, 'NOT_FOUND', 'School year not found');
  return year;
}

export function assignmentsOf(prisma: PrismaService, schoolYearId: number) {
  return prisma.studentClassAssignment.findMany({
    where: { schoolYearId, studentId: { not: null } },
    include: { student: true, schoolClass: true },
    orderBy: [{ studentId: 'asc' }, { id: 'asc' }],
  });
}
export type Assignment = Awaited<ReturnType<typeof assignmentsOf>>[number];

export const byStudentName = (a: Assignment, b: Assignment): number =>
  `${text(a.student!.englishLastName).trim()}\u0001${text(a.student!.englishFirstName).trim()}`
    .toLowerCase()
    .localeCompare(`${text(b.student!.englishLastName).trim()}\u0001${text(b.student!.englishFirstName).trim()}`.toLowerCase());

const classKey = (a: Assignment): string => a.schoolClass?.shortName ?? a.schoolClass?.englishName ?? '';
/** By class short name, then student name: the order of the old class lists. */
export const byClassThenName = (a: Assignment, b: Assignment): number => classKey(a).localeCompare(classKey(b)) || byStudentName(a, b);
export const shortClass = (a: Assignment): string => classKey(a);

const include = { parentOne: true, parentTwo: true, address: true } as const;

/** For each child, the families they are a child of, oldest family first. */
export async function familiesOfChildren(prisma: PrismaService, childIds: number[]): Promise<Map<number, FullFamily[]>> {
  const links = await prisma.familyChild.findMany({ where: { childId: { in: childIds } }, include: { family: { include } }, orderBy: [{ familyId: 'asc' }, { childId: 'asc' }] });
  const map = new Map<number, FullFamily[]>();
  for (const l of links) map.set(l.childId, [...(map.get(l.childId) ?? []), l.family]);
  return map;
}

/** For each person, the families they are a parent of, oldest family first. */
export async function familiesOfParents(prisma: PrismaService, personIds: number[]): Promise<Map<number, FullFamily[]>> {
  const families = await prisma.family.findMany({ where: { OR: [{ parentOneId: { in: personIds } }, { parentTwoId: { in: personIds } }] }, include, orderBy: { id: 'asc' } });
  const map = new Map<number, FullFamily[]>();
  for (const f of families) {
    for (const id of new Set([f.parentOneId, f.parentTwoId])) {
      if (id !== null) map.set(id, [...(map.get(id) ?? []), f]);
    }
  }
  return map;
}

export const studentIds = (rows: Array<{ studentId: number | null }>): number[] => [...new Set(rows.map((r) => r.studentId as number))];
