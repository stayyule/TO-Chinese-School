import { Select, Space, Table, Typography } from 'antd'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { t } from '../../i18n'
import { formatCents } from '../../lib/money'
import { QueryBoundary } from '../QueryBoundary'
import { statusKey, useRequests, useWithdrawYears, withdrawalPath, type WithdrawRequest } from './withdrawals'

function Requests({ yearId }: { yearId: number }) {
  const query = useRequests(yearId)
  return (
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
              { title: t('withdraw.requestedBy'), dataIndex: 'requestByName' },
              { title: t('reg.students'), render: (_: unknown, r) => r.students.map((s) => s.name).join(', ') },
              { title: t('withdraw.total'), dataIndex: 'total', render: formatCents },
              { title: t('withdraw.statusColumn'), render: (_: unknown, r) => t(statusKey(r.status)) },
              { title: '', render: (_: unknown, r) => <Link to={withdrawalPath(r.id)}>{t('reg.viewReceipt')}</Link> },
            ]}
          />
        )
      }
    </QueryBoundary>
  )
}

export function WithdrawalsPage() {
  const years = useWithdrawYears('requests')
  const [chosen, setChosen] = useState<number | null>(null)
  return (
    <>
      <Typography.Title level={3}>{t('withdraw.requests')}</Typography.Title>
      <QueryBoundary query={years}>
        {(list) => {
          const yearId = chosen ?? list[0]?.id
          if (yearId === undefined) return <Typography.Paragraph>{t('officer.noYear')}</Typography.Paragraph>
          return (
            <Space orientation="vertical" size="middle" style={{ display: 'flex' }}>
              <Select
                aria-label={t('officer.schoolYear')}
                value={yearId}
                onChange={setChosen}
                options={list.map((y) => ({ value: y.id, label: y.name ?? String(y.id) }))}
                style={{ minWidth: 200 }}
              />
              <Requests yearId={yearId} />
            </Space>
          )
        }}
      </QueryBoundary>
    </>
  )
}
