import { Table, Typography } from 'antd'
import { t } from '../../i18n'
import { formatCents } from '../../lib/money'
import type { RefundPreview } from './withdrawals'

/** Per-student refund amounts, the membership dues returned and the total. */
export function RefundTable({ refund }: { refund: RefundPreview }) {
  type Row = RefundPreview['details'][number]
  return (
    <>
      <Table<Row>
        rowKey="studentId"
        pagination={false}
        dataSource={refund.details}
        columns={[
          { title: t('officer.student'), dataIndex: 'name' },
          { title: t('withdraw.scope'), render: (_: unknown, r) => t(r.electiveOnly ? 'withdraw.electiveOnly' : 'withdraw.full') },
          { title: t('withdraw.tuition'), dataIndex: 'tuition', render: formatCents },
          { title: t('withdraw.book'), dataIndex: 'bookCharge', render: formatCents },
          { title: t('withdraw.electiveFee'), dataIndex: 'electiveClassFee', render: formatCents },
          { title: t('withdraw.studentTotal'), dataIndex: 'total', render: formatCents },
        ]}
      />
      {refund.pva > 0 && <Typography.Paragraph>{`${t('withdraw.pva')}: ${formatCents(refund.pva)}`}</Typography.Paragraph>}
      {refund.ccca > 0 && <Typography.Paragraph>{`${t('withdraw.ccca')}: ${formatCents(refund.ccca)}`}</Typography.Paragraph>}
      <Typography.Paragraph strong>
        {t('withdraw.total')}: <span>{formatCents(refund.total)}</span>
      </Typography.Paragraph>
    </>
  )
}
