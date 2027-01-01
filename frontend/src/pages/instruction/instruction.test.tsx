import { fireEvent, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { csrf, mockMe, renderApp } from '../../test/render'
import { server } from '../../test/server'

const get = (path: string, body: unknown) => http.get(`/api/v1/instruction${path}`, () => HttpResponse.json(body as object))
const klass = { id: 11, name: '一年级(1A)', location: 'Room 3', elective: false }
const roster = {
  ...klass,
  schoolYearName: '2026-2027',
  teachers: ['Tea Wu'],
  roomParent: 'Old Parent',
  students: [{ studentId: 8, chineseName: '陈艾米', firstName: 'Amy', lastName: 'Chen', birthYear: 2019, birthMonth: 8, gender: 'F', homeroom: null, parents: ['Par Chen'], email: 'p@example.org', phone: '8055551234' }],
}
const marks = {
  classId: 11,
  className: klass.name,
  schoolYearName: '2026-2027',
  editable: true,
  students: [{ studentId: 8, chineseName: '陈艾米', firstName: 'Amy', lastName: 'Chen', topThree: null, progressAward: false, spiritAward: false, attendanceAward: false, talentAward: false, totalScore: 90 }],
}

describe('instruction pages', () => {
  it('lists my classes with a link to each', async () => {
    mockMe(['home.panel.instructor', 'instruction.classes.read_own'])
    server.use(get('/my-classes', [klass]))
    renderApp('/instruction')
    expect(await screen.findByRole('link', { name: '一年级(1A)' })).toHaveAttribute('href', '/instruction/classes/11')
  })

  it('shows the students of a class and lets a teacher change the room parent', async () => {
    mockMe(['instruction.classes.read_own', 'instruction.room_parent.edit', 'instruction.marks.enter'])
    let sent: unknown
    server.use(
      csrf,
      get('/classes/11/students', roster),
      get('/classes/11/room-parent', { current: { personId: 3, name: 'Old Parent' }, candidates: [{ personId: 4, name: 'New Parent' }] }),
      http.put('/api/v1/instruction/classes/11/room-parent', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ current: { personId: 4, name: 'New Parent' }, candidates: [] })
      }),
    )
    renderApp('/instruction/classes/11')
    expect(await screen.findByText('Par Chen')).toBeInTheDocument()
    expect(screen.getByText('p@example.org')).toBeInTheDocument()
    expect(screen.getByText('2019-08')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Final marks' })).toHaveAttribute('href', '/instruction/classes/11/final-marks')
    fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'New room parent' }))
    fireEvent.click(await screen.findByTitle('New Parent'))
    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    await waitFor(() => expect(sent).toEqual({ personId: 4 }))
  })

  it('saves the marks that were entered', async () => {
    mockMe(['instruction.classes.read_own', 'instruction.marks.enter'])
    let sent: unknown
    server.use(
      csrf,
      get('/classes/11/final-marks', marks),
      http.put('/api/v1/instruction/classes/11/final-marks', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(marks)
      }),
    )
    renderApp('/instruction/classes/11/final-marks')
    fireEvent.click(await screen.findByRole('checkbox', { name: '進步獎 Amy Chen' }))
    fireEvent.change(screen.getByRole('spinbutton', { name: '總成績 Amy Chen' }), { target: { value: '95' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(sent).toEqual({ marks: [{ studentId: 8, topThree: null, progressAward: true, spiritAward: false, attendanceAward: false, talentAward: false, totalScore: 95 }] }),
    )
  })

  it('is read-only outside the entry window', async () => {
    mockMe(['instruction.classes.read_own', 'instruction.marks.enter'])
    server.use(get('/classes/11/final-marks', { ...marks, editable: false }))
    renderApp('/instruction/classes/11/final-marks')
    expect(await screen.findByText(/can be entered from May 1/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: '進步獎 Amy Chen' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
  })

  it('shows previous total scores to the instruction officer', async () => {
    mockMe(['instruction.marks.manage'])
    server.use(get('/final-marks/previous', { years: [{ id: 1, name: '2025-2026' }], students: [{ studentId: 8, chineseName: '陈艾米', firstName: 'Amy', lastName: 'Chen', scores: [87] }] }))
    renderApp('/instruction/previous-marks')
    expect(await screen.findByText('87')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '2025-2026 總成績' })).toBeInTheDocument()
  })
})
