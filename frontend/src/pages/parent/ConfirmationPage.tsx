import { Alert, Descriptions, Result } from 'antd'
import { Link, Navigate, useParams } from 'react-router-dom'
import { formatCents } from '../../lib/money'
import { t } from '../../i18n'
import { NotFound } from '../NotFound'
import { QueryBoundary } from '../QueryBoundary'
import { idParam, studentName, usePayment, type Payment } from './registration'

export function PaymentSummary({ payment }: { payment: Payment }) {
  return (
    <Descriptions column={1} size="small">
      <Descriptions.Item label={t('reg.students')}>{payment.students.map(studentName).join(', ')}</Descriptions.Item>
      <Descriptions.Item label={t('reg.paidAmount')}>{formatCents(payment.grandTotal)}</Descriptions.Item>
      {payment.gateway?.referenceNumber && <Descriptions.Item label={t('reg.reference')}>{payment.gateway.referenceNumber}</Descriptions.Item>}
    </Descriptions>
  )
}

function Confirmation({ payment }: { payment: Payment }) {
  if (!payment.paid) return <Navigate to={`/parent/registration/review/${String(payment.id)}`} replace />
  return (
    <Result status="success" title={t('reg.confirmation')} subTitle={t('reg.thanks')} extra={<Link to="/parent/payments">{t('link.paymentHistory')}</Link>}>
      <PaymentSummary payment={payment} />
      {payment.assignmentPending && <Alert type="info" showIcon title={t('reg.pending')} style={{ marginTop: 16 }} />}
    </Result>
  )
}

export function ConfirmationPage() {
  const id = idParam(useParams().paymentId)
  if (id === null) return <NotFound />
  return <ConfirmationLoader id={id} />
}

function ConfirmationLoader({ id }: { id: number }) {
  const query = usePayment(id)
  return <QueryBoundary query={query}>{(p) => <Confirmation payment={p} />}</QueryBoundary>
}
