import { useQuery } from '@tanstack/react-query'
import { Table, Typography } from 'antd'
import { apiJson } from '../../api/client'
import { t } from '../../i18n'
import { formatCents } from '../../lib/money'
import { QueryBoundary } from '../QueryBoundary'
import { WithYear } from '../registration/officerYear'
import type { ChargesCollected } from './accounting'

function Sums({ yearId }: { yearId: number }) {
  const query = useQuery({
    queryKey: ['accounting', 'charges-collected', yearId],
    queryFn: () => apiJson<ChargesCollected>(`/accounting/reports/charges-collected?schoolYearId=${yearId}`),
  })
  return (
    <QueryBoundary query={query}>
      {(c) => (
        <Table
          rowKey="label"
          pagination={false}
          showHeader={false}
          style={{ maxWidth: 420 }}
          dataSource={[
            { label: t('report.registrationFee'), cents: c.registrationFee },
            { label: t('report.tuition'), cents: c.tuition },
            { label: t('report.electiveClassFee'), cents: c.electiveClassFee },
            { label: t('report.bookCharge'), cents: c.bookCharge },
            { label: t('report.pvaDue'), cents: c.pvaDue },
            { label: t('report.cccaDue'), cents: c.cccaDue },
          ]}
          columns={[
            { dataIndex: 'label' },
            { dataIndex: 'cents', align: 'right', render: formatCents },
          ]}
        />
      )}
    </QueryBoundary>
  )
}

/** What registration payments collected, by charge type, for one school year (manual transactions are not included). */
export function ChargesCollectedPage() {
  return (
    <>
      <Typography.Title level={3}>{t('report.chargesCollected')}</Typography.Title>
      <WithYear>{(yearId) => <Sums yearId={yearId} />}</WithYear>
    </>
  )
}
