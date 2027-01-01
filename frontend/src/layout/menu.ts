import type { MenuProps } from 'antd'
import { t } from '../i18n'
import { DOWNLOAD_PERMISSIONS } from '../pages/downloads/catalog'
import { OFFICE_LINKS } from '../pages/office/links'

export type MenuItem = Required<MenuProps>['items'][number]

/** Menu entries are shown only when the user holds the permission (UI hint; the API enforces access). */
export function menuItems(can: (code: string) => boolean): MenuItem[] {
  const items: MenuItem[] = [{ key: '/', label: t('nav.home') }]
  if (can('home.panel.student_parent')) {
    const pages: MenuItem[] = []
    if (can('registration.self.checkout')) {
      pages.push({ key: '/parent/registration', label: t('nav.parent.registration') }, { key: '/parent/payments', label: t('nav.parent.payments') })
    }
    if (can('withdrawals.self.manage')) pages.push({ key: '/parent/withdraw', label: t('nav.parent.withdraw') })
    if (pages.length > 0) {
      items.push({ key: '/parent', label: t('nav.parent'), children: [{ key: '/parent/family', label: t('nav.parent.family') }, ...pages] })
    } else items.push({ key: '/parent', label: t('nav.parent') })
  }
  const office: MenuItem[] = []
  if (can('people.read')) office.push({ key: '/registration/people', label: t('nav.registration.people') })
  if (can('classes.counts.read')) office.push({ key: '/registration/class-counts', label: t('nav.registration.classCounts') })
  if (can('registration.assignments.read')) office.push({ key: '/registration/unassigned', label: t('nav.registration.unassigned') })
  // People alone keeps the single "Registration" entry; the group appears once there is more to show.
  if (office.some((i) => i?.key !== '/registration/people')) items.push({ key: '/registration', label: t('nav.registration'), children: office })
  else if (can('people.read')) items.push({ key: '/registration/people', label: t('nav.registration') })
  const accounting: MenuItem[] = []
  if (can('payments.in_person.read')) accounting.push({ key: '/accounting/in-person', label: t('nav.accounting.inPerson') })
  if (can('payments.manual.read')) accounting.push({ key: '/accounting/manual-transactions', label: t('nav.accounting.manual') })
  if (can('reports.payments.view')) {
    accounting.push({ key: '/accounting/reports/payments-by-date', label: t('nav.accounting.paymentsByDate') })
    accounting.push({ key: '/accounting/reports/charges-collected', label: t('nav.accounting.chargesCollected') })
  }
  if (accounting.length > 0) items.push({ key: '/accounting', label: t('nav.accounting'), children: accounting })
  else if (can('home.panel.accounting_officer')) items.push({ key: '/accounting', label: t('nav.accounting') })
  const reports = OFFICE_LINKS.filter((l) => can(l.permission)).map((l) => ({ key: l.to, label: t(l.key) }))
  if (reports.length > 0) items.push({ key: '/office', label: t('nav.reports'), children: reports })
  if (can('withdrawals.read')) items.push({ key: '/withdrawals', label: t('nav.withdrawals') })
  const admin: MenuItem[] = []
  if (can('school_years.read')) admin.push({ key: '/admin/school-years', label: t('nav.admin.schoolYears') })
  if (can('school_classes.read')) admin.push({ key: '/admin/school-classes', label: t('nav.admin.schoolClasses') })
  if (can('access.roles.read')) admin.push({ key: '/admin/roles', label: t('nav.admin.roles') })
  if (can('auth.invitations.create')) admin.push({ key: '/admin/invitations', label: t('nav.admin.invitations') })
  if (admin.length > 0) items.push({ key: '/admin', label: t('nav.admin'), children: admin })
  if (can('home.panel.instructor') || can('home.panel.instruction_officer')) items.push({ key: '/instruction', label: t('nav.instruction') })
  if (DOWNLOAD_PERMISSIONS.some(can)) items.push({ key: '/downloads', label: t('nav.downloads') })
  return items
}
