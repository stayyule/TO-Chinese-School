import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { mockMe, renderApp } from '../../test/render'
import { server } from '../../test/server'

const years = http.get('/api/v1/school-years/names', () => HttpResponse.json([{ id: 2, name: '2097-2098', endDate: '2098-06-30' }]))
const get = (path: string, body: unknown) => http.get(`/api/v1${path}`, () => HttpResponse.json(body as object))
const day = { students: 2, registrationFee: 4000, tuition: 76000, electiveClassFee: 5000, bookCharge: 4000, pva: 1500, ccca: 2000, total: 92500 }

const PAGES: Array<{ path: string; permission: string; api: ReturnType<typeof get>; texts: string[] }> = [
  { path: '/office/staff-assignments', permission: 'staff_assignments.read', api: get('/office/staff-assignments', [{ name: 'Sta Lee', role: 'Librarian', startDate: '2026-09-06', endDate: null }]), texts: ['Sta Lee', 'Librarian'] },
  { path: '/office/instructor-discounts', permission: 'reports.instructor_discount.view', api: get('/office/instructor-discounts', [{ className: '1A', instructorName: 'Tea Lee', childOne: 'Amy Lee', childTwo: null, discount: 10000 }]), texts: ['Tea Lee', 'Amy Lee', '$100.00'] },
  { path: '/office/grades', permission: 'grades.read', api: get('/grades', [{ id: 1, chineseName: '一年级', englishName: 'One', shortName: '1' }]), texts: ['一年级', 'One'] },
  { path: '/office/registration-integrity', permission: 'reports.registration.view', api: get('/office/registration-integrity', { assignedNotRegistered: [{ studentId: 8, name: 'Amy Lee' }], registeredNotAssigned: [], gradeWithoutClass: [] }), texts: ['Amy Lee'] },
  { path: '/office/siblings', permission: 'reports.registration.view', api: get('/office/siblings-same-grade', [{ studentId: 8, name: 'Amy Lee', parentOne: 'Par Lee', parentTwo: null, phone: '8055551234', email: 'p@example.org', grade: '1', className: '1A' }]), texts: ['Amy Lee', 'Par Lee', 'p@example.org'] },
  { path: '/office/daily-summary', permission: 'reports.daily_summary.view', api: get('/office/daily-summary', { days: [{ date: '2026-05-01', ...day }], totals: day }), texts: ['2026-05-01', '$925.00'] },
  { path: '/office/active-classes', permission: 'classes.active.read', api: get('/office/active-classes', [{ id: 11, name: '一年级甲(1A)', location: 'Room 3', roles: { 'Primary Instructor': [{ personId: 5, name: 'Tea Lee' }], 'Secondary Instructor': [], 'Room Parent': [], 'Teaching Assistant': [] } }]), texts: ['一年级甲(1A)', 'Room 3', 'Tea Lee'] },
  { path: '/office/active-students', permission: 'reports.registration.view', api: get('/office/active-students', [{ studentId: 8, name: 'Amy Lee', chineseName: '李艾米', grade: '1', className: '1A', electiveName: null }]), texts: ['Amy Lee', '李艾米'] },
]

describe('office reports', () => {
  it.each(PAGES)('shows $path to the permitted role only', async ({ path, permission, api, texts }) => {
    mockMe([permission])
    server.use(years, api)
    renderApp(path)
    for (const text of texts) expect((await screen.findAllByText(text)).length).toBeGreaterThan(0)
  })

  it.each(PAGES)('forbids $path without the permission', async ({ path }) => {
    mockMe(['people.read'])
    renderApp(path)
    expect(await screen.findByText(/don't have access to this page/)).toBeInTheDocument()
  })
})
