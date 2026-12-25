import { Descriptions, Typography } from 'antd'
import { Link, useParams } from 'react-router-dom'
import { t } from '../../i18n'
import { formatCents } from '../../lib/money'
import { NotFound } from '../NotFound'
import { QueryBoundary } from '../QueryBoundary'
import { idParam } from '../parent/registration'
import { useManualTransaction } from './accounting'

function Detail({ id }: { id: number }) {
  const query = useManualTransaction(id)
  return (
    <QueryBoundary query={query}>
      {(r) => (
        <Descriptions bordered column={1} style={{ maxWidth: 560 }}>
          <Descriptions.Item label={t('manual.date')}>{r.transactionDate}</Descriptions.Item>
          <Descriptions.Item label={t('manual.type')}>{r.transactionType}</Descriptions.Item>
          <Descriptions.Item label={t('officer.student')}>{r.studentName}</Descriptions.Item>
          <Descriptions.Item label={t('officer.payer')}>{r.transactionByName}</Descriptions.Item>
          <Descriptions.Item label={t('manual.method')}>{r.paymentMethod}</Descriptions.Item>
          <Descriptions.Item label={t('manual.checkNumber')}>{r.checkNumber}</Descriptions.Item>
          <Descriptions.Item label={t('officer.amount')}>{formatCents(r.signedAmountInCents)}</Descriptions.Item>
          <Descriptions.Item label={t('manual.note')}>{r.note}</Descriptions.Item>
        </Descriptions>
      )}
    </QueryBoundary>
  )
}

export function ManualTransactionPage() {
  const id = idParam(useParams().id)
  if (id === null) return <NotFound />
  return (
    <>
      <Typography.Title level={3}>{t('manual.title')}</Typography.Title>
      <Detail id={id} />
      <div style={{ marginTop: 16 }}>
        <Link to="/accounting/manual-transactions">{t('manual.back')}</Link>
      </div>
    </>
  )
}
