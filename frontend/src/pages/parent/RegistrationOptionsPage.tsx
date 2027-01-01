import { Alert, Button, Card, Checkbox, Radio, Result, Space, Spin, Typography } from 'antd'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ApiError, apiJson } from '../../api/client'
import { fill } from '../public/shared'
import { t } from '../../i18n'
import { ElectiveOnly } from './ElectiveOnly'
import { classTypeLabel, studentName, useCurrentYear, useOptions, type Payment, type StudentOption } from './registration'

interface Choice {
  on: boolean
  type: string
  electiveClassId: number | null
}

const firstOpenType = (s: StudentOption): string => (s.classTypes.find((c) => !c.full) ?? s.classTypes[0])?.type ?? ''

function StudentCard({ s, choice, set }: { s: StudentOption; choice: Choice; set: (c: Choice) => void }) {
  const name = studentName(s)
  return (
    <Card style={{ marginBottom: 16 }}>
      <Checkbox checked={choice.on} onChange={(e) => set({ ...choice, on: e.target.checked })}>
        {fill('reg.register', { name, grade: s.suggestedGradeName })}
      </Checkbox>
      {s.gradeFull && <Alert type="warning" showIcon title={t('reg.gradeFull')} style={{ marginTop: 8 }} />}
      {choice.on && (
        <Space orientation="vertical" style={{ display: 'flex', marginTop: 12 }}>
          <Typography.Text strong>{t('reg.classType')}</Typography.Text>
          <Radio.Group aria-label={`${t('reg.classType')} ${name}`} value={choice.type} onChange={(e) => set({ ...choice, type: String(e.target.value) })}>
            <Space orientation="vertical">
              {s.classTypes.map((c) => (
                <Radio key={c.type} value={c.type}>
                  {c.full ? `${classTypeLabel(c.type)} (${t('reg.full')})` : classTypeLabel(c.type)}
                </Radio>
              ))}
            </Space>
          </Radio.Group>
          {s.electiveClasses.length > 0 && (
            <>
              <Typography.Text strong>{t('reg.elective')}</Typography.Text>
              <Radio.Group
                aria-label={`${t('reg.elective')} ${name}`}
                value={choice.electiveClassId ?? 0}
                onChange={(e) => set({ ...choice, electiveClassId: Number(e.target.value) || null })}
              >
                <Space orientation="vertical">
                  <Radio value={0}>{t('reg.noElective')}</Radio>
                  {s.electiveClasses.map((c) => (
                    <Radio key={c.id} value={c.id}>
                      {c.name}
                    </Radio>
                  ))}
                </Space>
              </Radio.Group>
            </>
          )}
        </Space>
      )}
    </Card>
  )
}

/** Step 1: choose the students, class types and electives; the server computes every amount. */
export function RegistrationOptionsPage() {
  const year = useCurrentYear()
  const yearId = year.data?.schoolYear?.id
  const options = useOptions(yearId)
  const navigate = useNavigate()
  const [choices, setChoices] = useState<Record<number, Choice>>({})
  const [error, setError] = useState<string | null>(null)
  const inflight = useRef(false)
  const [busy, setBusy] = useState(false)

  if (year.isPending || (yearId !== undefined && options.isPending)) return <Spin />
  if (year.isError || (options.isError && !(options.error instanceof ApiError && options.error.code === 'REGISTRATION_CLOSED'))) return <Result status="error" title={t('common.loadFailed')} />
  const data = options.data
  if (yearId === undefined) return <Result status="info" title={t('reg.closed')} />
  if (options.isError || !data)
    return (
      <>
        <Result status="info" title={t('reg.closed')} />
        <ElectiveOnly schoolYearId={yearId} />
      </>
    )
  const choiceOf = (s: StudentOption): Choice => choices[s.studentId] ?? { on: false, type: firstOpenType(s), electiveClassId: null }
  const chosen = data.students.filter((s) => choiceOf(s).on)

  const submit = async () => {
    if (inflight.current) return
    if (chosen.length === 0) {
      setError(t('reg.pickOne'))
      return
    }
    inflight.current = true
    setBusy(true)
    setError(null)
    try {
      const payment = await apiJson<Payment>('/registration/checkouts', {
        method: 'POST',
        body: JSON.stringify({
          schoolYearId: data.schoolYear.id,
          items: chosen.map((s) => ({ studentId: s.studentId, gradeId: s.suggestedGradeId, schoolClassType: choiceOf(s).type, electiveClassId: choiceOf(s).electiveClassId })),
        }),
      })
      await navigate(`/parent/registration/review/${String(payment.id)}`)
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'INVALID_CHOICE' ? t('reg.invalidChoice') : e instanceof ApiError ? e.message : t('common.genericError'))
    } finally {
      inflight.current = false
      setBusy(false)
    }
  }

  return (
    <>
      <Typography.Title level={3}>{t('reg.title')}</Typography.Title>
      <Typography.Paragraph>{fill('reg.year', { year: data.schoolYear.name ?? '' })}</Typography.Paragraph>
      {data.registered.length > 0 && (
        <Typography.Paragraph type="secondary">
          {t('reg.alreadyRegistered')}: {data.registered.map(studentName).join(', ')}
        </Typography.Paragraph>
      )}
      {data.students.length === 0 && <Typography.Paragraph>{t('reg.noStudents')}</Typography.Paragraph>}
      {data.students.map((s) => (
        <StudentCard key={s.studentId} s={s} choice={choiceOf(s)} set={(c) => setChoices({ ...choices, [s.studentId]: c })} />
      ))}
      {error && <Alert type="error" showIcon title={error} role="alert" style={{ marginBottom: 16 }} />}
      {data.students.length > 0 && (
        <Button type="primary" loading={busy} onClick={() => void submit()}>
          {t('reg.continue')}
        </Button>
      )}
      <ElectiveOnly schoolYearId={yearId} />
    </>
  )
}
