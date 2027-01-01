import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { mockMe, renderApp } from '../test/render'
import { server } from '../test/server'

const get = (path: string, body: unknown) => http.get(`/api/v1${path}`, () => HttpResponse.json(body as object))
const manual = {
  id: 5, studentId: 8, studentName: 'Amy Lee', transactionById: 9, transactionByName: 'Par Lee', recordedById: 7, transactionType: 'Textbook Purchase',
  transactionDate: '2026-03-02', paymentMethod: 'Cash', checkNumber: null, amountInCents: 1500, signedAmountInCents: 1500, note: 'Book 2', createdAt: null,
}
const payment = {
  id: 31, schoolYearId: 2, paid: true, requestInPerson: false, assignmentPending: false, pvaDue: 0, cccaDue: 0, grandTotal: 45000,
  students: [{ studentId: 8, englishName: 'Amy', chineseName: null, registrationFee: 2000, tuition: 43000, bookCharge: 0, electiveClassFee: 0, total: 45000 }],
  gateway: null, payer: { id: 9, englishName: 'Par Lee', chineseName: null },
}
const person = {
  id: 8, englishFirstName: 'Amy', englishLastName: 'Lee', chineseName: null, gender: 'F', birthMonth: 8, birthYear: 2018,
  nativeLanguage: null, address: null, families: [],
}

describe('transaction history', () => {
  it('shows a student’s payments and transactions on the person page', async () => {
    mockMe(['people.read', 'people.transactions.read', 'payments.manual.create', 'payments.detail.read'])
    server.use(get('/people/8', person), get('/people/8/transactions', { payments: [{ ...payment, paidOn: '2026-05-01T18:00:00.000Z' }], manual: [manual] }))
    renderApp('/registration/people/8')
    expect(await screen.findByText('$450.00')).toBeInTheDocument()
    expect(screen.getByText('$15.00')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View payment' })).toHaveAttribute('href', '/accounting/registration-payments/31')
    expect(screen.getByRole('link', { name: 'Enter manual transaction' })).toHaveAttribute('href', '/accounting/manual-transactions/new?studentId=8')
  })

  it('prefills the student on a new manual transaction', async () => {
    mockMe(['payments.manual.create'])
    renderApp('/accounting/manual-transactions/new?studentId=8')
    expect(await screen.findByLabelText('Student ID')).toHaveValue('8')
  })

  it('shows one paid registration payment to the office', async () => {
    mockMe(['payments.detail.read'])
    server.use(get('/accounting/registration-payments/31', payment))
    renderApp('/accounting/registration-payments/31')
    expect(await screen.findByText('Par Lee')).toBeInTheDocument()
    expect(screen.getByText('$450.00')).toBeInTheDocument()
  })

  it('lists a parent’s manual transactions and opens one', async () => {
    mockMe(['registration.self.checkout'])
    server.use(get('/registration/payments', []), get('/registration/manual-transactions', [manual]), get('/registration/manual-transactions/5', manual))
    renderApp('/parent/payments')
    const link = await screen.findByRole('link', { name: 'View' })
    expect(link).toHaveAttribute('href', '/parent/transactions/5')
    renderApp('/parent/transactions/5')
    expect(await screen.findByText('Book 2')).toBeInTheDocument()
  })
})

describe('public pages', () => {
  it.each([
    ['/contact', 'tocs-principal@to-cs.org'],
    ['/privacy', /will not be sold, exchanged/],
    ['/consent-sample', /expressly assume/],
  ])('shows %s without signing in', async (path, text) => {
    server.use(http.get('/api/v1/me', () => HttpResponse.json({ code: 'UNAUTHENTICATED' }, { status: 401 })))
    const router = renderApp(path as string)
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(path)
  })

  it('links to contact and privacy from sign-in', async () => {
    server.use(http.get('/api/v1/me', () => HttpResponse.json({ code: 'UNAUTHENTICATED' }, { status: 401 })))
    renderApp('/signin')
    expect(await screen.findByRole('link', { name: 'Contact us' })).toHaveAttribute('href', '/contact')
    expect(screen.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/privacy')
  })
})
