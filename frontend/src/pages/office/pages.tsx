import { API_BASE } from '../../api/client'
import { Table, Typography } from 'antd'
import { Link } from 'react-router-dom'
import { useMe } from '../../auth/useMe'
import { t } from '../../i18n'
import { formatCents } from '../../lib/money'
import { staffPersonPath } from '../../routes/paths'
import { WithYear } from '../registration/officerYear'
import { Loaded, OfficePage } from './OfficePage'

/** A student or teacher name, linked to the person page for those who may open it. */
function PersonName({ id, name }: { id: number; name: string }) {
  const { can } = useMe()
  return can('people.read') ? <Link to={staffPersonPath(id)}>{name}</Link> : <span>{name}</span>
}

interface StaffRow {
  name: string
  role: string | null
  startDate: string | null
  endDate: string | null
}

export function StaffAssignmentsPage() {
  return (
    <OfficePage title={t('office.staff')}>
      <WithYear>
        {(yearId) => (
          <Loaded<StaffRow[]> path={`/office/staff-assignments?schoolYearId=${yearId}`}>
            {(rows) => (
              <Table<StaffRow>
                rowKey={(r) => `${r.name}|${r.role ?? ''}|${r.startDate ?? ''}`}
                pagination={false}
                dataSource={rows}
                columns={[
                  { title: t('officer.name'), dataIndex: 'name' },
                  { title: t('instructor.role'), dataIndex: 'role' },
                  { title: t('instructor.start'), dataIndex: 'startDate' },
                  { title: t('instructor.end'), dataIndex: 'endDate' },
                ]}
              />
            )}
          </Loaded>
        )}
      </WithYear>
    </OfficePage>
  )
}

interface DiscountRow {
  className: string
  instructorName: string
  childOne: string | null
  childTwo: string | null
  discount: number
}

export function InstructorDiscountsPage() {
  return (
    <OfficePage title={t('office.discounts')}>
      <Loaded<DiscountRow[]> path="/office/instructor-discounts">
        {(rows) => (
          <Table<DiscountRow>
            rowKey={(r) => `${r.className}|${r.instructorName}`}
            pagination={false}
            dataSource={rows}
            columns={[
              { title: t('assign.class'), dataIndex: 'className' },
              { title: t('office.instructor'), dataIndex: 'instructorName' },
              { title: t('office.childOne'), dataIndex: 'childOne' },
              { title: t('office.childTwo'), dataIndex: 'childTwo' },
              { title: t('office.discount'), dataIndex: 'discount', render: formatCents },
            ]}
          />
        )}
      </Loaded>
    </OfficePage>
  )
}

interface GradeRow {
  id: number
  chineseName: string | null
  englishName: string | null
  shortName: string | null
}

export function GradesPage() {
  return (
    <OfficePage title={t('office.grades')}>
      <Loaded<GradeRow[]> path="/grades">
        {(rows) => (
          <Table<GradeRow>
            rowKey="id"
            pagination={false}
            dataSource={rows}
            columns={[
              { title: t('office.chineseName'), dataIndex: 'chineseName' },
              { title: t('office.englishName'), dataIndex: 'englishName' },
              { title: t('office.shortName'), dataIndex: 'shortName' },
            ]}
          />
        )}
      </Loaded>
    </OfficePage>
  )
}

interface StudentLink {
  studentId: number
  name: string
}
interface Integrity {
  assignedNotRegistered: StudentLink[]
  registeredNotAssigned: StudentLink[]
  gradeWithoutClass: StudentLink[]
}

export function IntegrityPage() {
  const sections = [
    ['assignedNotRegistered', t('office.assignedNotRegistered')],
    ['registeredNotAssigned', t('office.registeredNotAssigned')],
    ['gradeWithoutClass', t('office.gradeWithoutClass')],
  ] as const
  return (
    <OfficePage title={t('office.integrity')}>
      <Loaded<Integrity> path="/office/registration-integrity">
        {(data) => (
          <>
            {sections.map(([key, label]) => (
              <div key={key} style={{ marginBottom: 16 }}>
                <Typography.Title level={4}>{label}</Typography.Title>
                {data[key].length === 0 ? (
                  <Typography.Paragraph>{t('office.none')}</Typography.Paragraph>
                ) : (
                  <ul>
                    {data[key].map((s, i) => (
                      <li key={`${s.studentId}-${i}`}>
                        <PersonName id={s.studentId} name={s.name} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </>
        )}
      </Loaded>
    </OfficePage>
  )
}

interface Sibling extends StudentLink {
  parentOne: string | null
  parentTwo: string | null
  phone: string | null
  email: string | null
  grade: string | null
  className: string | null
}

export function SiblingsPage() {
  return (
    <OfficePage title={t('office.siblings')}>
      <Loaded<Sibling[]> path="/office/siblings-same-grade">
        {(rows) => (
          <Table<Sibling>
            rowKey="studentId"
            pagination={false}
            dataSource={rows}
            columns={[
              { title: t('officer.student'), render: (_: unknown, s) => <PersonName id={s.studentId} name={s.name} /> },
              { title: t('office.parentOne'), dataIndex: 'parentOne' },
              { title: t('office.parentTwo'), dataIndex: 'parentTwo' },
              { title: t('withdraw.phone'), dataIndex: 'phone' },
              { title: t('field.email'), dataIndex: 'email' },
              { title: t('assign.grade'), dataIndex: 'grade' },
              { title: t('assign.class'), dataIndex: 'className' },
            ]}
          />
        )}
      </Loaded>
    </OfficePage>
  )
}

interface Amounts {
  students: number
  registrationFee: number
  tuition: number
  electiveClassFee: number
  bookCharge: number
  pva: number
  ccca: number
  total: number
}
type Day = Amounts & { date: string }

export function DailySummaryPage() {
  const money = (title: string, key: keyof Amounts) => ({ title, dataIndex: key, render: formatCents })
  const columns = [
    { title: t('officer.date'), dataIndex: 'date' },
    { title: t('counts.students'), dataIndex: 'students' },
    money(t('office.registrationFee'), 'registrationFee'),
    money(t('withdraw.tuition'), 'tuition'),
    money(t('withdraw.electiveFee'), 'electiveClassFee'),
    money(t('withdraw.book'), 'bookCharge'),
    money('PVA', 'pva'),
    money('CCCA', 'ccca'),
    money(t('office.total'), 'total'),
  ]
  return (
    <OfficePage title={t('office.dailySummary')}>
      <WithYear>
        {(yearId) => (
          <Loaded<{ days: Day[]; totals: Amounts }> path={`/office/daily-summary?schoolYearId=${yearId}`}>
            {({ days, totals }) => (
              <Table<Day>
                rowKey="date"
                pagination={false}
                scroll={{ x: true }}
                dataSource={days.length === 0 ? [] : [...days, { ...totals, date: t('office.total') }]}
                columns={columns}
              />
            )}
          </Loaded>
        )}
      </WithYear>
    </OfficePage>
  )
}

interface ActiveClass {
  id: number
  name: string
  location: string | null
  roles: Record<string, { personId: number; name: string }[]>
}

const ROLES = ['Primary Instructor', 'Room Parent', 'Secondary Instructor', 'Teaching Assistant']

/** Links to the class's student list for those who may read any class. */
function ClassName({ id, name }: { id: number; name: string }) {
  const { can } = useMe()
  return can('instruction.classes.read_all') ? <Link to={`/instruction/classes/${String(id)}`}>{name}</Link> : <>{name}</>
}

export function ActiveClassesPage() {
  return (
    <OfficePage title={t('office.activeClasses')}>
      <WithYear>
        {(yearId) => (
          <Loaded<ActiveClass[]> path={`/office/active-classes?schoolYearId=${yearId}`}>
            {(rows) => (
              <Table<ActiveClass>
                rowKey="id"
                pagination={false}
                scroll={{ x: true }}
                dataSource={rows}
                columns={[
                  { title: t('assign.class'), render: (_: unknown, c: ActiveClass) => <ClassName id={c.id} name={c.name} /> },
                  { title: t('office.location'), dataIndex: 'location' },
                  ...ROLES.map((role) => ({
                    title: role,
                    render: (_: unknown, c: ActiveClass) =>
                      (c.roles[role] ?? []).map((p, i) => (
                        <span key={`${p.personId}-${i}`} style={{ marginRight: 8 }}>
                          <PersonName id={p.personId} name={p.name} />
                        </span>
                      )),
                  })),
                ]}
              />
            )}
          </Loaded>
        )}
      </WithYear>
    </OfficePage>
  )
}

interface ActiveStudent extends StudentLink {
  chineseName: string | null
  grade: string | null
  className: string | null
  electiveName: string | null
}

function StudentsByNamePdf() {
  const { can } = useMe()
  if (!can('documents.student_lists')) return null
  return (
    <Typography.Paragraph>
      <a href={`${API_BASE}/documents/students-by-name.pdf`} download>
        {t('dl.byName')} (PDF)
      </a>
    </Typography.Paragraph>
  )
}

export function ActiveStudentsPage() {
  return (
    <OfficePage title={t('office.activeStudents')}>
      <StudentsByNamePdf />
      <Loaded<ActiveStudent[]> path="/office/active-students">
        {(rows) => (
          <Table<ActiveStudent>
            rowKey="studentId"
            pagination={false}
            dataSource={rows}
            columns={[
              { title: t('officer.student'), render: (_: unknown, s) => <PersonName id={s.studentId} name={s.name} /> },
              { title: t('office.chineseName'), dataIndex: 'chineseName' },
              { title: t('assign.grade'), dataIndex: 'grade' },
              { title: t('assign.class'), dataIndex: 'className' },
              { title: t('assign.elective'), dataIndex: 'electiveName' },
            ]}
          />
        )}
      </Loaded>
    </OfficePage>
  )
}
