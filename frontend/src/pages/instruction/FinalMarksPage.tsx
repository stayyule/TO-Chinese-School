import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Checkbox, InputNumber, Select, Table, Typography, message } from 'antd'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError, apiJson } from '../../api/client'
import { t } from '../../i18n'
import { NotFound } from '../NotFound'
import { QueryBoundary } from '../QueryBoundary'
import { idParam } from '../parent/registration'
import { classPath, englishName, useInstruction, type FinalMarks, type MarkRow } from './instruction'

const AWARDS = [
  ['spiritAward', '精神獎'],
  ['progressAward', '進步獎'],
  ['attendanceAward', '全勤獎'],
  ['talentAward', '博雄學藝獎'],
] as const

function Sheet({ data }: { data: FinalMarks }) {
  const qc = useQueryClient()
  const [toast, holder] = message.useMessage()
  const [edits, setEdits] = useState<Record<number, Partial<MarkRow>>>({})
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const rows = data.students.map((s) => ({ ...s, ...edits[s.studentId] }))
  const set = (id: number, patch: Partial<MarkRow>) => setEdits((e) => ({ ...e, [id]: { ...e[id], ...patch } }))
  const disabled = !data.editable

  const save = async () => {
    setBusy(true)
    setFailed(false)
    const marks = rows
      .filter((r) => edits[r.studentId])
      .map(({ studentId, topThree, progressAward, spiritAward, attendanceAward, talentAward, totalScore }) => ({
        studentId,
        topThree,
        progressAward,
        spiritAward,
        attendanceAward,
        talentAward,
        totalScore,
      }))
    try {
      await apiJson(`/instruction/classes/${String(data.classId)}/final-marks`, { method: 'PUT', body: JSON.stringify({ marks }) })
      await qc.invalidateQueries({ queryKey: ['instruction'] })
      setEdits({})
      void toast.success(t('teach.saved'))
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {holder}
      {disabled && <Alert type="info" showIcon title={t('teach.closed')} style={{ marginBottom: 16 }} />}
      {failed && <Alert type="error" showIcon title={t('teach.saveFailed')} style={{ marginBottom: 16 }} />}
      <Table<MarkRow>
        rowKey="studentId"
        size="small"
        pagination={false}
        scroll={{ x: true }}
        dataSource={rows}
        columns={[
          { title: '學生', dataIndex: 'chineseName' },
          { title: 'Last Name', dataIndex: 'lastName' },
          { title: 'First Name', dataIndex: 'firstName' },
          {
            title: '前三名',
            render: (_: unknown, r) => (
              <Select
                aria-label={`前三名 ${englishName(r)}`}
                disabled={disabled}
                style={{ width: 72 }}
                value={r.topThree ?? 0}
                onChange={(v) => set(r.studentId, { topThree: v === 0 ? null : v })}
                options={[0, 1, 2, 3].map((v) => ({ value: v, label: v === 0 ? '—' : String(v) }))}
              />
            ),
          },
          ...AWARDS.map(([key, title]) => ({
            title,
            render: (_: unknown, r: MarkRow) => (
              <Checkbox aria-label={`${title} ${englishName(r)}`} disabled={disabled} checked={r[key]} onChange={(e) => set(r.studentId, { [key]: e.target.checked })} />
            ),
          })),
          {
            title: '總成績',
            render: (_: unknown, r) => (
              <InputNumber aria-label={`總成績 ${englishName(r)}`} disabled={disabled} min={0} value={r.totalScore} onChange={(v) => set(r.studentId, { totalScore: v })} />
            ),
          },
        ]}
      />
      {data.editable && (
        <Button type="primary" style={{ marginTop: 16 }} loading={busy} disabled={Object.keys(edits).length === 0} onClick={() => void save()}>
          {t('common.save')}
        </Button>
      )}
    </>
  )
}

function Loader({ classId }: { classId: number }) {
  const query = useInstruction<FinalMarks>(`/classes/${String(classId)}/final-marks`)
  return (
    <QueryBoundary query={query}>
      {(data) => (
        <>
          <Typography.Title level={3}>
            {t('teach.finalMarks')} · {data.className} {data.schoolYearName}
          </Typography.Title>
          <Sheet data={data} />
          <div style={{ marginTop: 16 }}>
            <Link to={classPath(classId)}>{t('teach.back')}</Link>
          </div>
        </>
      )}
    </QueryBoundary>
  )
}

export function FinalMarksPage() {
  const id = idParam(useParams().classId)
  if (id === null) return <NotFound />
  return <Loader classId={id} />
}
