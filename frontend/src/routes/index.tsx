import type { ReactNode } from 'react'
import { createBrowserRouter, createMemoryRouter, Navigate, type RouteObject } from 'react-router-dom'
import { AppLayout } from '../layout/AppLayout'
import { NotFound } from '../pages/NotFound'
import { Placeholder } from '../pages/Placeholder'
import { RequireAuth, Root } from './guards'
import { RequireRoutePermission } from './RequireRoutePermission'
import { HomePage } from '../pages/home/HomePage'
import { AddChildPage } from '../pages/parent/AddChildPage'
import { AddParentPage } from '../pages/parent/AddParentPage'
import { EditAddressPage } from '../pages/parent/EditAddressPage'
import { EditPersonPage } from '../pages/parent/EditPersonPage'
import { MyFamilyPage } from '../pages/parent/MyFamilyPage'
import { ConfirmationPage } from '../pages/parent/ConfirmationPage'
import { HistoryPage } from '../pages/parent/HistoryPage'
import { PayPage } from '../pages/parent/PayPage'
import { RegistrationOptionsPage } from '../pages/parent/RegistrationOptionsPage'
import { ReviewFeesPage } from '../pages/parent/ReviewFeesPage'
import { WithdrawPage } from '../pages/parent/WithdrawPage'
import { WithdrawalPage } from '../pages/withdrawals/WithdrawalPage'
import { WithdrawalsPage } from '../pages/withdrawals/WithdrawalsPage'
import { ChargesCollectedPage } from '../pages/accounting/ChargesCollectedPage'
import { InPersonPaymentsPage } from '../pages/accounting/InPersonPaymentsPage'
import { ManualTransactionFormPage } from '../pages/accounting/ManualTransactionFormPage'
import { ManualTransactionPage } from '../pages/accounting/ManualTransactionPage'
import { ManualTransactionsPage } from '../pages/accounting/ManualTransactionsPage'
import { PaymentsByDatePage } from '../pages/accounting/PaymentsByDatePage'
import { ChangePasswordPage } from '../pages/account/ChangePasswordPage'
import { ForgotPasswordPage } from '../pages/public/ForgotPasswordPage'
import { ForgotUsernamePage } from '../pages/public/ForgotUsernamePage'
import { RegisterPage } from '../pages/public/RegisterPage'
import { RegisterWithInvitationPage } from '../pages/public/RegisterWithInvitationPage'
import { ResetPasswordPage } from '../pages/public/ResetPasswordPage'
import { SignInPage } from '../pages/public/SignInPage'
import { DownloadsPage } from '../pages/downloads/DownloadsPage'
import { ClassPage } from '../pages/instruction/ClassPage'
import { FinalMarksPage } from '../pages/instruction/FinalMarksPage'
import { MyClassesPage } from '../pages/instruction/MyClassesPage'
import { PreviousMarksPage } from '../pages/instruction/PreviousMarksPage'
import { ConsentSamplePage, ContactPage, PrivacyPage } from '../pages/public/InfoPages'
import { RegistrationPaymentPage } from '../pages/accounting/RegistrationPaymentPage'
import { ParentTransactionPage } from '../pages/parent/ParentTransactions'
import { BookChargesPage } from '../pages/admin/BookChargesPage'
import { InvitePage } from '../pages/admin/InvitePage'
import { RoleDetailPage } from '../pages/admin/RoleDetailPage'
import { RolesPage } from '../pages/admin/RolesPage'
import { SchoolClassEditPage, SchoolClassNewPage } from '../pages/admin/SchoolClassFormPage'
import { SchoolClassesPage } from '../pages/admin/SchoolClassesPage'
import { SchoolYearEditPage, SchoolYearNewPage } from '../pages/admin/SchoolYearFormPage'
import { SchoolYearsPage } from '../pages/admin/SchoolYearsPage'
import { AssignmentPage } from '../pages/registration/AssignmentPage'
import { ClassCountsPage } from '../pages/registration/ClassCountsPage'
import { UnassignedPage } from '../pages/registration/UnassignedPage'
import { FamilyPage } from '../pages/registration/FamilyPage'
import { NewFamilyPage } from '../pages/registration/NewFamilyPage'
import { ActiveClassesPage, ActiveStudentsPage, DailySummaryPage, GradesPage, InstructorDiscountsPage, IntegrityPage, SiblingsPage, StaffAssignmentsPage } from '../pages/office/pages'
import { PeoplePage } from '../pages/registration/PeoplePage'
import { PersonPage } from '../pages/registration/PersonPage'

const guard = (code: string, page: ReactNode) => <RequireRoutePermission code={code}>{page}</RequireRoutePermission>

export const routes: RouteObject[] = [
  {
    element: <Root />,
    children: [
      { path: '/signin', element: <SignInPage /> },
      { path: '/contact', element: <ContactPage /> },
      { path: '/privacy', element: <PrivacyPage /> },
      { path: '/consent-sample', element: <ConsentSamplePage /> },
      { path: '/register', element: <RegisterPage /> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
      { path: '/forgot-username', element: <ForgotUsernamePage /> },
      { path: '/reset-password/:token', element: <ResetPasswordPage /> },
      { path: '/register-with-invitation/:token', element: <RegisterWithInvitationPage /> },
      {
        element: <RequireAuth />,
        children: [
          {
            element: <AppLayout />,
            children: [
              { index: true, element: <HomePage /> },
              { path: 'account/password', element: <ChangePasswordPage /> },
              { path: 'parent', element: <Navigate to="/parent/family" replace /> },
              { path: 'parent/family', element: <MyFamilyPage /> },
              { path: 'parent/families/:familyId/address', element: <RequireRoutePermission code="family.self.address.edit"><EditAddressPage /></RequireRoutePermission> },
              { path: 'parent/families/:familyId/parents/new', element: <RequireRoutePermission code="family.self.parent.add"><AddParentPage /></RequireRoutePermission> },
              { path: 'parent/families/:familyId/children/new', element: <RequireRoutePermission code="family.self.child.add"><AddChildPage /></RequireRoutePermission> },
              { path: 'parent/people/:personId/edit', element: <RequireRoutePermission code="person.self.edit"><EditPersonPage /></RequireRoutePermission> },
              { path: 'parent/registration', element: guard('registration.self.checkout', <RegistrationOptionsPage />) },
              { path: 'parent/registration/review/:paymentId', element: guard('registration.self.checkout', <ReviewFeesPage />) },
              { path: 'parent/registration/pay/:paymentId', element: guard('registration.self.checkout', <PayPage />) },
              { path: 'parent/registration/confirmation/:paymentId', element: guard('registration.self.checkout', <ConfirmationPage />) },
              { path: 'parent/payments', element: guard('registration.self.checkout', <HistoryPage />) },
              { path: 'parent/transactions/:id', element: guard('registration.self.checkout', <ParentTransactionPage />) },
              { path: 'parent/withdraw', element: guard('withdrawals.self.manage', <WithdrawPage />) },
              { path: 'parent/*', element: <NotFound /> },
              { path: 'registration/people', element: guard('people.read', <PeoplePage />) },
              { path: 'registration/people/:personId', element: guard('people.read', <PersonPage />) },
              { path: 'registration/families/new', element: guard('families.create', <NewFamilyPage />) },
              { path: 'registration/families/:familyId', element: guard('families.read', <FamilyPage />) },
              { path: 'registration/class-counts', element: guard('classes.counts.read', <ClassCountsPage />) },
              { path: 'registration/unassigned', element: guard('registration.assignments.read', <UnassignedPage />) },
              { path: 'registration/students/:studentId/assignment', element: guard('registration.assignments.edit', <AssignmentPage />) },
              { path: 'registration/*', element: <NotFound /> },
              { path: 'accounting', element: <Placeholder title="nav.accounting" /> },
              { path: 'accounting/in-person', element: guard('payments.in_person.read', <InPersonPaymentsPage />) },
              { path: 'accounting/manual-transactions', element: guard('payments.manual.read', <ManualTransactionsPage />) },
              { path: 'accounting/manual-transactions/new', element: guard('payments.manual.create', <ManualTransactionFormPage />) },
              { path: 'accounting/manual-transactions/:id', element: guard('payments.manual.read', <ManualTransactionPage />) },
              { path: 'accounting/reports/payments-by-date', element: guard('reports.payments.view', <PaymentsByDatePage />) },
              { path: 'accounting/reports/charges-collected', element: guard('reports.payments.view', <ChargesCollectedPage />) },
              { path: 'accounting/registration-payments/:id', element: guard('payments.detail.read', <RegistrationPaymentPage />) },
              { path: 'accounting/*', element: <NotFound /> },
              { path: 'admin/school-years', element: guard('school_years.read', <SchoolYearsPage />) },
              { path: 'admin/school-years/new', element: guard('school_years.create', <SchoolYearNewPage />) },
              { path: 'admin/school-years/:yearId/edit', element: guard('school_years.edit', <SchoolYearEditPage />) },
              { path: 'admin/school-years/:yearId/book-charges', element: guard('school_years.read', <BookChargesPage />) },
              { path: 'admin/school-classes', element: guard('school_classes.read', <SchoolClassesPage />) },
              { path: 'admin/school-classes/new', element: guard('school_classes.create', <SchoolClassNewPage />) },
              { path: 'admin/school-classes/:classId/edit', element: guard('school_classes.edit', <SchoolClassEditPage />) },
              { path: 'admin/roles', element: guard('access.roles.read', <RolesPage />) },
              { path: 'admin/roles/:roleId', element: guard('access.roles.read', <RoleDetailPage />) },
              { path: 'admin/invitations', element: guard('auth.invitations.create', <InvitePage />) },
              { path: 'admin/*', element: <NotFound /> },
              { path: 'withdrawals', element: guard('withdrawals.read', <WithdrawalsPage />) },
              { path: 'withdrawals/:requestId', element: guard('withdrawals.read', <WithdrawalPage />) },
              { path: 'office/active-classes', element: guard('classes.active.read', <ActiveClassesPage />) },
              { path: 'office/active-students', element: guard('reports.registration.view', <ActiveStudentsPage />) },
              { path: 'office/registration-integrity', element: guard('reports.registration.view', <IntegrityPage />) },
              { path: 'office/siblings', element: guard('reports.registration.view', <SiblingsPage />) },
              { path: 'office/daily-summary', element: guard('reports.daily_summary.view', <DailySummaryPage />) },
              { path: 'office/instructor-discounts', element: guard('reports.instructor_discount.view', <InstructorDiscountsPage />) },
              { path: 'office/staff-assignments', element: guard('staff_assignments.read', <StaffAssignmentsPage />) },
              { path: 'office/grades', element: guard('grades.read', <GradesPage />) },
              { path: 'instruction', element: guard('instruction.classes.read_own', <MyClassesPage />) },
              { path: 'instruction/classes/:classId', element: guard('instruction.classes.read_own', <ClassPage />) },
              { path: 'instruction/classes/:classId/final-marks', element: guard('instruction.classes.read_own', <FinalMarksPage />) },
              { path: 'instruction/previous-marks', element: guard('instruction.marks.manage', <PreviousMarksPage />) },
              { path: 'instruction/*', element: <NotFound /> },
              { path: 'downloads', element: <DownloadsPage /> },
              { path: '*', element: <NotFound /> },
            ],
          },
        ],
      },
    ],
  },
]

export const createAppRouter = (initialEntries?: string[]) =>
  initialEntries ? createMemoryRouter(routes, { initialEntries }) : createBrowserRouter(routes)
