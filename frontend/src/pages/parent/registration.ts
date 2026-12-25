import { useQuery } from '@tanstack/react-query'
import { apiJson } from '../../api/client'

/** Shapes of the parent registration API (money fields are integer cents). */
export interface StudentRef {
  studentId: number
  englishName: string | null
  chineseName: string | null
}
export interface ClassTypeOption {
  type: string
  full: boolean
}
export interface StudentOption extends StudentRef {
  suggestedGradeId: number
  suggestedGradeName: string
  previousGradeId: number | null
  gradeFull: boolean
  classTypes: ClassTypeOption[]
  electiveClasses: { id: number; name: string }[]
}
export interface RegistrationOptions {
  schoolYear: { id: number; name: string | null }
  registered: StudentRef[]
  students: StudentOption[]
}
export interface PaymentStudent extends StudentRef {
  registrationFee: number
  tuition: number
  bookCharge: number
  electiveClassFee: number
  total: number
}
export interface Payment {
  id: number
  schoolYearId: number | null
  paid: boolean
  requestInPerson: boolean
  assignmentPending: boolean
  pvaDue: number
  cccaDue: number
  grandTotal: number
  students: PaymentStudent[]
  gateway: { approvalStatus: string | null; creditCardType: string | null; creditCardLastDigits: string | null; referenceNumber: string | null } | null
}
export type PayOutcome = 'PAID' | 'DECLINED' | 'ERROR' | 'PENDING' | 'AMOUNT_CHANGED' | 'NO_CHARGE'
export interface PayResult {
  result: PayOutcome
  payment: Payment
  message: string | null
}
export interface MyAssignment extends StudentRef {
  gradeName: string | null
  schoolClassName: string | null
  electiveClassName: string | null
}

export const paymentKey = (id: number) => ['registration', 'payment', id] as const

export const studentName = (s: StudentRef): string => [s.englishName, s.chineseName].filter(Boolean).join(' ')

export function useCurrentYear() {
  return useQuery({
    queryKey: ['registration', 'current-year'],
    queryFn: () => apiJson<{ schoolYear: { id: number; name: string | null } | null }>('/registration/current-year'),
  })
}
export function useOptions(schoolYearId: number | undefined) {
  return useQuery({
    queryKey: ['registration', 'options', schoolYearId],
    queryFn: () => apiJson<RegistrationOptions>(`/registration/options?schoolYearId=${String(schoolYearId)}`),
    enabled: schoolYearId !== undefined,
  })
}
export function usePayment(id: number) {
  return useQuery({ queryKey: paymentKey(id), queryFn: () => apiJson<Payment>(`/registration/payments/${String(id)}`) })
}
export function useHistory() {
  return useQuery({ queryKey: ['registration', 'history'], queryFn: () => apiJson<Payment[]>('/registration/payments') })
}
export function useGatewayConfig() {
  return useQuery({ queryKey: ['registration', 'gateway'], queryFn: () => apiJson<{ gateway: string }>('/registration/gateway-config') })
}
export function useMyAssignments(schoolYearId: number | undefined) {
  return useQuery({
    queryKey: ['registration', 'my-assignments', schoolYearId],
    queryFn: () => apiJson<MyAssignment[]>(`/registration/my-assignments?schoolYearId=${String(schoolYearId)}`),
    enabled: schoolYearId !== undefined,
  })
}

/** A path id from the URL: a positive integer or null (the page then renders Not found without a request). */
export function idParam(raw: string | undefined): number | null {
  return raw !== undefined && /^[0-9]+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= 2_147_483_647 ? Number(raw) : null
}

export const CLASS_TYPE_LABELS: Record<string, string> = { S: 'Simplified', T: 'Traditional', EC: 'Everyday Chinese' }
export const classTypeLabel = (type: string): string => CLASS_TYPE_LABELS[type] ?? type
