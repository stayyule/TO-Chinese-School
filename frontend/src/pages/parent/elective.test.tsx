import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { csrf, mockMe, problem, renderApp } from '../../test/render'
import { server } from '../../test/server'

const base = [
  csrf,
  http.get('/api/v1/registration/current-year', () => HttpResponse.json({ schoolYear: { id: 2, name: '2026-2027' } })),
  // Registration itself may already be closed; adding an elective stays possible.
  http.get('/api/v1/registration/options', () => problem(422, 'REGISTRATION_CLOSED')),
  http.get('/api/v1/registration/gateway-config', () => HttpResponse.json({ gateway: 'fake' })),
  http.get('/api/v1/registration/elective-options', () =>
    HttpResponse.json({ fee: 5000, students: [{ studentId: 8, englishName: 'Amy Chen', chineseName: null, electiveClasses: [{ id: 70, name: '画画(Painting)' }] }] }),
  ),
]

describe('elective only', () => {
  it('buys an elective at the shown fee', async () => {
    mockMe(['registration.self.checkout'])
    let body: unknown = null
    let key: string | null = null
    server.use(
      ...base,
      http.post('/api/v1/registration/elective-payments', async ({ request }) => {
        body = await request.json()
        key = request.headers.get('Idempotency-Key')
        return HttpResponse.json({ result: 'PAID', paid: [{ studentId: 8, amount: 5000 }], message: null })
      }),
    )
    renderApp('/parent/registration')
    await userEvent.click(await screen.findByRole('radio', { name: '画画(Painting)' }))
    await userEvent.click(screen.getByRole('button', { name: 'Pay $50.00' }))
    expect(await screen.findByText('The elective class was added.')).toBeInTheDocument()
    await waitFor(() => expect(body).toEqual({ schoolYearId: 2, items: [{ studentId: 8, electiveClassId: 70 }], token: 'tok_approve', expectedTotalInCents: 5000 }))
    expect(key).toBeTruthy()
  })

  it('shows why a payment did not go through', async () => {
    mockMe(['registration.self.checkout'])
    server.use(...base, http.post('/api/v1/registration/elective-payments', () => HttpResponse.json({ result: 'DECLINED', paid: [], message: 'x' })))
    renderApp('/parent/registration')
    await userEvent.click(await screen.findByRole('radio', { name: '画画(Painting)' }))
    await userEvent.click(screen.getByRole('button', { name: 'Pay $50.00' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('declined')
  })
})
