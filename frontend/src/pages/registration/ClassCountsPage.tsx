import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Table, Typography } from 'antd'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, apiJson } from '../../api/client'
import { useMe } from '../../auth/useMe'
import { t } from '../../i18n'
import { QueryBoundary } from '../QueryBoundary'
import { fill } from '../public/shared'
import { countsKey, unassignedKey, useClassCounts, type ClassCounts } from './officer'
import { WithYear } from './officerYear'

type Notice = { type: 'success' | 'error'; text: string }

function AutoAssign({ yearId }: { yearId: number }) {
  const qc = useQueryClient()
  const inflight = useRef(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const run = async () => {
    if (inflight.current) return
    inflight.current = true
    setBusy(true)
    setNotice(null)
    try {
      const r = await apiJson<{ assigned: number; left: number }>('/registration-office/auto-assign', { method: 'POST', body: JSON.stringify({ schoolYearId: yearId }) })
      setNotice({ type: 'success', text: fill('counts.autoResult', { assigned: r.assigned, left: r.left }) })
      await Promise.all([qc.invalidateQueries({ queryKey: countsKey(yearId) }), qc.invalidateQueries({ queryKey: unassignedKey(yearId) })])
    } catch (e) {
      setNotice({ type: 'error', text: e instanceof ApiError && e.code === 'AUTO_ASSIGN_DISABLED' ? t('counts.autoDisabled') : t('common.genericError') })
    } finally {
      inflight.current = false
      setBusy(false)
    }
  }
  return (
    <div>
      <Button onClick={() => void run()} loading={busy}>
        {t('counts.autoAssign')}
      </Button>
      {notice && <Alert type={notice.type} showIcon title={notice.text} role={notice.type === 'error' ? 'alert' : 'status'} style={{ marginTop: 12 }} />}
    </div>
  )
}

const classColumns = [
  { title: t('officer.name'), dataIndex: 'name' },
  { title: t('counts.students'), dataIndex: 'count' },
]

function Counts({ counts }: { counts: ClassCounts }) {
  return (
    <>
      <Typography.Paragraph>
        <Typography.Text strong>{fill('counts.notPlaced', { count: counts.unassigned })}</Typography.Text>{' '}
        <Link to="/registration/unassigned">{t('counts.unassignedLink')}</Link>
      </Typography.Paragraph>
      {counts.grades.map((g) => (
        <div key={g.gradeId} style={{ marginBottom: 16 }}>
          <Typography.Title level={5}>
            {g.name} <Typography.Text type="secondary">({g.count})</Typography.Text>
          </Typography.Title>
          <Table rowKey="classId" size="small" pagination={false} dataSource={g.classes} columns={classColumns} />
        </div>
      ))}
      {(counts.everyday?.length ?? 0) > 0 && (
        <div style={{ marginBottom: 16 }}>
          <Typography.Title level={5}>{t('counts.everyday')}</Typography.Title>
          <Table rowKey="classId" size="small" pagination={false} dataSource={counts.everyday} columns={classColumns} />
        </div>
      )}
      {counts.electives.length > 0 && (
        <div>
          <Typography.Title level={5}>{t('counts.electives')}</Typography.Title>
          <Table rowKey="classId" size="small" pagination={false} dataSource={counts.electives} columns={classColumns} />
        </div>
      )}
    </>
  )
}

function CountsLoader({ yearId }: { yearId: number }) {
  const { can } = useMe()
  const query = useClassCounts(yearId)
  return (
    <>
      {can('registration.assignments.auto') && <AutoAssign yearId={yearId} />}
      <QueryBoundary query={query}>{(counts) => <Counts counts={counts} />}</QueryBoundary>
    </>
  )
}

export function ClassCountsPage() {
  return (
    <>
      <Typography.Title level={3}>{t('counts.title')}</Typography.Title>
      <WithYear>{(yearId) => <CountsLoader yearId={yearId} />}</WithYear>
    </>
  )
}
