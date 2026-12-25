/** Fake-gateway "cards": each stands for a token the gateway answers with a fixed outcome. Never a card number. */
export const FAKE_TOKENS: { token: string; label: string }[] = [
  { token: 'tok_approve', label: 'Visa ending 4242 (approved)' },
  { token: 'tok_decline', label: 'Visa ending 0002 (declined)' },
  { token: 'tok_error', label: 'Visa ending 0119 (gateway error)' },
  { token: 'tok_held', label: 'Visa ending 0200 (held for review)' },
  { token: 'tok_throw', label: 'Visa ending 0500 (gateway unreachable)' },
]

