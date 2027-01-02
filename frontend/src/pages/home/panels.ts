import { t, type MessageKey } from '../../i18n'
import { OFFICE_LINKS } from '../office/links'
import { PATHS } from '../../routes/paths'

export interface Panel {
  permission: string
  title: string
  links: { label: string; to: string; permission?: string }[]
}

interface PanelDef {
  permission: string
  titleKey: MessageKey
  links: { labelKey: MessageKey; to: string; permission?: string }[]
}

/**
 * Home panels keyed by their home.panel.* permission. Only features that exist in this phase are linked;
 * links for later phases (class counts, reports, withdrawals, library, track events...) are added with them.
 */
const office = (...names: string[]): PanelDef['links'] =>
  OFFICE_LINKS.filter((l) => names.includes(l.to.slice('/office/'.length))).map((l) => ({ labelKey: l.key, to: l.to, permission: l.permission }))
const myClasses = { labelKey: 'teach.myClasses', to: '/instruction', permission: 'instruction.classes.read_own' } as const
const downloads = (permission: string) => ({ labelKey: 'nav.downloads', to: '/downloads', permission }) as const
const counts = { labelKey: 'nav.registration.classCounts', to: '/registration/class-counts', permission: 'classes.counts.read' } as const

const DEFS: PanelDef[] = [
  {
    permission: 'home.panel.principal',
    titleKey: 'panel.principal',
    links: [counts, ...office('active-classes', 'daily-summary', 'staff-assignments'), 
      { labelKey: 'link.schoolYears', to: PATHS.adminSchoolYears, permission: 'school_years.read' },
      { labelKey: 'link.roles', to: PATHS.adminRoles, permission: 'access.roles.read' },
      { labelKey: 'link.invitations', to: PATHS.adminInvitations, permission: 'auth.invitations.create' },
    ],
  },
  { permission: 'home.panel.academic_vice_principal', titleKey: 'panel.academic_vice_principal', links: [counts, ...office('active-classes')] },
  {
    permission: 'home.panel.registration_officer',
    titleKey: 'panel.registration_officer',
    links: [...office('active-classes', 'active-students', 'registration-integrity', 'siblings', 'daily-summary', 'grades'), 
      { labelKey: 'link.listPeople', to: PATHS.registrationPeople, permission: 'people.read' },
      { labelKey: 'link.registerFamily', to: PATHS.registrationNewFamily, permission: 'families.create' },
      { labelKey: 'link.schoolYears', to: PATHS.adminSchoolYears, permission: 'school_years.read' },
      { labelKey: 'link.schoolClasses', to: PATHS.adminSchoolClasses, permission: 'school_classes.read' },
      { labelKey: 'nav.registration.classCounts', to: '/registration/class-counts', permission: 'classes.counts.read' },
      { labelKey: 'nav.registration.unassigned', to: '/registration/unassigned', permission: 'registration.assignments.read' },
      { labelKey: 'nav.withdrawals', to: '/withdrawals', permission: 'withdrawals.read' },
      { labelKey: 'nav.accounting.inPerson', to: '/accounting/in-person', permission: 'payments.in_person.read' },
      { labelKey: 'nav.accounting.manual', to: '/accounting/manual-transactions', permission: 'payments.manual.read' },
      downloads('exports.registration'),
    ],
  },
  {
    permission: 'home.panel.accounting_officer',
    titleKey: 'panel.accounting_officer',
    links: [counts, ...office('daily-summary', 'instructor-discounts'), 
      { labelKey: 'nav.accounting.inPerson', to: '/accounting/in-person', permission: 'payments.in_person.read' },
      { labelKey: 'nav.accounting.manual', to: '/accounting/manual-transactions', permission: 'payments.manual.read' },
      { labelKey: 'nav.accounting.paymentsByDate', to: '/accounting/reports/payments-by-date', permission: 'reports.payments.view' },
      { labelKey: 'nav.accounting.chargesCollected', to: '/accounting/reports/charges-collected', permission: 'reports.payments.view' },
      { labelKey: 'nav.withdrawals', to: '/withdrawals', permission: 'withdrawals.read' },
    ],
  },
  { permission: 'home.panel.activity_officer', titleKey: 'panel.activity_officer', links: [counts, ...office('active-classes'), downloads('exports.activity')] },
  { permission: 'home.panel.communication_officer', titleKey: 'panel.communication_officer', links: [counts, downloads('exports.communication')] },
  {
    permission: 'home.panel.instruction_officer',
    titleKey: 'panel.instruction_officer',
    links: [counts, ...office('active-classes'), myClasses,
      { labelKey: 'teach.previous', to: '/instruction/previous-marks', permission: 'instruction.marks.manage' },
      downloads('exports.instruction'),
      { labelKey: 'link.listPeople', to: PATHS.registrationPeople, permission: 'people.read' },
      { labelKey: 'link.schoolClasses', to: PATHS.adminSchoolClasses, permission: 'school_classes.read' },
    ],
  },
  { permission: 'home.panel.instructor', titleKey: 'panel.instructor', links: [myClasses] },
  { permission: 'home.panel.pva', titleKey: 'panel.pva', links: [{ labelKey: 'nav.withdrawals', to: '/withdrawals', permission: 'withdrawals.read' }] },
  {
    permission: 'home.panel.student_parent',
    titleKey: 'panel.student_parent',
    links: [
      { labelKey: 'link.myFamily', to: PATHS.parentFamily },
      { labelKey: 'link.register', to: PATHS.parentRegistration, permission: 'registration.self.checkout' },
      { labelKey: 'link.paymentHistory', to: PATHS.parentPayments, permission: 'registration.self.checkout' },
      { labelKey: 'nav.parent.withdraw', to: '/parent/withdraw', permission: 'withdrawals.self.manage' },
      { labelKey: 'link.changePassword', to: PATHS.changePassword },
    ],
  },
]

export const PANELS: Panel[] = DEFS.map((d) => ({
  permission: d.permission,
  title: t(d.titleKey),
  links: d.links.map((l) => ({ label: t(l.labelKey), to: l.to, permission: l.permission })),
}))
