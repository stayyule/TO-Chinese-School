import { Select, Space, Typography } from 'antd'
import { useState, type ReactNode } from 'react'
import { t } from '../../i18n'
import { QueryBoundary } from '../QueryBoundary'
import { currentAndNextYear, pacificTodayIso, useSchoolYears } from '../admin/years'

/**
 * Staff pages that work on one school year: a year picker (default: the current year, else the first listed) and the
 * page body for the chosen year. Needs `school_years.read` (Registration and Accounting officers hold it).
 */
export function WithYear({ children }: { children: (schoolYearId: number) => ReactNode }) {
  const years = useSchoolYears()
  const [chosen, setChosen] = useState<number | null>(null)
  return (
    <QueryBoundary query={years}>
      {(list) => {
        const fallback = currentAndNextYear(list, pacificTodayIso()).current ?? list[0] ?? null
        const yearId = chosen ?? fallback?.id ?? null
        if (yearId === null) return <Typography.Paragraph>{t('officer.noYear')}</Typography.Paragraph>
        return (
          <Space orientation="vertical" size="middle" style={{ display: 'flex' }}>
            <Select
              aria-label={t('officer.schoolYear')}
              value={yearId}
              onChange={setChosen}
              options={list.map((y) => ({ value: y.id, label: y.name ?? String(y.id) }))}
              style={{ minWidth: 200 }}
            />
            {children(yearId)}
          </Space>
        )
      }}
    </QueryBoundary>
  )
}
