import { Table, Typography } from 'antd'
import { t } from '../../i18n'
import { QueryBoundary } from '../QueryBoundary'
import { useInstruction, type PreviousMarks } from './instruction'

type Row = PreviousMarks['students'][number]

export function PreviousMarksPage() {
  const query = useInstruction<PreviousMarks>('/final-marks/previous')
  return (
    <>
      <Typography.Title level={3}>{t('teach.previous')}</Typography.Title>
      <QueryBoundary query={query}>
        {(data) => (
          <Table<Row>
            rowKey="studentId"
            size="small"
            scroll={{ x: true }}
            dataSource={data.students}
            columns={[
              { title: '學生', dataIndex: 'chineseName' },
              { title: 'Last Name', dataIndex: 'lastName' },
              { title: 'First Name', dataIndex: 'firstName' },
              ...data.years.map((y, i) => ({ title: `${y.name ?? ''} 總成績`, render: (_: unknown, r: Row) => r.scores[i] })),
            ]}
          />
        )}
      </QueryBoundary>
    </>
  )
}
