import { Injectable } from '@nestjs/common';
import type { Person, SchoolClass } from '@prisma/client';
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import { Clock } from '../common/clock';
import { addDays, toDbDate } from '../common/pacific-date';
import { displayName } from '../payments/payment-mail';
import { PrismaService } from '../prisma/prisma.service';
import { SchoolYearLookup } from '../school-year/school-year.lookup';
import { footer, table } from './pdf';

interface ClassList {
  schoolClass: SchoolClass;
  students: Person[];
  teacher: string;
  roomParent: string;
}

const label = (c: { chineseName: string | null; englishName: string | null }): string => `${c.chineseName ?? ''}(${c.englishName ?? ''})`;
const name = (p: Person): string => `${p.englishLastName ?? ''}\u0000${p.englishFirstName ?? ''}`.toLowerCase();
const byName = (a: Person, b: Person): number => name(a).trim().localeCompare(name(b).trim());
const text = (v: string | null | undefined): string => v ?? '';

/** One page per class, or a single page saying there is nothing to list. */
const pages = (lists: ClassList[], page: (l: ClassList) => Content[]): Content =>
  lists.length === 0 ? [{ text: 'No classes to list.' }] : lists.map((l, i) => ({ stack: page(l), ...(i > 0 ? { pageBreak: 'before' as const } : {}) }));

/** The printed forms of the offices (old student_class_assignments, communication and activity PDF views). */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly schoolYears: SchoolYearLookup,
  ) {}

  async classLists(elective: boolean): Promise<TDocumentDefinitions> {
    const lists = await this.lists(elective);
    return {
      footer: footer(`Printed Date: ${this.clock.today()}`, () => 'TO Chinese School Student List'),
      content: pages(lists, (l) => [
        { text: `${label(l.schoolClass)} : Classroom ${text(l.schoolClass.location)}`, fontSize: 16, alignment: 'center', margin: [0, 0, 0, 10] },
        { text: `Teacher Name: ${l.teacher} 老師`, fontSize: 10, margin: [0, 0, 0, 10] },
        table(['No', '姓名', 'First Name', 'Last Name'], l.students.map((s, i) => [i + 1, text(s.chineseName), text(s.englishFirstName), text(s.englishLastName)]), [30, '*', '*', '*']),
      ]),
    };
  }

  async pictureTakingForm(): Promise<TDocumentDefinitions> {
    const lists = await this.lists(false);
    return {
      footer: footer(`Printed Date: ${this.clock.today()}`, () => 'TO Chinese School Student List'),
      content: pages(lists, (l) => [
        { text: `${label(l.schoolClass)} : ${text(l.schoolClass.location)}`, fontSize: 16, alignment: 'center', margin: [0, 0, 0, 10] },
        {
          columns: [
            { text: `Teacher Name: ${l.teacher} 老師`, fontSize: 10 },
            { text: `Room Parent Name: ${l.roomParent}`, fontSize: 10, alignment: 'right' },
          ],
          margin: [0, 0, 0, 10],
        },
        table(['No', 'Student Name', 'Gender', 'Student ID', 'Notes'], l.students.map((s, i) => [i + 1, displayName(s), text(s.gender), s.id, '']), [24, 160, 40, 55, '*']),
      ]),
    };
  }

  /** Dated tomorrow, with up to three spare lines while the class is under 31 students. */
  async fireDrillForm(): Promise<TDocumentDefinitions> {
    const [lists, year] = await Promise.all([this.lists(false), this.schoolYears.current()]);
    return {
      footer: footer(`Date: ${addDays(this.clock.today(), 1)}`, () => 'Roster Form'),
      content: pages(lists, (l) => {
        const rows: Array<Array<string | number>> = l.students.map((s, i) => [i + 1, text(s.chineseName), text(s.englishFirstName), text(s.englishLastName), '', '']);
        for (let i = 0; i < Math.min(3, 31 - l.students.length); i++) rows.push([rows.length + 1, '', '', '', '', '']);
        return [
          { text: `${year?.name ?? ''} Thousand Oaks Chinese School Fire Drill Form`, fontSize: 11, alignment: 'center', margin: [0, 0, 0, 8] },
          { text: label(l.schoolClass), fontSize: 16, alignment: 'center' },
          {
            columns: [
              { text: `Teacher Name: ${l.teacher} 老師`, fontSize: 10 },
              { text: `Classroom #: ${text(l.schoolClass.location)}`, alignment: 'right' },
            ],
            margin: [0, 4, 0, 10],
          },
          table(['No', '姓名', 'First Name', 'Last Name', '當日出席/class check-in', '參與演習/event check-in'], rows, [24, '*', '*', '*', 95, 95]),
          { text: 'Teacher Signature:', margin: [0, 14, 0, 0] },
        ];
      }),
    };
  }

  async studentsByName(): Promise<TDocumentDefinitions> {
    const year = await this.schoolYears.current();
    const rows = year
      ? await this.prisma.studentClassAssignment.findMany({
          where: { schoolYearId: year.id, schoolClassId: { not: null }, studentId: { not: null } },
          include: { student: true, schoolClass: true, electiveClass: true },
        })
      : [];
    rows.sort((a, b) => byName(a.student!, b.student!));
    const printed = this.clock.now().toLocaleString('en-US', { timeZone: 'America/Los_Angeles' });
    return {
      footer: footer(`${printed}   Total Student Count: ${rows.length}`, (page, total) => `${year?.name ?? ''} 學年度       Page ${page}/${total}`),
      content: [
        table(
          ['Last Name', 'First Name', '姓名', '班級', '教室', '第三堂選修課'],
          rows.map((r) => [
            text(r.student!.englishLastName),
            text(r.student!.englishFirstName),
            text(r.student!.chineseName),
            text(r.schoolClass?.shortName ?? r.schoolClass?.englishName),
            text(r.schoolClass?.location),
            r.electiveClass ? `${text(r.electiveClass.location)}  ${text(r.electiveClass.chineseName)}`.trim() : '',
          ]),
          ['*', '*', 70, 50, 50, 110],
        ),
      ],
    };
  }

  /** The classes that have students this year, by short name, each list by last then first name. */
  private async lists(elective: boolean): Promise<ClassList[]> {
    const year = await this.schoolYears.current();
    if (!year) return [];
    const assignments = await this.prisma.studentClassAssignment.findMany({
      where: { schoolYearId: year.id, studentId: { not: null }, ...(elective ? { electiveClassId: { not: null } } : { schoolClassId: { not: null } }) },
      include: { student: true, schoolClass: true, electiveClass: true },
    });
    const today = toDbDate(this.clock.today());
    const staff = await this.prisma.instructorAssignment.findMany({
      where: { schoolYearId: year.id, role: { in: ['Primary Instructor', 'Room Parent'] }, endDate: { gte: today }, instructorId: { not: null } },
      include: { instructor: true },
      orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    });
    const lists = new Map<number, ClassList>();
    for (const a of assignments) {
      const schoolClass = (elective ? a.electiveClass : a.schoolClass)!;
      let list = lists.get(schoolClass.id);
      if (!list) {
        const named = (role: string): string => {
          const found = staff.find((s) => s.schoolClassId === schoolClass.id && s.role === role);
          return found ? displayName(found.instructor!) : '';
        };
        lists.set(schoolClass.id, (list = { schoolClass, students: [], teacher: named('Primary Instructor'), roomParent: named('Room Parent') }));
      }
      list.students.push(a.student!);
    }
    const key = (c: SchoolClass): string => c.shortName ?? c.englishName ?? '';
    return [...lists.values()].sort((a, b) => key(a.schoolClass).localeCompare(key(b.schoolClass))).map((l) => ({ ...l, students: l.students.sort(byName) }));
  }
}
