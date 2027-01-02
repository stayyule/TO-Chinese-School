import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Descriptions, Popconfirm, Space, Typography } from 'antd'
import { useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { ApiError, apiJson } from '../../api/client'
import { useMe } from '../../auth/useMe'
import { t } from '../../i18n'
import { NotFound } from '../NotFound'
import { idParam } from '../parent/registration'
import { QueryBoundary } from '../QueryBoundary'
import { RefundTable } from './RefundTable'
import { OFFICE_KEY, statusKey, useRequest, type WithdrawRequest } from './withdrawals'

function Detail({ request }: { request: WithdrawRequest }) {
  const { can } = useMe()
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const inflight = useRef(false)
  const decide = async (action: 'approve' | 'decline') => {
    if (inflight.current) return
    inflight.current = true
    setError(null)
    try {
      await apiJson(`/withdrawals/requests/${request.id}/${action}`, { method: 'POST' })
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.genericError'))
    } finally {
      inflight.current = false
    }
    await qc.invalidateQueries({ queryKey: OFFICE_KEY })
  }
  const classes = request.students.map((s) => `${s.name}: ${[s.gradeName, s.className, s.electiveName].filter(Boolean).join(' · ')}`)
  return (
    <>
      <Descriptions
        column={1}
        items={[
          { key: 'status', label: t('withdraw.statusColumn'), children: t(statusKey(request.status)) },
          { key: 'date', label: t('officer.date'), children: request.createdAt },
          { key: 'year', label: t('officer.schoolYear'), children: request.schoolYearName },
          { key: 'by', label: t('withdraw.checkTo'), children: [request.requestByName, request.requestByAddress, request.requestByHomePhone].filter(Boolean).join(', ') },
          { key: 'classes', label: t('withdraw.classes'), children: classes.join('; ') },
          ...(request.statusByName ? [{ key: 'statusBy', label: t('withdraw.processedBy'), children: request.statusByName }] : []),
        ]}
      />
      <RefundTable refund={{ details: request.students, pva: request.pva, ccca: request.ccca, total: request.total }} />
      {error && <Alert type="error" showIcon title={error} role="alert" />}
      {request.status === 'P' && can('withdrawals.decide') && (
        <Space style={{ marginTop: 16 }}>
          <Popconfirm title={t('withdraw.approveConfirm')} onConfirm={() => void decide('approve')}>
            <Button type="primary">{t('withdraw.approve')}</Button>
          </Popconfirm>
          <Popconfirm title={t('withdraw.declineConfirm')} onConfirm={() => void decide('decline')}>
            <Button danger>{t('withdraw.decline')}</Button>
          </Popconfirm>
        </Space>
      )}
    </>
  )
}

function Loader({ id }: { id: number }) {
  const query = useRequest(id)
  return <QueryBoundary query={query}>{(request) => <Detail request={request} />}</QueryBoundary>
}

export function WithdrawalPage() {
  const id = idParam(useParams().requestId)
  if (id === null) return <NotFound />
  return (
    <>
      <Typography.Title level={3}>{t('withdraw.request')}</Typography.Title>
      <Loader id={id} />
    </>
  )
}
