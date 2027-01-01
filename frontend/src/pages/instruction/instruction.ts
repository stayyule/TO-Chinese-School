import { useQuery } from '@tanstack/react-query'
import { apiJson } from '../../api/client'

export interface ClassRef {
  id: number
  name: string
  location: string | null
  elective: boolean
}
export interface StudentNames {
  studentId: number
  chineseName: string | null
  firstName: string | null
  lastName: string | null
}
export interface ClassStudent extends StudentNames {
  birthYear: number | null
  birthMonth: number | null
  gender: string | null
  homeroom: string | null
  parents: string[]
  email: string | null
  phone: string | null
}
export interface ClassStudents extends ClassRef {
  schoolYearName: string | null
  teachers: string[]
  roomParent: string | null
  students: ClassStudent[]
}
export interface RoomParent {
  current: { personId: number; name: string } | null
  candidates: Array<{ personId: number; name: string }>
}
export interface MarkRow extends StudentNames {
  topThree: number | null
  progressAward: boolean
  spiritAward: boolean
  attendanceAward: boolean
  talentAward: boolean
  totalScore: number | null
}
export interface FinalMarks {
  classId: number
  className: string
  schoolYearName: string | null
  editable: boolean
  students: MarkRow[]
}
export interface PreviousMarks {
  years: Array<{ id: number; name: string | null }>
  students: Array<StudentNames & { scores: Array<number | null> }>
}

export const classPath = (id: number) => `/instruction/classes/${String(id)}`
export const englishName = (s: StudentNames) => [s.firstName, s.lastName].filter(Boolean).join(' ')

export function useInstruction<T>(path: string) {
  return useQuery({ queryKey: ['instruction', path], queryFn: () => apiJson<T>(`/instruction${path}`) })
}
