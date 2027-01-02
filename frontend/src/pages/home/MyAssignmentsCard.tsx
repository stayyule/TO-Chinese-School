import { Card, Table } from 'antd'
import { t } from '../../i18n'
import { studentName, useCurrentYear, useMyAssignments, type MyAssignment } from '../parent/registration'

/** The family's class placement for the year registration is open for (nothing is shown when none is open or no one is placed). */
export function MyAssignmentsCard() {
  const year = useCurrentYear()
  const rows = useMyAssignments(year.data?.schoolYear?.id)
  if (!rows.data || rows.data.length === 0) return null
  return (
    <Card title={t('reg.myAssignments')}>
      <Table<MyAssignment>
        rowKey="studentId"
        pagination={false}
        size="small"
        dataSource={rows.data}
        columns={[
          { title: t('reg.students'), render: (_: unknown, r) => studentName(r) },
          { title: t('reg.grade'), dataIndex: 'gradeName' },
          { title: t('reg.class'), render: (_: unknown, r) => r.schoolClassName ?? t('reg.notPlaced') },
          { title: t('reg.elective'), render: (_: unknown, r) => r.electiveClassName ?? '' },
        ]}
      />
    </Card>
  )
}
