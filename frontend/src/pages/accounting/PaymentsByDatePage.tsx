import { useQuery } from '@tanstack/react-query'
import { Button, Input, Space, Table, Typography } from 'antd'
import { useState } from 'react'
import { apiJson } from '../../api/client'
import { t } from '../../i18n'
import { formatCents } from '../../lib/money'
import { QueryBoundary } from '../QueryBoundary'
import { pacificTodayIso } from '../admin/years'
import { studentName } from '../parent/registration'
import { payerName, type PayerPayment } from './accounting'

function Rows({ date }: { date: string }) {
  const query = useQuery({
    queryKey: ['accounting', 'payments-by-date', date],
    queryFn: () => apiJson<PayerPayment[]>(`/accounting/reports/payments-by-date?date=${encodeURIComponent(date)}`),
  })
  return (
    <QueryBoundary query={query}>
      {(rows) =>
        rows.length === 0 ? (
          <Typography.Paragraph>{t('report.noPayments')}</Typography.Paragraph>
        ) : (
          <Table<PayerPayment>
            rowKey="id"
            pagination={false}
            dataSource={rows}
            columns={[
              { title: t('officer.payer'), render: (_: unknown, p) => payerName(p) },
              { title: t('reg.students'), render: (_: unknown, p) => p.students.map(studentName).join(', ') },
              { title: t('report.reference'), render: (_: unknown, p) => p.gateway?.referenceNumber ?? '' },
              { title: t('officer.amount'), render: (_: unknown, p) => formatCents(p.grandTotal) },
            ]}
          />
        )
      }
    </QueryBoundary>
  )
}

/** Payments received on one (Pacific) date; the date is applied with the Show button. */
export function PaymentsByDatePage() {
  const today = pacificTodayIso()
  const [typed, setTyped] = useState(today)
  const [applied, setApplied] = useState(today)
  return (
    <>
      <Typography.Title level={3}>{t('report.paymentsByDate')}</Typography.Title>
      <Space orientation="vertical" size="middle" style={{ display: 'flex' }}>
        <Space>
          <label htmlFor="report-date">{t('officer.date')}</label>
          <Input id="report-date" type="date" value={typed} onChange={(e) => setTyped(e.target.value)} style={{ width: 180 }} />
          <Button onClick={() => setApplied(typed)} disabled={!typed}>
            {t('officer.show')}
          </Button>
        </Space>
        <Rows date={applied} />
      </Space>
    </>
  )
}
