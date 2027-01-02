import { Radio, Space, Typography } from 'antd'
import { t } from '../../i18n'

import { FAKE_TOKENS } from './fakeTokens'

export function FakeCardForm({ token, onChange }: { token: string; onChange: (token: string) => void }) {
  return (
    <div>
      <Typography.Text strong>{t('reg.card')}</Typography.Text>
      <Radio.Group aria-label={t('reg.card')} value={token} onChange={(e) => onChange(String(e.target.value))} style={{ display: 'block', marginTop: 8 }}>
        <Space orientation="vertical">
          {FAKE_TOKENS.map((c) => (
            <Radio key={c.token} value={c.token}>
              {c.label}
            </Radio>
          ))}
        </Space>
      </Radio.Group>
    </div>
  )
}
