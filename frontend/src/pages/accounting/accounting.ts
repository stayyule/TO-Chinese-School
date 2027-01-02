import { useQuery } from '@tanstack/react-query'
import { apiJson } from '../../api/client'
import type { Payment } from '../parent/registration'

/** Shapes of the accounting API (money fields are integer cents). */
export type PayerPayment = Payment & { payer: { id: number; englishName: string | null; chineseName: string | null } | null }

export interface ManualTransaction {
  id: number
  studentId: number | null
  studentName: string | null
  transactionById: number | null
  transactionByName: string | null
  recordedById: number | null
  transactionType: string | null
  transactionDate: string | null
  paymentMethod: string | null
  checkNumber: string | null
  amountInCents: number
  /** Negative for refunds and withdrawals. */
  signedAmountInCents: number
  note: string | null
  createdAt: string | null
}

export interface ChargesCollected {
  schoolYearId: number
  registrationFee: number
  tuition: number
  electiveClassFee: number
  bookCharge: number
  pvaDue: number
  cccaDue: number
}

export const MANUAL_TYPES = ['Textbook Purchase', 'Other Payment', 'Other Refund'] as const
export const METHODS = ['Check', 'Cash'] as const

export const IN_PERSON_KEY = ['accounting', 'in-person'] as const
export const MANUAL_KEY = ['accounting', 'manual-transactions'] as const

export const manualTransactionPath = (id: number) => `/accounting/manual-transactions/${id}`

export function payerName(p: PayerPayment): string {
  return p.payer ? [p.payer.englishName, p.payer.chineseName].filter(Boolean).join(' ') : ''
}

export function useInPerson() {
  return useQuery({ queryKey: IN_PERSON_KEY, queryFn: () => apiJson<PayerPayment[]>('/accounting/in-person-payments') })
}
export function useManualTransactions() {
  return useQuery({ queryKey: MANUAL_KEY, queryFn: () => apiJson<ManualTransaction[]>('/accounting/manual-transactions') })
}
export function useManualTransaction(id: number) {
  return useQuery({ queryKey: [...MANUAL_KEY, id], queryFn: () => apiJson<ManualTransaction>(`/accounting/manual-transactions/${id}`) })
}
