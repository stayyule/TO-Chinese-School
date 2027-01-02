import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Form, Input, Popconfirm, Select, Space, Table, Typography } from 'antd'
import { useRef, useState } from 'react'
import { ApiError, apiJson } from '../../api/client'
import { t } from '../../i18n'
import { formatCents } from '../../lib/money'
import { QueryBoundary } from '../QueryBoundary'
import { RefundTable } from '../withdrawals/RefundTable'
import {
  SELF_KEY,
  statusKey,
  useMyRequests,
  useWithdrawOptions,
  useWithdrawYears,
  type RefundPreview,
  type WithdrawOptions,
  type WithdrawRequest,
} from '../withdrawals/withdrawals'

interface Item {
  studentId: number
  electiveOnly: boolean
}
type Contact = WithdrawOptions['contact']

const message = (e: unknown) => (e instanceof ApiError ? e.message : t('common.genericError'))

function RequestForm({ yearId, options }: { yearId: number; options: WithdrawOptions }) {
  const qc = useQueryClient()
  const [items, setItems] = useState<Item[]>([])
  const [refund, setRefund] = useState<RefundPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const inflight = useRef(false)

  const run = async (action: () => Promise<void>) => {
    if (inflight.current) return
    inflight.current = true
    setError(null)
    try {
      await action()
    } catch (e) {
      setError(message(e))
      if (e instanceof ApiError && e.code === 'AMOUNT_CHANGED') setRefund(e.details as RefundPreview)
    } finally {
      inflight.current = false
    }
  }
  // Any change to the selection makes the shown amounts stale.
  const select = (next: Item[]) => {
    setItems(next)
    setRefund(null)
    setDone(false)
    setError(null)
  }
  const preview = () =>
    run(async () => {
      setRefund(await apiJson<RefundPreview>('/withdrawals/self/preview', { method: 'POST', body: JSON.stringify({ schoolYearId: yearId, items }) }))
    })
  const submit = (contact: Contact) =>
    run(async () => {
      await apiJson('/withdrawals/self/requests', {
        method: 'POST',
        body: JSON.stringify({ schoolYearId: yearId, items, expectedTotalInCents: refund?.total, ...contact }),
      })
      setItems([])
      setRefund(null)
      setDone(true)
      await qc.invalidateQueries({ queryKey: SELF_KEY })
    })

  return (
    <Space orientation="vertical" size="middle" style={{ display: 'flex' }}>
      {done && <Alert type="success" showIcon title={t('withdraw.submitted')} />}
      {error && <Alert type="error" showIcon title={error} role="alert" />}
      {options.students.length === 0 && <Typography.Paragraph>{t('withdraw.nobody')}</Typography.Paragraph>}
      {options.students.map((s) => {
        const chosen = items.find((i) => i.studentId === s.studentId)
        const detail = [s.gradeName, s.className, s.electiveName].filter(Boolean).join(' · ')
        return (
          <Space key={s.studentId} wrap>
            <Checkbox
              checked={!!chosen}
              onChange={(e) => select(e.target.checked ? [...items, { studentId: s.studentId, electiveOnly: false }] : items.filter((i) => i.studentId !== s.studentId))}
            >
              {detail ? `${s.name} (${detail})` : s.name}
            </Checkbox>
            {s.canWithdrawElectiveOnly && chosen && (
              <Checkbox
                checked={chosen.electiveOnly}
                onChange={(e) => select(items.map((i) => (i.studentId === s.studentId ? { ...i, electiveOnly: e.target.checked } : i)))}
              >
                {t('withdraw.electiveOnly')}
              </Checkbox>
            )}
          </Space>
        )
      })}
      {options.students.length > 0 && (
        <div>
          <Button onClick={() => void preview()} disabled={items.length === 0}>
            {t('withdraw.calculate')}
          </Button>
        </div>
      )}
      {refund && (
        <>
          <RefundTable refund={refund} />
          <Typography.Title level={5}>{t('withdraw.checkTo')}</Typography.Title>
          <Form<Contact> layout="vertical" initialValues={options.contact} onFinish={(v) => void submit(v)} style={{ maxWidth: 480 }}>
            <Form.Item name="name" label={t('officer.name')} rules={[{ required: true, message: t('error.required') }]}>
              <Input />
            </Form.Item>
            <Form.Item name="address" label={t('withdraw.address')} rules={[{ required: true, message: t('error.required') }]}>
              <Input />
            </Form.Item>
            <Form.Item name="phone" label={t('withdraw.phone')} rules={[{ required: true, message: t('error.required') }]}>
              <Input />
            </Form.Item>
            <Button type="primary" htmlType="submit">
              {t('withdraw.submit')}
            </Button>
          </Form>
        </>
      )}
    </Space>
  )
}

function NewRequest() {
  const years = useWithdrawYears('self')
  const [chosen, setChosen] = useState<number | null>(null)
  return (
    <QueryBoundary query={years}>
      {(list) => {
        const yearId = chosen ?? list[0]?.id
        if (yearId === undefined) return <Typography.Paragraph>{t('withdraw.closed')}</Typography.Paragraph>
        return (
          <Space orientation="vertical" size="middle" style={{ display: 'flex' }}>
            <Select
              aria-label={t('officer.schoolYear')}
              value={yearId}
              onChange={setChosen}
              options={list.map((y) => ({ value: y.id, label: y.name ?? String(y.id) }))}
              style={{ minWidth: 200 }}
            />
            <Options key={yearId} yearId={yearId} />
          </Space>
        )
      }}
    </QueryBoundary>
  )
}

function Options({ yearId }: { yearId: number }) {
  const query = useWithdrawOptions(yearId)
  return <QueryBoundary query={query}>{(options) => <RequestForm yearId={yearId} options={options} />}</QueryBoundary>
}

function MyRequests() {
  const qc = useQueryClient()
  const query = useMyRequests()
  const [error, setError] = useState<string | null>(null)
  const cancel = async (id: number) => {
    setError(null)
    try {
      await apiJson(`/withdrawals/self/requests/${id}/cancel`, { method: 'POST' })
    } catch (e) {
      setError(message(e))
    }
    await qc.invalidateQueries({ queryKey: SELF_KEY })
  }
  return (
    <>
      <Typography.Title level={4}>{t('withdraw.mine')}</Typography.Title>
      {error && <Alert type="error" showIcon title={error} role="alert" />}
      <QueryBoundary query={query}>
        {(rows) =>
          rows.length === 0 ? (
            <Typography.Paragraph>{t('withdraw.none')}</Typography.Paragraph>
          ) : (
            <Table<WithdrawRequest>
              rowKey="id"
              pagination={false}
              dataSource={rows}
              columns={[
                { title: t('officer.date'), dataIndex: 'createdAt' },
                { title: t('officer.schoolYear'), dataIndex: 'schoolYearName' },
                { title: t('reg.students'), render: (_: unknown, r) => r.students.map((s) => s.name).join(', ') },
                { title: t('withdraw.total'), dataIndex: 'total', render: formatCents },
                { title: t('withdraw.statusColumn'), render: (_: unknown, r) => t(statusKey(r.status)) },
                {
                  title: t('officer.actions'),
                  render: (_: unknown, r) =>
                    r.status === 'P' && (
                      <Popconfirm title={t('withdraw.cancelConfirm')} onConfirm={() => void cancel(r.id)}>
                        <Button danger>{t('withdraw.cancel')}</Button>
                      </Popconfirm>
                    ),
                },
              ]}
            />
          )
        }
      </QueryBoundary>
    </>
  )
}

export function WithdrawPage() {
  return (
    <>
      <Typography.Title level={3}>{t('withdraw.title')}</Typography.Title>
      <NewRequest />
      <MyRequests />
    </>
  )
}
