import { Table, Typography } from 'antd'
import { Link } from 'react-router-dom'
import { formatCents } from '../../lib/money'
import { t } from '../../i18n'
import { QueryBoundary } from '../QueryBoundary'
import { ParentTransactionsList } from './ParentTransactions'
import { studentName, useHistory, type Payment } from './registration'

/** The family's paid payments, newest first as the server sends them. */
export function HistoryPage() {
  const query = useHistory()
  return (
    <>
      <Typography.Title level={3}>{t('reg.history')}</Typography.Title>
      <QueryBoundary query={query}>
        {(rows) =>
          rows.length === 0 ? (
            <Typography.Paragraph>{t('reg.noHistory')}</Typography.Paragraph>
          ) : (
            <Table<Payment>
              rowKey="id"
              pagination={false}
              dataSource={rows}
              columns={[
                { title: t('reg.students'), render: (_: unknown, p) => p.students.map(studentName).join(', ') },
                { title: t('reg.paidAmount'), dataIndex: 'grandTotal', render: formatCents },
                { title: t('reg.reference'), render: (_: unknown, p) => p.gateway?.referenceNumber ?? '' },
                { title: '', render: (_: unknown, p) => <Link to={`/parent/registration/confirmation/${String(p.id)}`}>{t('reg.viewReceipt')}</Link> },
              ]}
            />
          )
        }
      </QueryBoundary>
      <ParentTransactionsList />
    </>
  )
}
