import { useQuery } from '@tanstack/react-query'
import { apiJson } from '../../api/client'

/** Shapes of the registration-office API (`/registration-office/*`). */
export interface ClassCounts {
  grades: { gradeId: number; name: string; count: number; classes: { classId: number; name: string; count: number }[] }[]
  electives: { classId: number; name: string; count: number }[]
  everyday: { classId: number; name: string; count: number }[]
  unassigned: number
}
export type UnassignedReason = 'NEEDS_OFFICER' | 'FULL' | 'NO_CLASS'
export interface UnassignedStudent {
  studentId: number
  englishName: string
  chineseName: string | null
  gradeId: number | null
  preferredType: string | null
  reason: UnassignedReason
}
export interface AdjustedAssignment {
  studentId: number
  gradeId: number | null
  schoolClassId: number | null
  electiveClassId: number | null
  warning: 'OVER_CAPACITY' | null
}

export const countsKey = (yearId: number) => ['registration-office', 'class-counts', yearId] as const
export const unassignedKey = (yearId: number) => ['registration-office', 'unassigned', yearId] as const

export function useClassCounts(yearId: number) {
  return useQuery({ queryKey: countsKey(yearId), queryFn: () => apiJson<ClassCounts>(`/registration-office/class-counts?schoolYearId=${yearId}`) })
}
export function useUnassigned(yearId: number) {
  return useQuery({ queryKey: unassignedKey(yearId), queryFn: () => apiJson<UnassignedStudent[]>(`/registration-office/unassigned?schoolYearId=${yearId}`) })
}

/** Link to a student's assignment page; the grade and name ride along so the page needs no extra lookup. */
export function assignmentPath(s: { studentId: number; englishName: string; gradeId: number | null }): string {
  const q = new URLSearchParams()
  if (s.gradeId !== null) q.set('gradeId', String(s.gradeId))
  q.set('name', s.englishName)
  return `/registration/students/${s.studentId}/assignment?${q.toString()}`
}
