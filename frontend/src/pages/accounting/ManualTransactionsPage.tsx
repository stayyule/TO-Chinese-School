import { Space, Table, Typography } from 'antd'
import { Link } from 'react-router-dom'
import { useMe } from '../../auth/useMe'
import { t } from '../../i18n'
import { formatCents } from '../../lib/money'
import { QueryBoundary } from '../QueryBoundary'
import { manualTransactionPath, useManualTransactions, type ManualTransaction } from './accounting'

export function ManualTransactionsPage() {
  const { can } = useMe()
  const query = useManualTransactions()
  return (
    <>
      <Typography.Title level={3}>{t('manual.title')}</Typography.Title>
      <Space orientation="vertical" size="middle" style={{ display: 'flex' }}>
        {can('payments.manual.create') && <Link to="/accounting/manual-transactions/new">{t('manual.new')}</Link>}
        <QueryBoundary query={query}>
          {(rows) =>
            rows.length === 0 ? (
              <Typography.Paragraph>{t('manual.empty')}</Typography.Paragraph>
            ) : (
              <Table<ManualTransaction>
                rowKey="id"
                pagination={false}
                dataSource={rows}
                columns={[
                  { title: t('manual.date'), dataIndex: 'transactionDate' },
                  { title: t('officer.student'), dataIndex: 'studentName' },
                  { title: t('officer.payer'), dataIndex: 'transactionByName' },
                  { title: t('manual.type'), dataIndex: 'transactionType' },
                  { title: t('manual.method'), dataIndex: 'paymentMethod' },
                  { title: t('officer.amount'), render: (_: unknown, r) => formatCents(r.signedAmountInCents) },
                  { title: '', render: (_: unknown, r) => <Link to={manualTransactionPath(r.id)}>{t('reg.viewReceipt')}</Link> },
                ]}
              />
            )
          }
        </QueryBoundary>
      </Space>
    </>
  )
}
