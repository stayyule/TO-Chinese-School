import { useQuery } from '@tanstack/react-query'
import { Descriptions, Table, Typography } from 'antd'
import { Link, useParams } from 'react-router-dom'
import { apiJson } from '../../api/client'
import { t } from '../../i18n'
import { formatCents } from '../../lib/money'
import type { ManualTransaction } from '../accounting/accounting'
import { NotFound } from '../NotFound'
import { QueryBoundary } from '../QueryBoundary'
import { idParam } from './registration'

const KEY = ['registration', 'manual-transactions'] as const

/** Payments and refunds the office entered by hand with this parent as the payer; nothing is shown when there are none. */
export function ParentTransactionsList() {
  const query = useQuery({ queryKey: KEY, queryFn: () => apiJson<ManualTransaction[]>('/registration/manual-transactions') })
  return (
    <QueryBoundary query={query}>
      {(rows) =>
        rows.length === 0 ? null : (
          <>
            <Typography.Title level={4} style={{ marginTop: 24 }}>
              {t('history.other')}
            </Typography.Title>
            <Table<ManualTransaction>
              rowKey="id"
              pagination={false}
              dataSource={rows}
              columns={[
                { title: t('manual.date'), dataIndex: 'transactionDate' },
                { title: t('manual.type'), dataIndex: 'transactionType' },
                { title: t('officer.student'), dataIndex: 'studentName' },
                { title: t('manual.amount'), dataIndex: 'signedAmountInCents', render: formatCents },
                { title: '', render: (_: unknown, r) => <Link to={`/parent/transactions/${String(r.id)}`}>{t('history.view')}</Link> },
              ]}
            />
          </>
        )
      }
    </QueryBoundary>
  )
}

function Detail({ id }: { id: number }) {
  const query = useQuery({ queryKey: [...KEY, id], queryFn: () => apiJson<ManualTransaction>(`/registration/manual-transactions/${String(id)}`) })
  return (
    <QueryBoundary query={query}>
      {(r) => (
        <Descriptions bordered column={1} style={{ maxWidth: 560 }}>
          <Descriptions.Item label={t('manual.date')}>{r.transactionDate}</Descriptions.Item>
          <Descriptions.Item label={t('manual.type')}>{r.transactionType}</Descriptions.Item>
          <Descriptions.Item label={t('officer.student')}>{r.studentName}</Descriptions.Item>
          <Descriptions.Item label={t('manual.method')}>{r.paymentMethod}</Descriptions.Item>
          <Descriptions.Item label={t('manual.amount')}>{formatCents(r.signedAmountInCents)}</Descriptions.Item>
          <Descriptions.Item label={t('manual.note')}>{r.note}</Descriptions.Item>
        </Descriptions>
      )}
    </QueryBoundary>
  )
}

export function ParentTransactionPage() {
  const id = idParam(useParams().id)
  if (id === null) return <NotFound />
  return (
    <>
      <Typography.Title level={3}>{t('history.other')}</Typography.Title>
      <Detail id={id} />
      <div style={{ marginTop: 16 }}>
        <Link to="/parent/payments">{t('link.paymentHistory')}</Link>
      </div>
    </>
  )
}
