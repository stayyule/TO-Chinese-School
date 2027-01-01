import { useQuery } from '@tanstack/react-query'
import { apiJson } from '../../api/client'

/** Shapes of the withdrawal API (money fields are integer cents). */
export interface RequestStudent {
  studentId: number
  name: string
  electiveOnly: boolean
  gradeName: string | null
  className: string | null
  electiveName: string | null
  registrationFee: number
  tuition: number
  bookCharge: number
  electiveClassFee: number
  total: number
}

export interface WithdrawRequest {
  id: number
  schoolYearId: number | null
  schoolYearName: string | null
  status: string
  requestByName: string | null
  requestByAddress: string | null
  requestByHomePhone: string | null
  createdAt: string
  statusByName: string | null
  pva: number
  ccca: number
  total: number
  students: RequestStudent[]
}

export interface RefundPreview {
  details: Array<Pick<RequestStudent, 'studentId' | 'name' | 'electiveOnly' | 'registrationFee' | 'tuition' | 'bookCharge' | 'electiveClassFee' | 'total'>>
  pva: number
  ccca: number
  total: number
}

export interface WithdrawOptions {
  contact: { name: string; address: string; phone: string }
  students: Array<{ studentId: number; name: string; gradeName: string | null; className: string | null; electiveName: string | null; canWithdrawElectiveOnly: boolean }>
}

export type Year = { id: number; name: string | null }

const STATUS_KEYS = { P: 'withdraw.status.P', A: 'withdraw.status.A', D: 'withdraw.status.D', C: 'withdraw.status.C' } as const
export const statusKey = (status: string) => STATUS_KEYS[status as keyof typeof STATUS_KEYS] ?? STATUS_KEYS.P

export const SELF_KEY = ['withdrawals', 'self'] as const
export const OFFICE_KEY = ['withdrawals', 'office'] as const
export const withdrawalPath = (id: number) => `/withdrawals/${id}`

export function useWithdrawYears(scope: 'self' | 'requests') {
  return useQuery({ queryKey: ['withdrawals', scope, 'years'], queryFn: () => apiJson<Year[]>(`/withdrawals/${scope}/years`) })
}
export function useWithdrawOptions(schoolYearId: number) {
  return useQuery({ queryKey: [...SELF_KEY, 'options', schoolYearId], queryFn: () => apiJson<WithdrawOptions>(`/withdrawals/self/options?schoolYearId=${schoolYearId}`) })
}
export function useMyRequests() {
  return useQuery({ queryKey: [...SELF_KEY, 'requests'], queryFn: () => apiJson<WithdrawRequest[]>('/withdrawals/self/requests') })
}
export function useRequests(schoolYearId: number) {
  return useQuery({ queryKey: [...OFFICE_KEY, 'list', schoolYearId], queryFn: () => apiJson<WithdrawRequest[]>(`/withdrawals/requests?schoolYearId=${schoolYearId}`) })
}
export function useRequest(id: number) {
  return useQuery({ queryKey: [...OFFICE_KEY, id], queryFn: () => apiJson<WithdrawRequest>(`/withdrawals/requests/${id}`) })
}
