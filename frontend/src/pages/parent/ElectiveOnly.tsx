import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Radio, Space, Typography } from 'antd'
import { useRef, useState } from 'react'
import { ApiError, apiJson } from '../../api/client'
import { t } from '../../i18n'
import { formatCents } from '../../lib/money'
import { fill } from '../public/shared'
import { FakeCardForm } from './FakeCardForm'
import { studentName, useGatewayConfig, type StudentRef } from './registration'

interface ElectiveOptions {
  fee: number
  students: Array<StudentRef & { electiveClasses: { id: number; name: string }[] }>
}
interface ElectiveResult {
  result: 'PAID' | 'DECLINED' | 'ERROR' | 'PENDING'
}

/** Registered and paid students without an elective can still add one and pay for it, one student at a time. */
export function ElectiveOnly({ schoolYearId }: { schoolYearId: number }) {
  const qc = useQueryClient()
  const key = ['registration', 'elective-options', schoolYearId]
  const query = useQuery({ queryKey: key, queryFn: () => apiJson<ElectiveOptions>(`/registration/elective-options?schoolYearId=${schoolYearId}`) })
  const gateway = useGatewayConfig()
  const [token, setToken] = useState('tok_approve')
  const [chosen, setChosen] = useState<Record<number, number>>({})
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  // One key per attempt: kept while the outcome is unknown, so a retry cannot charge twice.
  const attempt = useRef<{ for: string; key: string } | null>(null)
  const inflight = useRef(false)

  const data = query.data
  if (!data || (data.students.length === 0 && !notice)) return null
  const fake = gateway.data?.gateway === 'fake'

  const pay = async (studentId: number) => {
    const electiveClassId = chosen[studentId]
    if (inflight.current || !electiveClassId) return
    inflight.current = true
    setBusy(true)
    setNotice(null)
    const what = `${studentId}:${electiveClassId}:${token}`
    if (attempt.current?.for !== what) attempt.current = { for: what, key: crypto.randomUUID() }
    try {
      const res = await apiJson<ElectiveResult>('/registration/elective-payments', {
        method: 'POST',
        headers: { 'Idempotency-Key': attempt.current.key },
        body: JSON.stringify({ schoolYearId, items: [{ studentId, electiveClassId }], token, expectedTotalInCents: data.fee }),
      })
      attempt.current = null
      if (res.result === 'PAID') setNotice({ type: 'success', text: t('reg.electiveAdded') })
      else setNotice({ type: 'error', text: t(res.result === 'DECLINED' ? 'reg.declined' : res.result === 'PENDING' ? 'reg.processing' : 'reg.error') })
      await qc.invalidateQueries({ queryKey: key })
    } catch (e) {
      if (e instanceof ApiError && e.code !== 'IDEMPOTENCY_IN_PROGRESS' && e.status < 500) {
        attempt.current = null
        setNotice({ type: 'error', text: e.message })
        await qc.invalidateQueries({ queryKey: key })
      } else setNotice({ type: 'error', text: t('reg.processing') })
    } finally {
      inflight.current = false
      setBusy(false)
    }
  }

  return (
    <div style={{ marginTop: 24 }}>
      <Typography.Title level={4}>{t('reg.addElective')}</Typography.Title>
      {notice && <Alert type={notice.type} showIcon title={notice.text} role={notice.type === 'error' ? 'alert' : 'status'} style={{ marginBottom: 16 }} />}
      {data.students.length > 0 && (fake ? <FakeCardForm token={token} onChange={setToken} /> : gateway.isSuccess && <Typography.Text>{t('reg.noGateway')}</Typography.Text>)}
      {data.students.map((s) => (
        <Card key={s.studentId} title={studentName(s)} style={{ marginTop: 16 }}>
          <Radio.Group aria-label={`${t('reg.elective')} ${studentName(s)}`} value={chosen[s.studentId]} onChange={(e) => setChosen({ ...chosen, [s.studentId]: Number(e.target.value) })}>
            <Space orientation="vertical">
              {s.electiveClasses.map((c) => (
                <Radio key={c.id} value={c.id}>
                  {c.name}
                </Radio>
              ))}
            </Space>
          </Radio.Group>
          <div style={{ marginTop: 12 }}>
            <Button type="primary" loading={busy} disabled={!fake || !chosen[s.studentId]} onClick={() => void pay(s.studentId)}>
              {fill('reg.pay', { amount: formatCents(data.fee) })}
            </Button>
          </div>
        </Card>
      ))}
    </div>
  )
}
