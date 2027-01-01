import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { csrf, mockMe, renderApp } from '../../test/render'
import { server } from '../../test/server'

const handlers = [
  http.get('/api/v1/school-years', () => HttpResponse.json([{ id: 2, name: '2097-2098', endDate: '2098-06-30' }])),
  http.get('/api/v1/registration-office/class-counts', () =>
    HttpResponse.json({
      grades: [{ gradeId: 5, name: '一年级(One)', count: 1, classes: [] }],
      electives: [],
      everyday: [{ classId: 90, name: '日常中文(EC)', count: 6 }],
      unassigned: 0,
    }),
  ),
]

describe('EC classes and "no grade"', () => {
  it('lists the EC classes with their counts', async () => {
    mockMe(['registration.assignments.read'])
    server.use(...handlers)
    renderApp('/registration/class-counts')
    expect(await screen.findByText('日常中文(EC)')).toBeInTheDocument()
  })

  it('sends a null grade to remove the assignment', async () => {
    mockMe(['registration.assignments.read', 'registration.assignments.edit'])
    let body: unknown = null
    server.use(
      ...handlers,
      csrf,
      http.put('/api/v1/registration-office/students/8/assignment', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ studentId: 8, gradeId: null, schoolClassId: null, electiveClassId: null, warning: null })
      }),
    )
    renderApp('/registration/students/8/assignment')
    await userEvent.click(await screen.findByLabelText('Grade'))
    await userEvent.click(await screen.findByTitle('No grade (remove the assignment)'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(body).toEqual({ schoolYearId: 2, gradeId: null }))
  })
})
