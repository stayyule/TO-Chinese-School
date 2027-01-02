import type { MessageKey } from '../../i18n'

/** The office pages with the permission each needs; used by the routes, the menu and the home panels. */
export const OFFICE_LINKS = [
  { to: '/office/active-classes', permission: 'classes.active.read', key: 'office.activeClasses' },
  { to: '/office/active-students', permission: 'reports.registration.view', key: 'office.activeStudents' },
  { to: '/office/registration-integrity', permission: 'reports.registration.view', key: 'office.integrity' },
  { to: '/office/siblings', permission: 'reports.registration.view', key: 'office.siblings' },
  { to: '/office/daily-summary', permission: 'reports.daily_summary.view', key: 'office.dailySummary' },
  { to: '/office/instructor-discounts', permission: 'reports.instructor_discount.view', key: 'office.discounts' },
  { to: '/office/staff-assignments', permission: 'staff_assignments.read', key: 'office.staff' },
  { to: '/office/grades', permission: 'grades.read', key: 'office.grades' },
] as const satisfies readonly { to: string; permission: string; key: MessageKey }[]
