import { useQuery } from '@tanstack/react-query'
import { Card, Space, Table, Typography } from 'antd'
import { Link } from 'react-router-dom'
import { apiJson } from '../../api/client'
import { useMe } from '../../auth/useMe'
import { t } from '../../i18n'
import { formatCents } from '../../lib/money'
import { manualTransactionPath, type ManualTransaction, type PayerPayment } from '../accounting/accounting'
import { QueryBoundary } from '../QueryBoundary'

type OfficePayment = PayerPayment & { paidOn: string | null }
interface History {
  payments: OfficePayment[]
  manual: ManualTransaction[]
}

const pacificDay = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }) : '')

/** What was paid for this student: online/in-person registrations and hand-entered transactions. */
export function TransactionsCard({ personId }: { personId: number }) {
  const { can } = useMe()
  const query = useQuery({ queryKey: ['people', personId, 'transactions'], queryFn: () => apiJson<History>(`/people/${String(personId)}/transactions`) })
  return (
    <Card title={t('history.title')} style={{ marginTop: 16 }}>
      <QueryBoundary query={query}>
        {(h) => (
          <Space orientation="vertical" style={{ display: 'flex' }}>
            {h.payments.length === 0 && h.manual.length === 0 && <Typography.Text type="secondary">{t('history.none')}</Typography.Text>}
            {h.payments.length > 0 && (
              <Table<OfficePayment>
                rowKey="id"
                size="small"
                pagination={false}
                dataSource={h.payments}
                columns={[
                  { title: t('manual.date'), render: (_: unknown, p) => pacificDay(p.paidOn) },
                  { title: t('reg.paidAmount'), dataIndex: 'grandTotal', render: formatCents },
                  { title: '', render: (_: unknown, p) => can('payments.detail.read') && <Link to={`/accounting/registration-payments/${String(p.id)}`}>{t('history.viewPayment')}</Link> },
                ]}
              />
            )}
            {h.manual.length > 0 && (
              <Table<ManualTransaction>
                rowKey="id"
                size="small"
                pagination={false}
                dataSource={h.manual}
                columns={[
                  { title: t('manual.date'), dataIndex: 'transactionDate' },
                  { title: t('manual.type'), dataIndex: 'transactionType' },
                  { title: t('manual.amount'), dataIndex: 'signedAmountInCents', render: formatCents },
                  { title: '', render: (_: unknown, r) => can('payments.manual.read') && <Link to={manualTransactionPath(r.id)}>{t('history.view')}</Link> },
                ]}
              />
            )}
            {can('payments.manual.create') && <Link to={`/accounting/manual-transactions/new?studentId=${String(personId)}`}>{t('history.enterManual')}</Link>}
          </Space>
        )}
      </QueryBoundary>
    </Card>
  )
}
