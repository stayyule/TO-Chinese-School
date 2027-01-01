import type { MessageKey } from '../../i18n'

export interface Download {
  key: MessageKey
  /** Path under /api/v1. */
  path: string
  permission: string
  /** Whether the school-year choice applies, and whether a birth range is required. */
  year?: boolean
  age?: boolean
}

const pdf = (key: MessageKey, path: string, permission: string): Download => ({ key, path: `/documents/${path}`, permission })
const csv = (group: string, report: string, key: MessageKey, options: Pick<Download, 'year' | 'age'> = {}): Download => ({
  key,
  path: `/exports/${group}/${report}`,
  permission: `exports.${group}`,
  ...options,
})

export const DOWNLOADS: Download[] = [
  pdf('dl.classLists', 'class-lists.pdf', 'documents.student_lists'),
  pdf('dl.electiveLists', 'class-lists.pdf?elective=true', 'documents.student_lists'),
  pdf('dl.byName', 'students-by-name.pdf', 'documents.student_lists'),
  pdf('dl.pictureForm', 'picture-taking-form.pdf', 'documents.picture_form'),
  pdf('dl.fireDrill', 'fire-drill-form.pdf', 'documents.fire_drill'),
  csv('activity', 'students-by-class', 'dl.studentsByClass'),
  csv('activity', 'grade-classes', 'dl.gradeClasses'),
  csv('activity', 'elective-classes', 'dl.electiveClasses'),
  csv('communication', 'yearbook', 'dl.yearbook'),
  csv('instruction', 'final-marks', 'dl.finalMarks'),
  csv('ccca', 'lifetime-with-student', 'dl.lifetime', { year: true }),
  csv('ccca', 'recent-friends', 'dl.friends', { year: true }),
  csv('ccca', 'regular-voters', 'dl.voters', { year: true }),
  csv('ccca', 'student-families', 'dl.studentFamilies', { year: true }),
  csv('ccca', 'toj-teachers', 'dl.tojTeachers', { year: true }),
  csv('ccca', 'toj-students', 'dl.tojStudents', { year: true }),
  csv('ccca', 'mail-chimp', 'dl.mailChimp', { year: true }),
  csv('registration', 'home-phones', 'dl.homePhones'),
  csv('registration', 'registration-reminder', 'dl.reminder', { year: true }),
  csv('registration', 'attendance-years', 'dl.attendance', { year: true, age: true }),
  csv('registration', 'contact-by-age', 'dl.contactByAge', { age: true }),
  csv('registration', 'count-by-school-age', 'dl.byAge', { year: true }),
  csv('registration', 'count-by-zip', 'dl.byZip', { year: true }),
  csv('registration', 'refund-payees', 'dl.refundPayees', { year: true }),
]

export const DOWNLOAD_PERMISSIONS = [...new Set(DOWNLOADS.map((d) => d.permission))]
