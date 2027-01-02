import { InputNumber, List, Select, Space, Typography } from 'antd'
import { useState } from 'react'
import { API_BASE } from '../../api/client'
import { useMe } from '../../auth/useMe'
import { t, type MessageKey } from '../../i18n'
import { Forbidden } from '../Forbidden'
import { useSchoolYearNames } from '../admin/years'
import { DOWNLOADS, type Download } from './catalog'

const AGE_FIELDS: Array<[string, MessageKey, number, number]> = [
  ['fromYear', 'dl.fromYear', 1900, 2200],
  ['fromMonth', 'dl.fromMonth', 1, 12],
  ['toYear', 'dl.toYear', 1900, 2200],
  ['toMonth', 'dl.toMonth', 1, 12],
]

type Range = Record<string, number | null>

/** The download address, or null while a required birth range is incomplete. */
function href(d: Download, yearId: number | undefined, range: Range): string | null {
  const params = new URLSearchParams()
  if (d.year && yearId !== undefined) params.set('schoolYearId', String(yearId))
  if (d.age) {
    for (const [name] of AGE_FIELDS) {
      const value = range[name]
      if (!value) return null
      params.set(name, String(value))
    }
  }
  const query = params.toString()
  return `${API_BASE}${d.path}${query ? `?${query}` : ''}`
}

function Years({ value, onChange }: { value: number | undefined; onChange: (id: number | undefined) => void }) {
  const years = useSchoolYearNames()
  return (
    <Select
      aria-label={t('dl.schoolYear')}
      placeholder={t('dl.currentYear')}
      allowClear
      style={{ width: 240 }}
      value={value}
      onChange={onChange}
      options={(years.data ?? []).map((y) => ({ value: y.id, label: y.name }))}
    />
  )
}

/** Every PDF form and CSV list the user's office may download. */
export function DownloadsPage() {
  const { can } = useMe()
  const [yearId, setYearId] = useState<number>()
  const [range, setRange] = useState<Range>({})
  const mine = DOWNLOADS.filter((d) => can(d.permission))
  if (mine.length === 0) return <Forbidden />
  return (
    <>
      <Typography.Title level={3}>{t('nav.downloads')}</Typography.Title>
      <Space wrap style={{ marginBottom: 16 }}>
        {mine.some((d) => d.year) && <Years value={yearId} onChange={setYearId} />}
        {mine.some((d) => d.age) &&
          AGE_FIELDS.map(([name, label, min, max]) => (
            <InputNumber
              key={name}
              aria-label={t(label)}
              placeholder={t(label)}
              min={min}
              max={max}
              precision={0}
              style={{ width: 160 }}
              value={range[name]}
              onChange={(v) => setRange((r) => ({ ...r, [name]: v }))}
            />
          ))}
      </Space>
      <List
        bordered
        style={{ maxWidth: 560 }}
        dataSource={mine}
        renderItem={(d) => {
          const url = href(d, yearId, range)
          const label = `${t(d.key)} (${d.path.startsWith('/documents') ? 'PDF' : 'CSV'})`
          return (
            <List.Item key={d.path}>
              {url ? (
                <a href={url} download>
                  {label}
                </a>
              ) : (
                <Typography.Text type="secondary">{label}</Typography.Text>
              )}
            </List.Item>
          )
        }}
      />
    </>
  )
}
