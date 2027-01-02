import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Typography } from 'antd'
import { useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { apiFetch, toApiError } from '../../api/client'
import { formatCents } from '../../lib/money'
import { t } from '../../i18n'
import { NotFound } from '../NotFound'
import { QueryBoundary } from '../QueryBoundary'
import { fill } from '../public/shared'
import { FakeCardForm } from './FakeCardForm'
import { FeeTable } from './FeeTable'
import { idParam, paymentKey, useGatewayConfig, usePayment, type PayResult, type Payment } from './registration'

type Notice = { kind: 'declined' | 'error' | 'changed'; text: string }

function Pay({ payment }: { payment: Payment }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const gateway = useGatewayConfig()
  const [token, setToken] = useState('tok_approve')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  // One key per attempt: kept while the same click may be retried, renewed once the outcome is final (decline, error, new amount).
  const attemptKey = useRef<string | null>(null)
  const inflight = useRef(false)

  if (payment.paid) return <Navigate to={`/parent/registration/confirmation/${String(payment.id)}`} replace />

  const pay = async () => {
    if (inflight.current) return
    inflight.current = true
    setBusy(true)
    setNotice(null)
    attemptKey.current ??= crypto.randomUUID()
    try {
      const res = await apiFetch(`/registration/payments/${String(payment.id)}/pay`, {
        method: 'POST',
        headers: { 'Idempotency-Key': attemptKey.current },
        body: JSON.stringify({ token, expectedTotalInCents: payment.grandTotal }),
      })
      if (res.status !== 200 && res.status !== 409) throw await toApiError(res)
      const body = (await res.json()) as PayResult | { code?: string }
      if (!('result' in body)) {
        // A 409 problem (no result): the first request may still be charging, so its key is kept; a payment already
        // being processed gets a fresh key later but never a charge until the server says it is free.
        if (body.code === 'IDEMPOTENCY_IN_PROGRESS') {
          setNotice({ kind: 'error', text: t('reg.processing') })
          return
        }
        attemptKey.current = null
        setNotice({ kind: 'error', text: body.code === 'PAYMENT_IN_PROGRESS' ? t('reg.processing') : t('reg.error') })
        return
      }
      qc.setQueryData(paymentKey(payment.id), body.payment)
      if (body.result === 'PAID' || body.result === 'NO_CHARGE') {
        await navigate(`/parent/registration/confirmation/${String(payment.id)}`, { replace: true })
        return
      }
      attemptKey.current = null
      if (body.result === 'DECLINED') setNotice({ kind: 'declined', text: t('reg.declined') })
      else if (body.result === 'PENDING') setNotice({ kind: 'error', text: t('reg.processing') })
      else if (body.result === 'AMOUNT_CHANGED') setNotice({ kind: 'changed', text: t('reg.amountChanged') })
      else setNotice({ kind: 'error', text: t('reg.error') })
    } catch {
      // The outcome is unknown (network or server failure): keep the key so a retry cannot charge twice.
      setNotice({ kind: 'error', text: t('reg.error') })
    } finally {
      inflight.current = false
      setBusy(false)
    }
  }

  return (
    <>
      <Typography.Title level={3}>{t('reg.payTitle')}</Typography.Title>
      <FeeTable payment={payment} />
      {notice && <Alert type={notice.kind === 'changed' ? 'warning' : 'error'} showIcon title={notice.text} role="alert" style={{ margin: '16px 0' }} />}
      <div style={{ margin: '16px 0' }}>
        {gateway.data?.gateway === 'fake' ? <FakeCardForm token={token} onChange={setToken} /> : gateway.isSuccess && <Typography.Text>{t('reg.noGateway')}</Typography.Text>}
      </div>
      <Button type="primary" disabled={busy || gateway.data?.gateway !== 'fake'} loading={busy} onClick={() => void pay()}>
        {fill('reg.pay', { amount: formatCents(payment.grandTotal) })}
      </Button>
    </>
  )
}

export function PayPage() {
  const id = idParam(useParams().paymentId)
  if (id === null) return <NotFound />
  return <PayLoader id={id} />
}

function PayLoader({ id }: { id: number }) {
  const query = usePayment(id)
  return <QueryBoundary query={query}>{(p) => <Pay payment={p} />}</QueryBoundary>
}
