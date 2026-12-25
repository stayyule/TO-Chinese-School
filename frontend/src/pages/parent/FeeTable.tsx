import { Descriptions, Table } from 'antd'
import { formatCents } from '../../lib/money'
import { t } from '../../i18n'
import { studentName, type Payment, type PaymentStudent } from './registration'

/** Fee lines per student and the amounts due, exactly as the server computed them. */
export function FeeTable({ payment }: { payment: Payment }) {
  return (
    <>
      <Table<PaymentStudent>
        rowKey="studentId"
        pagination={false}
        dataSource={payment.students}
        columns={[
          { title: t('reg.students'), render: (_: unknown, s) => studentName(s) },
          { title: t('reg.registrationFee'), dataIndex: 'registrationFee', render: formatCents },
          { title: t('reg.tuition'), dataIndex: 'tuition', render: formatCents },
          { title: t('reg.bookCharge'), dataIndex: 'bookCharge', render: formatCents },
          { title: t('reg.electiveFee'), dataIndex: 'electiveClassFee', render: formatCents },
          { title: t('reg.total'), dataIndex: 'total', render: formatCents },
        ]}
      />
      <Descriptions column={1} size="small" style={{ marginTop: 16 }}>
        <Descriptions.Item label={t('reg.pvaDue')}>{formatCents(payment.pvaDue)}</Descriptions.Item>
        <Descriptions.Item label={t('reg.cccaDue')}>{formatCents(payment.cccaDue)}</Descriptions.Item>
        <Descriptions.Item label={t('reg.grandTotal')}>
          <strong>{formatCents(payment.grandTotal)}</strong>
        </Descriptions.Item>
      </Descriptions>
    </>
  )
}
