import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '../../test/server'
import { csrf, mockMe, problem, renderApp } from '../../test/render'
import type { Payment } from './registration'

const PERMS = ['home.panel.student_parent', 'registration.self.checkout']

const amy = { studentId: 8, englishName: 'Amy Chen', chineseName: '陈爱美' }
const fees = { registrationFee: 2000, tuition: 38000, bookCharge: 2000, electiveClassFee: 0 }
const payment = (over: Record<string, unknown> = {}): Payment => ({
  id: 41,
  schoolYearId: 2,
  paid: false,
  requestInPerson: false,
  assignmentPending: false,
  pvaDue: 0,
  cccaDue: 0,
  grandTotal: 42000,
  students: [{ ...amy, ...fees, total: 42000 }],
  gateway: null,
  ...over,
})
const paid = { ...payment(), paid: true, gateway: { approvalStatus: 'APPROVED', creditCardType: 'Visa', creditCardLastDigits: '4242', referenceNumber: 'REF-9001' } }

const options = {
  schoolYear: { id: 2, name: '2026-2027' },
  registered: [{ studentId: 9, englishName: 'Ben Chen', chineseName: null }],
  students: [
    {
      ...amy,
      suggestedGradeId: 5,
      suggestedGradeName: '一年级(One)',
      previousGradeId: 4,
      gradeFull: false,
      classTypes: [
        { type: 'S', full: false },
        { type: 'T', full: true },
      ],
      electiveClasses: [{ id: 70, name: '画画(Painting)' }],
    },
  ],
}
const yearAndOptions = () => [
  http.get('/api/v1/registration/current-year', () => HttpResponse.json({ schoolYear: { id: 2, name: '2026-2027' } })),
  http.get('/api/v1/registration/options', () => HttpResponse.json(options)),
]
const stored = (p = payment()) => http.get('/api/v1/registration/payments/41', () => HttpResponse.json(p))
const gatewayFake = () => http.get('/api/v1/registration/gateway-config', () => HttpResponse.json({ gateway: 'fake' }))

describe('registration options page', () => {
  it('lists students with the suggested grade, marks full class types and submits only the choices', async () => {
    mockMe(PERMS)
    let body: unknown
    server.use(
      ...yearAndOptions(),
      csrf,
      http.post('/api/v1/registration/checkouts', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json(payment(), { status: 201 })
      }),
      stored(),
    )
    const router = renderApp('/parent/registration')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: /Register Amy Chen 陈爱美 for 一年级\(One\)/ }))
    expect(screen.getByText(/Already registered: Ben Chen/)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Simplified' })).toBeChecked()
    expect(screen.getByText('Traditional (full)')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: '画画(Painting)' }))
    await user.click(screen.getByRole('button', { name: 'Continue to fees' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/parent/registration/review/41'))
    expect(body).toEqual({ schoolYearId: 2, items: [{ studentId: 8, gradeId: 5, schoolClassType: 'S', electiveClassId: 70 }] })
  })

  it('does not post with nothing selected, and shows the server message for a choice that went stale', async () => {
    mockMe(PERMS)
    let posts = 0
    server.use(
      ...yearAndOptions(),
      csrf,
      http.post('/api/v1/registration/checkouts', () => {
        posts += 1
        return problem(422, 'INVALID_CHOICE')
      }),
    )
    renderApp('/parent/registration')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Continue to fees' }))
    expect(await screen.findByText('Select at least one student.')).toBeInTheDocument()
    expect(posts).toBe(0)
    await user.click(screen.getByRole('checkbox', { name: /Register Amy Chen/ }))
    await user.click(screen.getByRole('button', { name: 'Continue to fees' }))
    expect(await screen.findByText(/no longer available/)).toBeInTheDocument()
  })

  it('says registration is closed when no year is open', async () => {
    mockMe(PERMS)
    server.use(http.get('/api/v1/registration/current-year', () => HttpResponse.json({ schoolYear: null })))
    renderApp('/parent/registration')
    expect(await screen.findByText('Registration is not open right now.')).toBeInTheDocument()
  })
})

describe('review fees page', () => {
  it('shows every fee line and total from the API; in person and remove call their endpoints', async () => {
    mockMe(PERMS)
    let inPerson = 0
    let removed = 0
    server.use(
      stored(),
      csrf,
      ...yearAndOptions(),
      http.post('/api/v1/registration/payments/41/request-in-person', () => {
        inPerson += 1
        return HttpResponse.json(payment({ requestInPerson: true }))
      }),
      http.delete('/api/v1/registration/payments/41', () => {
        removed += 1
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const router = renderApp('/parent/registration/review/41')
    const user = userEvent.setup()
    expect(await screen.findByText('$380.00')).toBeInTheDocument()
    expect(screen.getAllByText('$20.00').length).toBeGreaterThanOrEqual(2) // registration fee and books
    expect(screen.getAllByText('$420.00').length).toBeGreaterThanOrEqual(2) // the student total and the amount due
    await user.click(screen.getByRole('button', { name: 'I will pay in person' }))
    expect(await screen.findByText(/in-person payment request was sent/)).toBeInTheDocument()
    expect(inPerson).toBe(1)
    await user.click(screen.getByRole('button', { name: 'Remove this registration' }))
    await user.click(await screen.findByRole('button', { name: 'OK' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/parent/registration'))
    expect(removed).toBe(1)
  })

  it('shows Not found for a payment that is not yours (404) and for a non-numeric id without a request', async () => {
    mockMe(PERMS)
    let calls = 0
    server.use(
      http.get('/api/v1/registration/payments/77', () => problem(404, 'NOT_FOUND')),
      http.get('/api/v1/registration/payments/abc', () => {
        calls += 1
        return HttpResponse.json(payment())
      }),
    )
    renderApp('/parent/registration/review/77')
    expect(await screen.findByText(/not found/i)).toBeInTheDocument()
    renderApp('/parent/registration/review/abc')
    expect(await screen.findAllByText(/not found/i)).not.toHaveLength(0)
    expect(calls).toBe(0)
  })
})

describe('pay page', () => {
  const payHandler = (log: { keys: (string | null)[]; tokens: string[] }, answer: () => Response | Promise<Response>) =>
    http.post('/api/v1/registration/payments/41/pay', async ({ request }) => {
      log.keys.push(request.headers.get('Idempotency-Key'))
      const sent = (await request.json()) as { token: string; expectedTotalInCents: number }
      expect(sent.expectedTotalInCents).toEqual(expect.any(Number))
      log.tokens.push(sent.token)
      return answer()
    })

  it('an approved card goes to the confirmation with the amount, students and reference', async () => {
    mockMe(PERMS)
    const log = { keys: [] as (string | null)[], tokens: [] as string[] }
    server.use(stored(), gatewayFake(), csrf, payHandler(log, () => HttpResponse.json({ result: 'PAID', payment: paid, message: null })))
    const router = renderApp('/parent/registration/pay/41')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Pay \$420\.00$/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/parent/registration/confirmation/41'))
    expect(await screen.findByText('Registration complete')).toBeInTheDocument()
    expect(screen.getByText('$420.00')).toBeInTheDocument()
    expect(screen.getByText('Amy Chen 陈爱美')).toBeInTheDocument()
    expect(screen.getByText('REF-9001')).toBeInTheDocument()
    expect(log.tokens).toEqual(['tok_approve'])
    expect(log.keys[0]).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('a decline shows the message, stays on the page and retries with a NEW key and the chosen card', async () => {
    mockMe(PERMS)
    const log = { keys: [] as (string | null)[], tokens: [] as string[] }
    let n = 0
    server.use(
      stored(),
      gatewayFake(),
      csrf,
      payHandler(log, () => (++n === 1 ? HttpResponse.json({ result: 'DECLINED', payment: payment(), message: 'declined' }) : HttpResponse.json({ result: 'PAID', payment: paid, message: null }))),
    )
    const router = renderApp('/parent/registration/pay/41')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('radio', { name: /declined/ }))
    await user.click(screen.getByRole('button', { name: /Pay \$420\.00$/ }))
    expect(await screen.findByText(/use a different card/)).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/parent/registration/pay/41')
    await user.click(screen.getByRole('radio', { name: /approved/ }))
    await user.click(screen.getByRole('button', { name: /Pay \$420\.00$/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/parent/registration/confirmation/41'))
    expect(log.tokens).toEqual(['tok_decline', 'tok_approve'])
    expect(log.keys[0]).not.toBe(log.keys[1])
  })

  it('a gateway error shows the retry message and a retry after a network failure reuses the same key', async () => {
    mockMe(PERMS)
    const log = { keys: [] as (string | null)[], tokens: [] as string[] }
    let n = 0
    server.use(
      stored(),
      gatewayFake(),
      csrf,
      payHandler(log, () => {
        n += 1
        if (n === 1) return HttpResponse.error()
        if (n === 2) return HttpResponse.json({ result: 'ERROR', payment: payment(), message: 'error' })
        return HttpResponse.json({ result: 'PAID', payment: paid, message: null })
      }),
    )
    renderApp('/parent/registration/pay/41')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Pay \$420\.00$/ }))
    expect(await screen.findByText(/try again or contact support/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Pay \$420\.00$/ }))
    await waitFor(() => expect(log.keys).toHaveLength(2))
    expect(log.keys[1]).toBe(log.keys[0]) // outcome unknown after the dropped request: same key, never a second charge
    expect(await screen.findByText(/try again or contact support/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Pay \$420\.00$/ }))
    await waitFor(() => expect(log.keys).toHaveLength(3))
    expect(log.keys[2]).not.toBe(log.keys[1]) // a definite ERROR result renews the key
  })

  it('409 IDEMPOTENCY_IN_PROGRESS keeps the key (the first request may still be charging) and tells the parent to wait', async () => {
    mockMe(PERMS)
    const log = { keys: [] as (string | null)[], tokens: [] as string[] }
    let n = 0
    server.use(
      stored(),
      gatewayFake(),
      csrf,
      payHandler(log, () => {
        n += 1
        if (n === 1) return HttpResponse.error()
        return problem(409, 'IDEMPOTENCY_IN_PROGRESS')
      }),
    )
    renderApp('/parent/registration/pay/41')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Pay \$420\.00$/ }))
    await waitFor(() => expect(log.keys).toHaveLength(1))
    await user.click(await screen.findByRole('button', { name: /Pay \$420\.00$/ }))
    expect(await screen.findByText(/still being processed/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Pay \$420\.00$/ }))
    await waitFor(() => expect(log.keys).toHaveLength(3))
    expect(new Set(log.keys).size).toBe(1) // never a new key while the first attempt may still be running
  })

  it('409 PAYMENT_IN_PROGRESS and a PENDING result tell the parent not to pay again and do not navigate', async () => {
    mockMe(PERMS)
    const log = { keys: [] as (string | null)[], tokens: [] as string[] }
    let n = 0
    server.use(
      stored(),
      gatewayFake(),
      csrf,
      payHandler(log, () => (++n === 1 ? HttpResponse.json({ result: 'PENDING', payment: payment(), message: 'pending' }) : problem(409, 'PAYMENT_IN_PROGRESS'))),
    )
    const router = renderApp('/parent/registration/pay/41')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Pay \$420\.00$/ }))
    expect(await screen.findByText(/still being processed/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Pay \$420\.00$/ }))
    await waitFor(() => expect(log.keys).toHaveLength(2))
    expect(await screen.findByText(/still being processed/)).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/parent/registration/pay/41')
  })

  it('409 AMOUNT_CHANGED shows the new total, does not navigate and asks again with a new key', async () => {
    mockMe(PERMS)
    const log = { keys: [] as (string | null)[], tokens: [] as string[] }
    let n = 0
    server.use(
      stored(),
      gatewayFake(),
      csrf,
      payHandler(log, () =>
        ++n === 1
          ? HttpResponse.json({ result: 'AMOUNT_CHANGED', payment: payment({ grandTotal: 40000, students: [{ ...amy, ...fees, tuition: 36000, total: 40000 }] }), message: 'changed' }, { status: 409 })
          : HttpResponse.json({ result: 'PAID', payment: paid, message: null }),
      ),
    )
    const router = renderApp('/parent/registration/pay/41')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Pay \$420\.00$/ }))
    expect(await screen.findByText(/amount due has changed/)).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /Pay \$400\.00$/ })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/parent/registration/pay/41')
    await user.click(screen.getByRole('button', { name: /Pay \$400\.00$/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/parent/registration/confirmation/41'))
    expect(log.keys[0]).not.toBe(log.keys[1])
  })

  it('a double click sends one request', async () => {
    mockMe(PERMS)
    const log = { keys: [] as (string | null)[], tokens: [] as string[] }
    server.use(
      stored(),
      gatewayFake(),
      csrf,
      payHandler(log, async () => {
        await new Promise((r) => setTimeout(r, 100))
        return HttpResponse.json({ result: 'PAID', payment: paid, message: null })
      }),
    )
    const router = renderApp('/parent/registration/pay/41')
    const user = userEvent.setup()
    const button = await screen.findByRole('button', { name: /Pay \$420\.00$/ })
    await user.dblClick(button)
    await waitFor(() => expect(router.state.location.pathname).toBe('/parent/registration/confirmation/41'))
    expect(log.keys).toHaveLength(1)
  })

  it('offers no card entry when the gateway is not the fake one', async () => {
    mockMe(PERMS)
    server.use(stored(), http.get('/api/v1/registration/gateway-config', () => HttpResponse.json({ gateway: 'authorize_net' })))
    renderApp('/parent/registration/pay/41')
    expect(await screen.findByText('Online card payment is not available yet.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Pay \$420\.00$/ })).toBeDisabled()
  })

  it('an already paid payment redirects to its confirmation', async () => {
    mockMe(PERMS)
    server.use(stored(paid), gatewayFake())
    const router = renderApp('/parent/registration/pay/41')
    await waitFor(() => expect(router.state.location.pathname).toBe('/parent/registration/confirmation/41'))
  })
})

describe('confirmation page', () => {
  it('tells the parent when class assignment is still pending', async () => {
    mockMe(PERMS)
    server.use(stored({ ...paid, assignmentPending: true }))
    renderApp('/parent/registration/confirmation/41')
    expect(await screen.findByText(/completed by the registration office/)).toBeInTheDocument()
  })

  it('sends an unpaid payment back to its review', async () => {
    mockMe(PERMS)
    server.use(stored())
    const router = renderApp('/parent/registration/confirmation/41')
    await waitFor(() => expect(router.state.location.pathname).toBe('/parent/registration/review/41'))
  })
})

describe('payment history and home', () => {
  it('lists payments in the order the API returns them, newest first, each linking to its receipt', async () => {
    mockMe(PERMS)
    server.use(
      http.get('/api/v1/registration/payments', () =>
        HttpResponse.json([
          { ...paid, id: 52, grandTotal: 21000, gateway: { ...paid.gateway, referenceNumber: 'REF-NEW' } },
          { ...paid, id: 41, gateway: { ...paid.gateway, referenceNumber: 'REF-OLD' } },
        ]),
      ),
    )
    renderApp('/parent/payments')
    await screen.findByText('REF-NEW')
    const refs = screen.getAllByText(/^REF-/).map((e) => e.textContent)
    expect(refs).toEqual(['REF-NEW', 'REF-OLD'])
    expect(screen.getAllByRole('link', { name: 'View' })[0]).toHaveAttribute('href', '/parent/registration/confirmation/52')
  })

  it('shows an empty state', async () => {
    mockMe(PERMS)
    server.use(http.get('/api/v1/registration/payments', () => HttpResponse.json([])))
    renderApp('/parent/payments')
    expect(await screen.findByText('No payments yet.')).toBeInTheDocument()
  })

  it('the home page lists the family class assignments for the open registration year', async () => {
    mockMe(PERMS)
    server.use(
      http.get('/api/v1/registration/current-year', () => HttpResponse.json({ schoolYear: { id: 2, name: '2026-2027' } })),
      http.get('/api/v1/registration/my-assignments', () =>
        HttpResponse.json([{ ...amy, gradeName: '一年级(One)', schoolClassName: '班1(One-S)', electiveClassName: null }]),
      ),
    )
    renderApp('/')
    expect(await screen.findByText('班1(One-S)')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Register for classes' })).toHaveAttribute('href', '/parent/registration')
  })
})

describe('permission', () => {
  it('shows Forbidden on every registration page without registration.self.checkout and sends no request', async () => {
    mockMe(['home.panel.student_parent'])
    let calls = 0
    server.use(
      http.all('/api/v1/registration/*', () => {
        calls += 1
        return HttpResponse.json({})
      }),
    )
    for (const path of ['/parent/registration', '/parent/registration/review/41', '/parent/registration/pay/41', '/parent/registration/confirmation/41', '/parent/payments']) {
      const { unmount } = renderAndUnmount(path)
      expect(await screen.findByText(/don't have access to this page/)).toBeInTheDocument()
      unmount()
    }
    expect(calls).toBe(0)
  })
})

import { cleanup } from '@testing-library/react'
function renderAndUnmount(path: string) {
  cleanup()
  renderApp(path)
  return { unmount: () => cleanup() }
}
