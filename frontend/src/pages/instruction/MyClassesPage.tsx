import { List, Typography } from 'antd'
import { Link } from 'react-router-dom'
import { useMe } from '../../auth/useMe'
import { t } from '../../i18n'
import { QueryBoundary } from '../QueryBoundary'
import { classPath, useInstruction, type ClassRef } from './instruction'

export function MyClassesPage() {
  const { can } = useMe()
  const query = useInstruction<ClassRef[]>('/my-classes')
  return (
    <>
      <Typography.Title level={3}>{t('teach.myClasses')}</Typography.Title>
      <QueryBoundary query={query}>
        {(classes) =>
          classes.length === 0 ? (
            <Typography.Paragraph type="secondary">{t('teach.noClasses')}</Typography.Paragraph>
          ) : (
            <List
              bordered
              style={{ maxWidth: 560 }}
              dataSource={classes}
              renderItem={(c) => (
                <List.Item key={c.id} extra={c.location}>
                  <Link to={classPath(c.id)}>{c.name}</Link>
                </List.Item>
              )}
            />
          )
        }
      </QueryBoundary>
      {can('instruction.marks.manage') && <Link to="/instruction/previous-marks">{t('teach.previous')}</Link>}
    </>
  )
}
