import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { csrf, mockMe, problem, renderApp } from '../../test/render'
import { server } from '../../test/server'

const person = { id: 8, englishFirstName: 'Tea', englishLastName: 'Wu', chineseName: null, gender: 'F', birthYear: null, birthMonth: null, nativeLanguage: null, address: null, families: [] }
const data = {
  assignments: [{ id: 3, schoolYearId: 2, schoolYearName: '2026-2027', schoolClassId: 11, className: '一年级甲(1A)', role: 'Primary Instructor', startDate: '2026-09-06', endDate: '2027-06-06', editable: true }],
  years: [{ id: 2, name: '2026-2027', startDate: '2026-09-06', endDate: '2027-06-06', classes: [{ id: 11, name: '一年级甲(1A)' }] }],
}
const handlers = [
  csrf,
  http.get('/api/v1/people/8', () => HttpResponse.json(person)),
  http.get('/api/v1/people/8/instructor-assignments', () => HttpResponse.json(data)),
]
const EDIT = ['people.read', 'instructor_assignments.read', 'instructor_assignments.edit']

describe('instructor assignments on the person page', () => {
  it('lists them and offers no changes to a reader', async () => {
    mockMe(['people.read', 'instructor_assignments.read'])
    server.use(...handlers)
    renderApp('/registration/people/8')
    expect(await screen.findByText('一年级甲(1A)')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add assignment' })).not.toBeInTheDocument()
  })

  it('adds one with the year dates filled in, and shows an overlap', async () => {
    mockMe(EDIT)
    let body: unknown = null
    server.use(
      ...handlers,
      http.post('/api/v1/people/8/instructor-assignments', async ({ request }) => {
        body = await request.json()
        return problem(422, 'OVERLAP')
      }),
    )
    renderApp('/registration/people/8')
    await userEvent.click(await screen.findByRole('button', { name: 'Add assignment' }))
    await userEvent.click(screen.getByLabelText('Class'))
    await userEvent.click(await screen.findByTitle('一年级甲(1A)'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(body).toEqual({ schoolYearId: 2, schoolClassId: 11, role: 'Primary Instructor', startDate: '2026-09-06', endDate: '2027-06-06' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Another person already holds this role')
  })

  it('deletes after confirmation', async () => {
    mockMe(EDIT)
    let deleted = false
    server.use(
      ...handlers,
      http.delete('/api/v1/instructor-assignments/3', () => {
        deleted = true
        return HttpResponse.json({ ...data, assignments: [] })
      }),
    )
    renderApp('/registration/people/8')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    await userEvent.click(await screen.findByRole('button', { name: 'OK' }))
    await waitFor(() => expect(deleted).toBe(true))
  })
})
