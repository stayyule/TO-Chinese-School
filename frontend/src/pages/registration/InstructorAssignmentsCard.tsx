import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Card, Form, Input, Popconfirm, Select, Space, Table } from 'antd'
import { useState } from 'react'
import { ApiError, apiJson } from '../../api/client'
import { useMe } from '../../auth/useMe'
import { t } from '../../i18n'
import { FormActions, FormError } from '../parent/fields'
import { QueryBoundary } from '../QueryBoundary'
import { useFormSubmit } from '../useFormSubmit'

interface Assignment {
  id: number
  schoolYearId: number | null
  schoolYearName: string | null
  schoolClassId: number | null
  className: string | null
  role: string | null
  startDate: string | null
  endDate: string | null
  editable: boolean
}
interface Year {
  id: number
  name: string | null
  startDate: string | null
  endDate: string | null
  classes: { id: number; name: string }[]
}
interface Data {
  assignments: Assignment[]
  years: Year[]
}
interface Values {
  schoolYearId: number
  schoolClassId: number
  role: string
  startDate: string
  endDate: string
}

const ROLES = ['Primary Instructor', 'Secondary Instructor', 'Room Parent', 'Teaching Assistant']
const required = [{ required: true, message: t('error.required') }]

function AssignmentForm({ years, editing, save, onClose }: { years: Year[]; editing: Assignment | null; save: (v: Values) => Promise<void>; onClose: () => void }) {
  const [form] = Form.useForm<Values>()
  const yearId = Form.useWatch('schoolYearId', form)
  const { busy, error, submit } = useFormSubmit(form, save, { messages: { OVERLAP: 'instructor.overlap', VALIDATION_ERROR: 'instructor.rejected' }, onSuccess: onClose })
  const first = years.find((y) => y.id === editing?.schoolYearId) ?? years[0]
  const initial: Partial<Values> = {
    schoolYearId: first?.id,
    schoolClassId: editing?.schoolClassId ?? undefined,
    role: editing?.role ?? ROLES[0],
    startDate: editing?.startDate ?? first?.startDate ?? '',
    endDate: editing?.endDate ?? first?.endDate ?? '',
  }
  return (
    <Card size="small" title={editing ? t('instructor.edit') : t('instructor.add')} style={{ marginBottom: 16, maxWidth: 520 }}>
      <FormError message={error} />
      <Form form={form} layout="vertical" initialValues={initial} onFinish={(v) => void submit(v)} disabled={busy}>
        <Form.Item name="schoolYearId" label={t('officer.schoolYear')} rules={required}>
          <Select
            options={years.map((y) => ({ value: y.id, label: y.name ?? String(y.id) }))}
            onChange={(id: number) => {
              const y = years.find((x) => x.id === id)
              form.setFieldsValue({ schoolClassId: undefined, startDate: y?.startDate ?? '', endDate: y?.endDate ?? '' })
            }}
          />
        </Form.Item>
        <Form.Item name="schoolClassId" label={t('assign.class')} rules={required}>
          <Select options={(years.find((y) => y.id === yearId)?.classes ?? []).map((c) => ({ value: c.id, label: c.name }))} />
        </Form.Item>
        <Form.Item name="role" label={t('instructor.role')} rules={required}>
          <Select options={ROLES.map((r) => ({ value: r, label: r }))} />
        </Form.Item>
        <Form.Item name="startDate" label={t('instructor.start')} rules={required}>
          <Input type="date" />
        </Form.Item>
        <Form.Item name="endDate" label={t('instructor.end')} rules={required}>
          <Input type="date" />
        </Form.Item>
        <FormActions busy={busy} cancelTo={onClose} />
      </Form>
    </Card>
  )
}

function Assignments({ personId, data }: { personId: number; data: Data }) {
  const { can } = useMe()
  const qc = useQueryClient()
  const [editing, setEditing] = useState<Assignment | 'new' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const edit = can('instructor_assignments.edit')
  const refresh = (next: Data) => qc.setQueryData(['instructor-assignments', personId], next)

  const save = async (values: Values) => {
    const existing = editing !== 'new' ? editing : null
    const path = existing ? `/instructor-assignments/${existing.id}` : `/people/${personId}/instructor-assignments`
    refresh(await apiJson<Data>(path, { method: existing ? 'PATCH' : 'POST', body: JSON.stringify(values) }))
  }
  const remove = async (id: number) => {
    setError(null)
    try {
      refresh(await apiJson<Data>(`/instructor-assignments/${id}`, { method: 'DELETE' }))
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.genericError'))
    }
  }

  return (
    <>
      {error && <Alert type="error" showIcon title={error} role="alert" style={{ marginBottom: 12 }} />}
      {editing && <AssignmentForm key={editing === 'new' ? 'new' : editing.id} years={data.years} editing={editing === 'new' ? null : editing} save={save} onClose={() => setEditing(null)} />}
      <Table<Assignment>
        rowKey="id"
        size="small"
        pagination={false}
        dataSource={data.assignments}
        columns={[
          { title: t('officer.schoolYear'), dataIndex: 'schoolYearName' },
          { title: t('assign.class'), dataIndex: 'className' },
          { title: t('instructor.role'), dataIndex: 'role' },
          { title: t('instructor.start'), dataIndex: 'startDate' },
          { title: t('instructor.end'), dataIndex: 'endDate' },
          {
            title: '',
            render: (_: unknown, a) =>
              edit &&
              a.editable && (
                <Space>
                  <Button size="small" onClick={() => setEditing(a)}>
                    {t('common.edit')}
                  </Button>
                  <Popconfirm title={t('instructor.deleteConfirm')} onConfirm={() => void remove(a.id)}>
                    <Button size="small" danger>
                      {t('instructor.delete')}
                    </Button>
                  </Popconfirm>
                </Space>
              ),
          },
        ]}
      />
      {edit && !editing && data.years.length > 0 && (
        <Button style={{ marginTop: 12 }} onClick={() => setEditing('new')}>
          {t('instructor.add')}
        </Button>
      )}
    </>
  )
}

export function InstructorAssignmentsCard({ personId }: { personId: number }) {
  const query = useQuery({ queryKey: ['instructor-assignments', personId], queryFn: () => apiJson<Data>(`/people/${personId}/instructor-assignments`) })
  return (
    <Card title={t('instructor.title')} style={{ marginTop: 16 }}>
      <QueryBoundary query={query}>{(data) => <Assignments personId={personId} data={data} />}</QueryBoundary>
    </Card>
  )
}
