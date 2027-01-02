import { Table, Typography } from 'antd'
import { Link } from 'react-router-dom'
import { t } from '../../i18n'
import { QueryBoundary } from '../QueryBoundary'
import { classTypeLabel } from '../parent/registration'
import { assignmentPath, useUnassigned, type UnassignedStudent } from './officer'
import { WithYear } from './officerYear'

function Queue({ yearId }: { yearId: number }) {
  const query = useUnassigned(yearId)
  return (
    <QueryBoundary query={query}>
      {(rows) =>
        rows.length === 0 ? (
          <Typography.Paragraph>{t('unassigned.empty')}</Typography.Paragraph>
        ) : (
          <Table<UnassignedStudent>
            rowKey="studentId"
            pagination={false}
            dataSource={rows}
            columns={[
              {
                title: t('officer.student'),
                render: (_: unknown, s) => (
                  <>
                    {s.englishName}
                    {s.chineseName && <Typography.Text type="secondary"> {s.chineseName}</Typography.Text>}
                  </>
                ),
              },
              { title: t('unassigned.preferred'), render: (_: unknown, s) => (s.preferredType ? classTypeLabel(s.preferredType) : '') },
              { title: t('unassigned.reason'), render: (_: unknown, s) => t(`unassigned.${s.reason}`) },
              { title: t('officer.actions'), render: (_: unknown, s) => <Link to={assignmentPath(s)}>{t('unassigned.assign')}</Link> },
            ]}
          />
        )
      }
    </QueryBoundary>
  )
}

export function UnassignedPage() {
  return (
    <>
      <Typography.Title level={3}>{t('unassigned.title')}</Typography.Title>
      <WithYear>{(yearId) => <Queue yearId={yearId} />}</WithYear>
    </>
  )
}
