import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Select, Typography } from 'antd'
import { useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { apiJson } from '../../api/client'
import { t } from '../../i18n'
import { NotFound } from '../NotFound'
import { QueryBoundary } from '../QueryBoundary'
import { FormError } from '../parent/fields'
import { idParam } from '../parent/registration'
import { fill } from '../public/shared'
import { useFormSubmit } from '../useFormSubmit'
import { countsKey, unassignedKey, useClassCounts, type AdjustedAssignment, type ClassCounts } from './officer'
import { WithYear } from './officerYear'

interface Values {
  gradeId?: number
  schoolClassId?: number | null
  electiveClassId?: number | null
}
/** Select value for "no grade": the year's assignment is removed. */
const NO_GRADE = 0
type Notice = { type: 'success' | 'warning'; text: string }

function AssignmentForm({ yearId, studentId, counts, initialGrade }: { yearId: number; studentId: number; counts: ClassCounts; initialGrade: number | undefined }) {
  const [form] = Form.useForm<Values>()
  const qc = useQueryClient()
  const [notice, setNotice] = useState<Notice | null>(null)
  const grade = Form.useWatch('gradeId', form)
  // An elective the officer never touched is not sent, so a paid elective is not wiped by choosing only a class.
  const electiveTouched = useRef(false)
  const classes = grade === NO_GRADE ? [] : [...(counts.grades.find((g) => g.gradeId === grade)?.classes ?? []), ...(counts.everyday ?? [])]

  const { busy, error, notFound, submit } = useFormSubmit(
    form,
    async (v) => {
      const r = await apiJson<AdjustedAssignment>(`/registration-office/students/${studentId}/assignment`, {
        method: 'PUT',
        body: JSON.stringify(
          v.gradeId === NO_GRADE
            ? { schoolYearId: yearId, gradeId: null }
            : { schoolYearId: yearId, gradeId: v.gradeId, schoolClassId: v.schoolClassId ?? null, ...(electiveTouched.current ? { electiveClassId: v.electiveClassId ?? null } : {}) },
        ),
      })
      setNotice(r.warning === 'OVER_CAPACITY' ? { type: 'warning', text: t('assign.savedOver') } : { type: 'success', text: t('assign.saved') })
      await Promise.all([qc.invalidateQueries({ queryKey: countsKey(yearId) }), qc.invalidateQueries({ queryKey: unassignedKey(yearId) })])
    },
    { messages: { VALIDATION_ERROR: 'assign.rejected' } },
  )
  if (notFound) return <NotFound />

  return (
    <Form
      form={form}
      layout="vertical"
      initialValues={{ gradeId: counts.grades.some((g) => g.gradeId === initialGrade) ? initialGrade : undefined }}
      onValuesChange={(changed) => {
        if ('electiveClassId' in changed) electiveTouched.current = true
      }}
      onFinish={(v) => {
        setNotice(null)
        void submit(v)
      }}
      disabled={busy}
      style={{ maxWidth: 420 }}
    >
      <FormError message={error} />
      {notice && <Alert type={notice.type} showIcon title={notice.text} role="status" style={{ marginBottom: 16 }} />}
      <Form.Item name="gradeId" label={t('assign.grade')} rules={[{ required: true, message: t('error.required') }]}>
        <Select
          options={[...counts.grades.map((g) => ({ value: g.gradeId, label: g.name })), { value: NO_GRADE, label: t('assign.noGrade') }]}
          onChange={() => form.setFieldValue('schoolClassId', undefined)}
        />
      </Form.Item>
      <Form.Item name="schoolClassId" label={t('assign.class')}>
        <Select allowClear options={classes.map((c) => ({ value: c.classId, label: c.name }))} />
      </Form.Item>
      <Form.Item name="electiveClassId" label={t('assign.elective')}>
        <Select allowClear options={counts.electives.map((c) => ({ value: c.classId, label: c.name }))} />
      </Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>
        {t('common.save')}
      </Button>
    </Form>
  )
}

function Loader({ yearId, studentId, initialGrade }: { yearId: number; studentId: number; initialGrade: number | undefined }) {
  const query = useClassCounts(yearId)
  return <QueryBoundary query={query}>{(counts) => <AssignmentForm yearId={yearId} studentId={studentId} counts={counts} initialGrade={initialGrade} />}</QueryBoundary>
}

/** The registration officer places one student (grade, class, elective); a full class is allowed with a warning. */
export function AssignmentPage() {
  const studentId = idParam(useParams().studentId)
  const [search] = useSearchParams()
  if (studentId === null) return <NotFound />
  const gradeParam = Number(search.get('gradeId'))
  const name = search.get('name') ?? fill('assign.studentFallback', { id: studentId })
  return (
    <>
      <Typography.Title level={3}>{t('assign.title')}</Typography.Title>
      <Typography.Paragraph strong>{name}</Typography.Paragraph>
      <Link to="/registration/unassigned">{t('unassigned.title')}</Link>
      <div style={{ marginTop: 16 }}>
        <WithYear>{(yearId) => <Loader yearId={yearId} studentId={studentId} initialGrade={Number.isInteger(gradeParam) && gradeParam > 0 ? gradeParam : undefined} />}</WithYear>
      </div>
    </>
  )
}
