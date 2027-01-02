import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Popconfirm, Space, Typography } from 'antd'
import { useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { ApiError, apiJson } from '../../api/client'
import { t } from '../../i18n'
import { NotFound } from '../NotFound'
import { QueryBoundary } from '../QueryBoundary'
import { FeeTable } from './FeeTable'
import { idParam, paymentKey, usePayment, type Payment } from './registration'

function Review({ payment }: { payment: Payment }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const inflight = useRef(false)
  const run = async (action: () => Promise<void>) => {
    if (inflight.current) return
    inflight.current = true
    setError(null)
    try {
      await action()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.genericError'))
    } finally {
      inflight.current = false
    }
  }
  if (payment.paid) return <Navigate to={`/parent/registration/confirmation/${String(payment.id)}`} replace />
  const id = String(payment.id)
  return (
    <>
      <Typography.Title level={3}>{t('reg.review')}</Typography.Title>
      <FeeTable payment={payment} />
      {payment.requestInPerson && <Alert type="info" showIcon title={t('reg.inPersonRequested')} style={{ marginTop: 16 }} />}
      {error && <Alert type="error" showIcon title={error} role="alert" style={{ marginTop: 16 }} />}
      <Space style={{ marginTop: 16 }}>
        <Button type="primary" onClick={() => void navigate(`/parent/registration/pay/${id}`)}>
          {t('reg.payOnline')}
        </Button>
        {!payment.requestInPerson && (
          <Button
            onClick={() =>
              void run(async () => {
                const updated = await apiJson<Payment>(`/registration/payments/${id}/request-in-person`, { method: 'POST' })
                qc.setQueryData(paymentKey(payment.id), updated)
              })
            }
          >
            {t('reg.payInPerson')}
          </Button>
        )}
        <Popconfirm
          title={t('reg.remove')}
          onConfirm={() =>
            void run(async () => {
              await apiJson(`/registration/payments/${id}`, { method: 'DELETE' })
              qc.removeQueries({ queryKey: paymentKey(payment.id) })
              await navigate('/parent/registration')
            })
          }
        >
          <Button danger>{t('reg.remove')}</Button>
        </Popconfirm>
      </Space>
    </>
  )
}

export function ReviewFeesPage() {
  const id = idParam(useParams().paymentId)
  if (id === null) return <NotFound />
  return <ReviewLoader id={id} />
}

function ReviewLoader({ id }: { id: number }) {
  const query = usePayment(id)
  return <QueryBoundary query={query}>{(p) => <Review payment={p} />}</QueryBoundary>
}
