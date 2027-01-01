import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '../../test/server'
import { csrf, mockMe, problem, renderApp } from '../../test/render'

const row = (over: Record<string, unknown> = {}) => ({
  id: 41,
  schoolYearId: 2,
  paid: false,
  requestInPerson: true,
  assignmentPending: false,
  pvaDue: 0,
  cccaDue: 0,
  grandTotal: 42000,
  students: [{ studentId: 8, englishName: 'Amy Chen', chineseName: null, registrationFee: 2000, tuition: 38000, bookCharge: 2000, electiveClassFee: 0, total: 42000 }],
  gateway: null,
  payer: { id: 5, englishName: 'Mei Chen', chineseName: null },
  ...over,
})

// Oldest first, as the API lists them; far-future end dates keep "current year" stable (the first one) as time passes.
const years = [
  { id: 2, name: '2097-2098', endDate: '2098-06-30' },
  { id: 3, name: '2098-2099', endDate: '2099-06-30' },
]
const yearsHandler = http.get('/api/v1/school-years/names', () => HttpResponse.json(years))

const forbidden = /don't have access to this page/

describe('in-person payments', () => {
  it('lists the pending requests', async () => {
    mockMe(['payments.in_person.read', 'payments.in_person.record'])
    server.use(http.get('/api/v1/accounting/in-person-payments', () => HttpResponse.json([row()])))
    renderApp('/accounting/in-person')
    expect(await screen.findByText('Mei Chen')).toBeInTheDocument()
    expect(screen.getByText('Amy Chen')).toBeInTheDocument()
    expect(screen.getByText('$420.00')).toBeInTheDocument()
  })

  it('records a cash payment with the method and note', async () => {
    mockMe(['payments.in_person.read', 'payments.in_person.record'])
    let body: unknown = null
    server.use(
      csrf,
      http.get('/api/v1/accounting/in-person-payments', () => HttpResponse.json([row()])),
      http.post('/api/v1/accounting/in-person-payments/41/record', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json(row({ paid: true }))
      }),
    )
    renderApp('/accounting/in-person')
    await userEvent.click(await screen.findByRole('button', { name: 'Record payment' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByLabelText('Cash'))
    await userEvent.type(within(dialog).getByLabelText('Note'), 'paid at the desk')
    await userEvent.click(within(dialog).getByRole('button', { name: /Record$/ }))
    await waitFor(() => expect(body).toEqual({ paymentMethod: 'Cash', note: 'paid at the desk' }))
  })

  it('shows the 422 field error when a check has no number', async () => {
    mockMe(['payments.in_person.read', 'payments.in_person.record'])
    server.use(
      csrf,
      http.get('/api/v1/accounting/in-person-payments', () => HttpResponse.json([row()])),
      http.post('/api/v1/accounting/in-person-payments/41/record', () => problem(422, 'VALIDATION_ERROR', { checkNumber: 'REQUIRED' })),
    )
    renderApp('/accounting/in-person')
    await userEvent.click(await screen.findByRole('button', { name: 'Record payment' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: /Record$/ }))
    expect(await within(dialog).findByText('This field is required')).toBeInTheDocument()
  })

  it('removes a request after confirmation', async () => {
    mockMe(['payments.in_person.read', 'payments.in_person.remove'])
    let removed = false
    server.use(
      csrf,
      http.get('/api/v1/accounting/in-person-payments', () => HttpResponse.json(removed ? [] : [row()])),
      http.delete('/api/v1/accounting/in-person-payments/41', () => {
        removed = true
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderApp('/accounting/in-person')
    await userEvent.click(await screen.findByRole('button', { name: 'Remove request' }))
    await userEvent.click(await screen.findByRole('button', { name: 'OK' }))
    expect(await screen.findByText('No pending in-person payments.')).toBeInTheDocument()
  })

  it('is forbidden without the read permission', async () => {
    mockMe(['payments.manual.read'])
    renderApp('/accounting/in-person')
    expect(await screen.findByText(forbidden)).toBeInTheDocument()
  })
})

const tx = (over: Record<string, unknown> = {}) => ({
  id: 9,
  studentId: 8,
  studentName: 'Amy Chen',
  transactionById: 5,
  transactionByName: 'Mei Chen',
  recordedById: 1,
  transactionType: 'Textbook Purchase',
  transactionDate: '2026-09-05',
  paymentMethod: 'Check',
  checkNumber: '1001',
  amountInCents: 2500,
  signedAmountInCents: 2500,
  note: null,
  createdAt: '2026-09-05T10:00:00Z',
  ...over,
})

describe('manual transactions', () => {
  it('lists the transactions and links to the new form only with the create permission', async () => {
    mockMe(['payments.manual.read'])
    server.use(http.get('/api/v1/accounting/manual-transactions', () => HttpResponse.json([tx(), tx({ id: 10, transactionType: 'Other Refund', signedAmountInCents: -500, amountInCents: 500 })])))
    renderApp('/accounting/manual-transactions')
    expect(await screen.findByText('Textbook Purchase')).toBeInTheDocument()
    expect(screen.getByText('-$5.00')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'New transaction' })).not.toBeInTheDocument()
  })

  it('creates a transaction in cents and shows the stored record', async () => {
    mockMe(['payments.manual.read', 'payments.manual.create'])
    let body: Record<string, unknown> | null = null
    server.use(
      csrf,
      http.post('/api/v1/accounting/manual-transactions', async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(tx())
      }),
      http.get('/api/v1/accounting/manual-transactions/9', () => HttpResponse.json(tx())),
    )
    renderApp('/accounting/manual-transactions/new')
    await userEvent.type(await screen.findByLabelText('Student ID'), '8')
    await userEvent.type(screen.getByLabelText('Paid by (person ID)'), '5')
    await userEvent.click(screen.getByLabelText('Cash'))
    await userEvent.clear(screen.getByLabelText('Date')) // the field starts at today's date
    await userEvent.type(screen.getByLabelText('Date'), '2026-09-05')
    await userEvent.type(screen.getByLabelText('Amount'), '25.00')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(body).toMatchObject({ studentId: 8, transactionById: 5, paymentMethod: 'Cash', transactionDate: '2026-09-05', amountInCents: 2500 }))
    expect(await screen.findByText('Mei Chen')).toBeInTheDocument()
    expect(screen.getByText('$25.00')).toBeInTheDocument()
  })

  it('maps 422 field errors onto the form fields', async () => {
    mockMe(['payments.manual.read', 'payments.manual.create'])
    server.use(
      csrf,
      http.post('/api/v1/accounting/manual-transactions', () => problem(422, 'VALIDATION_ERROR', { checkNumber: 'REQUIRED', amountInCents: 'OUT_OF_RANGE' })),
    )
    renderApp('/accounting/manual-transactions/new')
    await userEvent.type(await screen.findByLabelText('Student ID'), '8')
    await userEvent.type(screen.getByLabelText('Paid by (person ID)'), '5')
    await userEvent.clear(screen.getByLabelText('Date')) // the field starts at today's date
    await userEvent.type(screen.getByLabelText('Date'), '2026-09-05')
    await userEvent.type(screen.getByLabelText('Amount'), '25.00')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('This field is required')).toBeInTheDocument()
    // Each Form.Item shows its error after its own timer, so the second one can arrive a tick later.
    expect(await screen.findByText('This value is out of range')).toBeInTheDocument()
  })

  it('does not send a malformed amount', async () => {
    mockMe(['payments.manual.read', 'payments.manual.create'])
    let called = false
    server.use(
      csrf,
      http.post('/api/v1/accounting/manual-transactions', () => {
        called = true
        return HttpResponse.json(tx())
      }),
    )
    renderApp('/accounting/manual-transactions/new')
    await userEvent.type(await screen.findByLabelText('Student ID'), '8')
    await userEvent.type(screen.getByLabelText('Paid by (person ID)'), '5')
    await userEvent.clear(screen.getByLabelText('Date')) // the field starts at today's date
    await userEvent.type(screen.getByLabelText('Date'), '2026-09-05')
    await userEvent.type(screen.getByLabelText('Amount'), '2.5.0')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Enter an amount like 25.00')).toBeInTheDocument()
    expect(called).toBe(false)
  })

  it('shows one transaction, and Not found for an unknown id', async () => {
    mockMe(['payments.manual.read'])
    server.use(
      http.get('/api/v1/accounting/manual-transactions/9', () => HttpResponse.json(tx())),
      http.get('/api/v1/accounting/manual-transactions/99', () => problem(404, 'NOT_FOUND')),
    )
    const router = renderApp('/accounting/manual-transactions/9')
    expect(await screen.findByText('1001')).toBeInTheDocument()
    await router.navigate('/accounting/manual-transactions/99')
    expect(await screen.findByText(/not found/i)).toBeInTheDocument()
  })

  it('is forbidden without the create permission on the form', async () => {
    mockMe(['payments.manual.read'])
    renderApp('/accounting/manual-transactions/new')
    expect(await screen.findByText(forbidden)).toBeInTheDocument()
  })
})

describe('reports', () => {
  it('shows the payments of the chosen date', async () => {
    mockMe(['reports.payments.view'])
    let asked: string | null = null
    server.use(
      http.get('/api/v1/accounting/reports/payments-by-date', ({ request }) => {
        asked = new URL(request.url).searchParams.get('date')
        return HttpResponse.json([row({ paid: true, gateway: { approvalStatus: 'APPROVED', creditCardType: 'Visa', creditCardLastDigits: '4242', referenceNumber: 'REF-9001' } })])
      }),
    )
    renderApp('/accounting/reports/payments-by-date')
    const date = await screen.findByLabelText('Date')
    await userEvent.clear(date)
    await userEvent.type(date, '2026-09-05')
    await userEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(await screen.findByText('REF-9001')).toBeInTheDocument()
    expect(asked).toBe('2026-09-05')
    expect(screen.getByText('Mei Chen')).toBeInTheDocument()
  })

  it('shows the six sums for the chosen school year', async () => {
    mockMe(['reports.payments.view'])
    server.use(
      yearsHandler,
      http.get('/api/v1/accounting/reports/charges-collected', ({ request }) => {
        expect(new URL(request.url).searchParams.get('schoolYearId')).toBe('2')
        return HttpResponse.json({ schoolYearId: 2, registrationFee: 6000, tuition: 114000, electiveClassFee: 3000, bookCharge: 7000, pvaDue: 4000, cccaDue: 2000 })
      }),
    )
    renderApp('/accounting/reports/charges-collected')
    expect(await screen.findByText('$1140.00')).toBeInTheDocument()
    for (const label of ['Registration fee', 'Tuition', 'Elective class', 'Books', 'PVA dues', 'CCCA dues']) expect(screen.getByText(label)).toBeInTheDocument()
    for (const amount of ['$60.00', '$30.00', '$70.00', '$40.00', '$20.00']) expect(screen.getByText(amount)).toBeInTheDocument()
  })

  it('is forbidden without the report permission', async () => {
    mockMe(['payments.in_person.read'])
    renderApp('/accounting/reports/charges-collected')
    expect(await screen.findByText(forbidden)).toBeInTheDocument()
  })
})
