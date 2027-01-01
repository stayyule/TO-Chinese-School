import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Select, Space, Table, Typography } from 'antd'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError, apiJson } from '../../api/client'
import { useMe } from '../../auth/useMe'
import { t } from '../../i18n'
import { NotFound } from '../NotFound'
import { QueryBoundary } from '../QueryBoundary'
import { idParam } from '../parent/registration'
import { classPath, useInstruction, type ClassStudent, type ClassStudents, type RoomParent } from './instruction'

/** Hidden when the server says this class's room parent is not the caller's to change. */
function RoomParentCard({ classId }: { classId: number }) {
  const path = `/classes/${String(classId)}/room-parent`
  const query = useInstruction<RoomParent>(path)
  const qc = useQueryClient()
  const [choice, setChoice] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  if (query.isPending || query.isError) return null

  const change = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await apiJson(`/instruction${path}`, { method: 'PUT', body: JSON.stringify({ personId: choice }) })
      setChoice(undefined)
      await qc.invalidateQueries({ queryKey: ['instruction'] })
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title={t('teach.roomParent')} size="small" style={{ marginBottom: 16, maxWidth: 560 }}>
      {failed && <Alert type="error" showIcon title={t('common.loadFailed')} />}
      <Typography.Paragraph>{query.data.current?.name ?? t('teach.noRoomParent')}</Typography.Paragraph>
      <Space>
        <Select
          aria-label={t('teach.newRoomParent')}
          placeholder={t('teach.newRoomParent')}
          style={{ width: 280 }}
          value={choice}
          onChange={setChoice}
          options={query.data.candidates.map((c) => ({ value: c.personId, label: c.name }))}
        />
        <Button onClick={() => void change()} disabled={choice === undefined} loading={busy}>
          {t('teach.change')}
        </Button>
      </Space>
    </Card>
  )
}

const birth = (s: ClassStudent) => (s.birthYear ? `${String(s.birthYear)}${s.birthMonth ? `-${String(s.birthMonth).padStart(2, '0')}` : ''}` : '')

function Roster({ classId }: { classId: number }) {
  const { can } = useMe()
  const query = useInstruction<ClassStudents>(`/classes/${String(classId)}/students`)
  return (
    <QueryBoundary query={query}>
      {(c) => (
        <>
          <Typography.Title level={3}>
            {c.name} {c.schoolYearName}
          </Typography.Title>
          <Typography.Paragraph>
            {t('teach.teacher')}: {c.teachers.join(', ')} · {t('office.location')}: {c.location} · {t('teach.count')}: {c.students.length}
          </Typography.Paragraph>
          {!c.elective && can('instruction.classes.read_own') && (
            <Typography.Paragraph>
              <Link to={`${classPath(c.id)}/final-marks`}>{t('teach.finalMarks')}</Link>
            </Typography.Paragraph>
          )}
          {can('instruction.room_parent.edit') && <RoomParentCard classId={c.id} />}
          <Table<ClassStudent>
            rowKey="studentId"
            size="small"
            pagination={false}
            scroll={{ x: true }}
            dataSource={c.students}
            columns={[
              { title: '學生', dataIndex: 'chineseName' },
              ...(c.elective ? [{ title: '班級', dataIndex: 'homeroom' }] : []),
              { title: 'Last Name', dataIndex: 'lastName' },
              { title: 'First Name', dataIndex: 'firstName' },
              { title: '生年月', render: (_: unknown, s) => birth(s) },
              { title: '性别', dataIndex: 'gender' },
              { title: '父母', render: (_: unknown, s) => s.parents.join(', ') },
              { title: 'Email', dataIndex: 'email' },
              { title: '電話', dataIndex: 'phone' },
            ]}
          />
        </>
      )}
    </QueryBoundary>
  )
}

export function ClassPage() {
  const id = idParam(useParams().classId)
  if (id === null) return <NotFound />
  return <Roster classId={id} />
}
