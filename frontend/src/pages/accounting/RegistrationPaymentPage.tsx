import { useQuery } from '@tanstack/react-query'
import { Descriptions, Typography } from 'antd'
import { useParams } from 'react-router-dom'
import { apiJson } from '../../api/client'
import { t } from '../../i18n'
import { NotFound } from '../NotFound'
import { QueryBoundary } from '../QueryBoundary'
import { PaymentSummary } from '../parent/ConfirmationPage'
import { idParam } from '../parent/registration'
import { payerName, type PayerPayment } from './accounting'

function Detail({ id }: { id: number }) {
  const query = useQuery({ queryKey: ['accounting', 'registration-payment', id], queryFn: () => apiJson<PayerPayment>(`/accounting/registration-payments/${String(id)}`) })
  return (
    <QueryBoundary query={query}>
      {(p) => (
        <>
          <Descriptions column={1} size="small">
            <Descriptions.Item label={t('officer.payer')}>{payerName(p)}</Descriptions.Item>
          </Descriptions>
          <PaymentSummary payment={p} />
        </>
      )}
    </QueryBoundary>
  )
}

/** A paid registration payment, as the office sees it from a student's page. */
export function RegistrationPaymentPage() {
  const id = idParam(useParams().id)
  if (id === null) return <NotFound />
  return (
    <>
      <Typography.Title level={3}>{t('history.payment')}</Typography.Title>
      <Detail id={id} />
    </>
  )
}
