import { useQueryClient } from '@tanstack/react-query'
import { Button, Form, Input, Radio, Select, Space, Typography } from 'antd'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { apiJson } from '../../api/client'
import { t } from '../../i18n'
import { parseMoneyInput } from '../../lib/money'
import { NotFound } from '../NotFound'
import { FormError } from '../parent/fields'
import { useFormSubmit } from '../useFormSubmit'
import { MANUAL_KEY, MANUAL_TYPES, manualTransactionPath, type ManualTransaction } from './accounting'
import { pacificTodayIso } from '../admin/years'

interface Values {
  studentId: string
  transactionById: string
  transactionType: (typeof MANUAL_TYPES)[number]
  transactionDate: string
  paymentMethod: 'Check' | 'Cash'
  checkNumber?: string
  /** Dollars as typed; the field is named after the API property so 422 details land on it. */
  amountInCents: string
  note?: string
}

const idRules = [
  { required: true, whitespace: true, message: t('error.required') },
  { pattern: /^[1-9]\d{0,9}$/, message: t('error.INVALID') },
]

/** New manual transaction (textbook purchase, other payment or refund). Amounts are typed in dollars, sent as cents. */
export function ManualTransactionFormPage() {
  const [form] = Form.useForm<Values>()
  const navigate = useNavigate()
  const studentId = useSearchParams()[0].get('studentId') ?? undefined
  const qc = useQueryClient()
  const { busy, error, notFound, submit } = useFormSubmit(
    form,
    async (v) => {
      const body = {
        studentId: Number(v.studentId),
        transactionById: Number(v.transactionById),
        transactionType: v.transactionType,
        transactionDate: v.transactionDate,
        paymentMethod: v.paymentMethod,
        ...(v.checkNumber?.trim() ? { checkNumber: v.checkNumber.trim() } : {}),
        amountInCents: parseMoneyInput(v.amountInCents),
        ...(v.note?.trim() ? { note: v.note.trim() } : {}),
      }
      const created = await apiJson<ManualTransaction>('/accounting/manual-transactions', { method: 'POST', body: JSON.stringify(body) })
      await qc.invalidateQueries({ queryKey: MANUAL_KEY })
      await navigate(manualTransactionPath(created.id))
    },
  )
  if (notFound) return <NotFound />
  return (
    <>
      <Typography.Title level={3}>{t('manual.new')}</Typography.Title>
      <Form
        form={form}
        layout="vertical"
        initialValues={{ studentId, transactionType: MANUAL_TYPES[0], paymentMethod: 'Check', transactionDate: pacificTodayIso() }}
        onFinish={(v) => void submit(v)}
        disabled={busy}
        style={{ maxWidth: 420 }}
      >
        <FormError message={error} />
        <Form.Item name="studentId" label={t('manual.studentId')} rules={idRules}>
          <Input inputMode="numeric" autoComplete="off" />
        </Form.Item>
        <Form.Item name="transactionById" label={t('manual.paidById')} rules={idRules}>
          <Input inputMode="numeric" autoComplete="off" />
        </Form.Item>
        <Form.Item name="transactionType" label={t('manual.type')}>
          <Select options={MANUAL_TYPES.map((v) => ({ value: v, label: v }))} />
        </Form.Item>
        <Form.Item name="transactionDate" label={t('manual.date')} rules={[{ required: true, message: t('error.required') }]}>
          <Input type="date" />
        </Form.Item>
        <Form.Item name="paymentMethod" label={t('manual.method')}>
          <Radio.Group
            options={[
              { value: 'Check', label: t('inperson.check') },
              { value: 'Cash', label: t('inperson.cash') },
            ]}
          />
        </Form.Item>
        <Form.Item name="checkNumber" label={t('manual.checkNumber')}>
          <Input autoComplete="off" />
        </Form.Item>
        <Form.Item
          name="amountInCents"
          label={t('manual.amount')}
          rules={[
            { required: true, whitespace: true, message: t('error.required') },
            { validator: (_, value: string | undefined) => (!value || parseMoneyInput(value) !== null ? Promise.resolve() : Promise.reject(new Error(t('manual.amountInvalid')))) },
          ]}
        >
          <Input inputMode="decimal" autoComplete="off" />
        </Form.Item>
        <Form.Item name="note" label={t('manual.note')}>
          <Input.TextArea rows={2} />
        </Form.Item>
        <Space>
          <Button type="primary" htmlType="submit" loading={busy}>
            {t('common.save')}
          </Button>
          <Link to="/accounting/manual-transactions">{t('family.cancel')}</Link>
        </Space>
      </Form>
    </>
  )
}
