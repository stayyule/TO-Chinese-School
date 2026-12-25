import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Form, Input, Modal, Popconfirm, Radio, Space, Table, Typography } from 'antd'
import { useRef, useState } from 'react'
import { apiJson } from '../../api/client'
import { useMe } from '../../auth/useMe'
import { t } from '../../i18n'
import { formatCents } from '../../lib/money'
import { QueryBoundary } from '../QueryBoundary'
import { FormError } from '../parent/fields'
import { studentName } from '../parent/registration'
import { useFormSubmit } from '../useFormSubmit'
import { IN_PERSON_KEY, payerName, useInPerson, type PayerPayment } from './accounting'

interface Values {
  paymentMethod: 'Check' | 'Cash'
  checkNumber?: string
  note?: string
}

/** Opened for one request; mounted only while open so the form starts fresh every time. */
function RecordModal({ payment, onClose }: { payment: PayerPayment; onClose: () => void }) {
  const [form] = Form.useForm<Values>()
  const qc = useQueryClient()
  const { busy, error, submit } = useFormSubmit(
    form,
    (v) => {
      const body = { paymentMethod: v.paymentMethod, ...(v.checkNumber?.trim() ? { checkNumber: v.checkNumber.trim() } : {}), ...(v.note?.trim() ? { note: v.note.trim() } : {}) }
      return apiJson(`/accounting/in-person-payments/${payment.id}/record`, { method: 'POST', body: JSON.stringify(body) })
    },
    {
      onSuccess: async () => {
        await qc.invalidateQueries({ queryKey: IN_PERSON_KEY })
        onClose()
      },
    },
  )
  return (
    <Modal open title={t('inperson.record')} okText={t('inperson.recordConfirm')} onOk={() => form.submit()} onCancel={onClose} confirmLoading={busy}>
      <Form form={form} layout="vertical" initialValues={{ paymentMethod: 'Check' }} onFinish={(v) => void submit(v)} disabled={busy}>
        <FormError message={error} />
        <Typography.Paragraph>
          {payerName(payment)} · {formatCents(payment.grandTotal)}
        </Typography.Paragraph>
        <Form.Item name="paymentMethod" label={t('inperson.method')}>
          <Radio.Group
            options={[
              { value: 'Check', label: t('inperson.check') },
              { value: 'Cash', label: t('inperson.cash') },
            ]}
          />
        </Form.Item>
        <Form.Item name="checkNumber" label={t('inperson.checkNumber')}>
          <Input autoComplete="off" />
        </Form.Item>
        <Form.Item name="note" label={t('inperson.note')}>
          <Input.TextArea rows={2} />
        </Form.Item>
      </Form>
    </Modal>
  )
}

function Requests({ rows }: { rows: PayerPayment[] }) {
  const { can } = useMe()
  const qc = useQueryClient()
  const [recording, setRecording] = useState<PayerPayment | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inflight = useRef(false)
  const remove = async (id: number) => {
    if (inflight.current) return
    inflight.current = true
    setError(null)
    try {
      await apiJson(`/accounting/in-person-payments/${id}`, { method: 'DELETE' })
      await qc.invalidateQueries({ queryKey: IN_PERSON_KEY })
    } catch {
      setError(t('common.genericError'))
    } finally {
      inflight.current = false
    }
  }
  if (rows.length === 0) return <Typography.Paragraph>{t('inperson.empty')}</Typography.Paragraph>
  return (
    <>
      {error && <Alert type="error" showIcon title={error} role="alert" style={{ marginBottom: 16 }} />}
      <Table<PayerPayment>
        rowKey="id"
        pagination={false}
        dataSource={rows}
        columns={[
          { title: t('officer.payer'), render: (_: unknown, p) => payerName(p) },
          { title: t('reg.students'), render: (_: unknown, p) => p.students.map(studentName).join(', ') },
          { title: t('officer.amount'), render: (_: unknown, p) => formatCents(p.grandTotal) },
          {
            title: t('officer.actions'),
            render: (_: unknown, p) => (
              <Space>
                {can('payments.in_person.record') && <Button onClick={() => setRecording(p)}>{t('inperson.record')}</Button>}
                {can('payments.in_person.remove') && (
                  <Popconfirm title={t('inperson.removeConfirm')} onConfirm={() => void remove(p.id)}>
                    <Button danger>{t('inperson.remove')}</Button>
                  </Popconfirm>
                )}
              </Space>
            ),
          },
        ]}
      />
      {recording && <RecordModal payment={recording} onClose={() => setRecording(null)} />}
    </>
  )
}

/** Families that asked to pay at the office; the accounting officer records the cash or check. */
export function InPersonPaymentsPage() {
  const query = useInPerson()
  return (
    <>
      <Typography.Title level={3}>{t('inperson.title')}</Typography.Title>
      <QueryBoundary query={query}>{(rows) => <Requests rows={rows} />}</QueryBoundary>
    </>
  )
}
