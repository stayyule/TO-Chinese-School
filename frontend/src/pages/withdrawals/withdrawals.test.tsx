import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { csrf, mockMe, problem, renderApp } from '../../test/render'
import { server } from '../../test/server'

const request = (over: Record<string, unknown> = {}) => ({
  id: 9,
  schoolYearId: 2,
  schoolYearName: '2026-2027',
  status: 'P',
  requestByName: 'Mei Chen',
  requestByAddress: '1 Main St',
  requestByHomePhone: '8055551234',
  createdAt: '2026-05-01',
  statusByName: null,
  pva: 0,
  ccca: 0,
  total: 40000,
  students: [{ studentId: 8, name: 'Amy Chen', electiveOnly: false, gradeName: '一年级', className: '1-S', electiveName: null, registrationFee: 0, tuition: 38000, bookCharge: 2000, electiveClassFee: 0, total: 40000 }],
  ...over,
})
const preview = (total: number) => ({ details: [{ studentId: 8, name: 'Amy Chen', electiveOnly: false, registrationFee: 0, tuition: total - 2000, bookCharge: 2000, electiveClassFee: 0, total }], pva: 0, ccca: 0, total })

const selfHandlers = (mine: unknown[] = []) => [
  csrf,
  http.get('/api/v1/withdrawals/self/years', () => HttpResponse.json([{ id: 2, name: '2026-2027' }])),
  http.get('/api/v1/withdrawals/self/options', () =>
    HttpResponse.json({
      contact: { name: 'Mei Chen', address: '1 Main St', phone: '8055551234' },
      students: [{ studentId: 8, name: 'Amy Chen', gradeName: '一年级', className: '1-S', electiveName: null, canWithdrawElectiveOnly: false }],
    }),
  ),
  http.get('/api/v1/withdrawals/self/requests', () => HttpResponse.json(mine)),
]

describe('parent withdrawal', () => {
  it('previews the amounts and submits them with the prefilled check details', async () => {
    mockMe(['withdrawals.self.manage'])
    let body: unknown = null
    server.use(
      ...selfHandlers(),
      http.post('/api/v1/withdrawals/self/preview', () => HttpResponse.json(preview(40000))),
      http.post('/api/v1/withdrawals/self/requests', async ({ request: req }) => {
        body = await req.json()
        return HttpResponse.json(request(), { status: 201 })
      }),
    )
    renderApp('/parent/withdraw')
    await userEvent.click(await screen.findByRole('checkbox', { name: /Amy Chen/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Calculate refund' }))
    expect((await screen.findAllByText('$400.00')).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: 'Submit request' }))
    expect(await screen.findByText('Your withdraw request was submitted.')).toBeInTheDocument()
    await waitFor(() =>
      expect(body).toEqual({ schoolYearId: 2, items: [{ studentId: 8, electiveOnly: false }], expectedTotalInCents: 40000, name: 'Mei Chen', address: '1 Main St', phone: '8055551234' }),
    )
  })

  it('shows the new amounts when the total changed', async () => {
    mockMe(['withdrawals.self.manage'])
    server.use(
      ...selfHandlers(),
      http.post('/api/v1/withdrawals/self/preview', () => HttpResponse.json(preview(40000))),
      http.post('/api/v1/withdrawals/self/requests', () => problem(409, 'AMOUNT_CHANGED', preview(30000))),
    )
    renderApp('/parent/withdraw')
    await userEvent.click(await screen.findByRole('checkbox', { name: /Amy Chen/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Calculate refund' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Submit request' }))
    expect((await screen.findAllByText('$300.00')).length).toBeGreaterThan(0)
    expect(screen.getByRole('alert')).toHaveTextContent('AMOUNT_CHANGED')
  })

  it('cancels a pending request', async () => {
    mockMe(['withdrawals.self.manage'])
    let cancelled = false
    server.use(
      ...selfHandlers([request()]),
      http.post('/api/v1/withdrawals/self/requests/9/cancel', () => {
        cancelled = true
        return HttpResponse.json(request({ status: 'C' }))
      }),
    )
    renderApp('/parent/withdraw')
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel request' }))
    await userEvent.click(await screen.findByRole('button', { name: 'OK' }))
    await waitFor(() => expect(cancelled).toBe(true))
  })

  it('says so when no school year accepts withdrawals', async () => {
    mockMe(['withdrawals.self.manage'])
    server.use(http.get('/api/v1/withdrawals/self/years', () => HttpResponse.json([])), http.get('/api/v1/withdrawals/self/requests', () => HttpResponse.json([])))
    renderApp('/parent/withdraw')
    expect(await screen.findByText('Withdrawals are closed at the moment.')).toBeInTheDocument()
  })
})

const officeHandlers = [
  csrf,
  http.get('/api/v1/withdrawals/requests/years', () => HttpResponse.json([{ id: 2, name: '2026-2027' }])),
  http.get('/api/v1/withdrawals/requests', () => HttpResponse.json([request()])),
  http.get('/api/v1/withdrawals/requests/9', () => HttpResponse.json(request())),
]

describe('office withdrawal requests', () => {
  it('lists the requests and shows why an approval was refused', async () => {
    mockMe(['withdrawals.read', 'withdrawals.decide'])
    server.use(...officeHandlers, http.post('/api/v1/withdrawals/requests/9/approve', () => problem(409, 'REQUEST_OUTDATED')))
    renderApp('/withdrawals')
    await userEvent.click(await screen.findByRole('link', { name: 'View' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    await userEvent.click(await screen.findByRole('button', { name: 'OK' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('REQUEST_OUTDATED')
  })

  it('offers no decision to a reader', async () => {
    mockMe(['withdrawals.read'])
    server.use(...officeHandlers)
    renderApp('/withdrawals/9')
    expect(await screen.findByText('Amy Chen')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
  })
})
