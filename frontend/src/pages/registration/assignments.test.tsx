import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '../../test/server'
import { csrf, mockMe, problem, renderApp } from '../../test/render'

const forbidden = /don't have access to this page/
const READ = ['registration.assignments.read', 'classes.counts.read']

// Oldest first as the API lists them; far-future end date keeps "current year" stable as time passes.
const years = [{ id: 2, name: '2097-2098', endDate: '2098-06-30' }]
const yearsHandler = http.get('/api/v1/school-years/names', () => HttpResponse.json(years))

const counts = {
  grades: [
    {
      gradeId: 5,
      name: '一年级(One)',
      count: 7,
      classes: [
        { classId: 11, name: '一年级甲(1A)', count: 4 },
        { classId: 12, name: '一年级乙(1B)', count: 3 },
      ],
    },
  ],
  electives: [{ classId: 70, name: '画画(Painting)', count: 5 }],
  unassigned: 2,
}
const countsHandler = http.get('/api/v1/registration-office/class-counts', ({ request }) => {
  expect(new URL(request.url).searchParams.get('schoolYearId')).toBe('2')
  return HttpResponse.json(counts)
})

describe('class counts', () => {
  it('shows the grades with their classes, the electives and the unassigned count', async () => {
    mockMe(READ)
    server.use(yearsHandler, countsHandler)
    renderApp('/registration/class-counts')
    expect(await screen.findByText('一年级(One)')).toBeInTheDocument()
    expect(screen.getByText('一年级甲(1A)')).toBeInTheDocument()
    expect(screen.getByText('一年级乙(1B)')).toBeInTheDocument()
    expect(screen.getByText('画画(Painting)')).toBeInTheDocument()
    expect(screen.getByText('Not placed yet: 2')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Students without a class' })).toHaveAttribute('href', '/registration/unassigned')
  })

  it('hides the auto-assign button without the auto permission', async () => {
    mockMe(READ)
    server.use(yearsHandler, countsHandler)
    renderApp('/registration/class-counts')
    await screen.findByText('一年级(One)')
    expect(screen.queryByRole('button', { name: 'Assign automatically' })).not.toBeInTheDocument()
  })

  it('auto-assigns and reports how many students were placed', async () => {
    mockMe([...READ, 'registration.assignments.auto'])
    let body: unknown = null
    server.use(
      csrf,
      yearsHandler,
      countsHandler,
      http.post('/api/v1/registration-office/auto-assign', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ assigned: 3, left: 1 })
      }),
    )
    renderApp('/registration/class-counts')
    await userEvent.click(await screen.findByRole('button', { name: 'Assign automatically' }))
    expect(await screen.findByText('Placed 3 students; 1 left for the registration office.')).toBeInTheDocument()
    expect(body).toEqual({ schoolYearId: 2 })
  })

  it('tells the officer when automatic assignment is off for the year (409)', async () => {
    mockMe([...READ, 'registration.assignments.auto'])
    server.use(csrf, yearsHandler, countsHandler, http.post('/api/v1/registration-office/auto-assign', () => problem(409, 'AUTO_ASSIGN_DISABLED')))
    renderApp('/registration/class-counts')
    await userEvent.click(await screen.findByRole('button', { name: 'Assign automatically' }))
    expect(await screen.findByText('Automatic class assignment is turned off for this school year.')).toBeInTheDocument()
  })

  it('is forbidden without the read permission', async () => {
    mockMe(['people.read'])
    renderApp('/registration/class-counts')
    expect(await screen.findByText(forbidden)).toBeInTheDocument()
  })
})

const queue = [
  { studentId: 8, englishName: 'Amy Chen', chineseName: '陈爱美', gradeId: 5, preferredType: 'S', reason: 'NEEDS_OFFICER' },
  { studentId: 9, englishName: 'Ben Chen', chineseName: null, gradeId: 5, preferredType: 'T', reason: 'FULL' },
  { studentId: 10, englishName: 'Cy Chen', chineseName: null, gradeId: null, preferredType: null, reason: 'NO_CLASS' },
]

describe('unassigned students', () => {
  it('lists each student with the reason and a link to the assignment page', async () => {
    mockMe(READ)
    server.use(
      yearsHandler,
      http.get('/api/v1/registration-office/unassigned', () => HttpResponse.json(queue)),
    )
    renderApp('/registration/unassigned')
    expect(await screen.findByText('Amy Chen')).toBeInTheDocument()
    expect(screen.getByText('Several classes fit; choose one.')).toBeInTheDocument()
    expect(screen.getByText('The class is full.')).toBeInTheDocument()
    expect(screen.getByText('No class matches this student.')).toBeInTheDocument()
    const links = screen.getAllByRole('link', { name: 'Assign' })
    expect(links[0]).toHaveAttribute('href', expect.stringContaining('/registration/students/8/assignment'))
    expect(links[0]).toHaveAttribute('href', expect.stringContaining('gradeId=5'))
  })

  it('says so when the queue is empty', async () => {
    mockMe(READ)
    server.use(
      yearsHandler,
      http.get('/api/v1/registration-office/unassigned', () => HttpResponse.json([])),
    )
    renderApp('/registration/unassigned')
    expect(await screen.findByText('Every registered student has a class.')).toBeInTheDocument()
  })

  it('is forbidden without the read permission', async () => {
    mockMe(['people.read'])
    renderApp('/registration/unassigned')
    expect(await screen.findByText(forbidden)).toBeInTheDocument()
  })
})

describe('assignment page', () => {
  const open = () => renderApp('/registration/students/8/assignment?gradeId=5&name=Amy%20Chen')

  it('saves the chosen class and elective', async () => {
    mockMe([...READ, 'registration.assignments.edit'])
    let body: unknown = null
    server.use(
      csrf,
      yearsHandler,
      countsHandler,
      http.put('/api/v1/registration-office/students/8/assignment', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ studentId: 8, gradeId: 5, schoolClassId: 11, electiveClassId: 70, warning: null })
      }),
    )
    open()
    const user = userEvent.setup()
    expect(await screen.findByText('Amy Chen')).toBeInTheDocument()
    await user.click(await screen.findByRole('combobox', { name: 'Class' }))
    await user.click(await screen.findByTitle('一年级甲(1A)'))
    await user.click(screen.getByRole('combobox', { name: 'Elective class' }))
    await user.click(await screen.findByTitle('画画(Painting)'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('The assignment was saved.')).toBeInTheDocument()
    expect(body).toEqual({ schoolYearId: 2, gradeId: 5, schoolClassId: 11, electiveClassId: 70 })
  })

  it('does not send the elective when the officer left it alone, so a paid elective is kept', async () => {
    mockMe([...READ, 'registration.assignments.edit'])
    let body: Record<string, unknown> = {}
    server.use(
      csrf,
      yearsHandler,
      countsHandler,
      http.put('/api/v1/registration-office/students/8/assignment', async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ studentId: 8, gradeId: 5, schoolClassId: 11, electiveClassId: 70, warning: null })
      }),
    )
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('combobox', { name: 'Class' }))
    await user.click(await screen.findByTitle('一年级甲(1A)'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('The assignment was saved.')).toBeInTheDocument()
    expect(body).toEqual({ schoolYearId: 2, gradeId: 5, schoolClassId: 11 })
  })

  it('warns when the class is over its capacity but still saved', async () => {
    mockMe([...READ, 'registration.assignments.edit'])
    server.use(
      csrf,
      yearsHandler,
      countsHandler,
      http.put('/api/v1/registration-office/students/8/assignment', () => HttpResponse.json({ studentId: 8, gradeId: 5, schoolClassId: 11, electiveClassId: null, warning: 'OVER_CAPACITY' })),
    )
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('combobox', { name: 'Class' }))
    await user.click(await screen.findByTitle('一年级甲(1A)'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('The assignment was saved, but the class is now over its capacity.')).toBeInTheDocument()
  })

  it('shows a message when the server rejects the choice (422)', async () => {
    mockMe([...READ, 'registration.assignments.edit'])
    server.use(
      csrf,
      yearsHandler,
      countsHandler,
      http.put('/api/v1/registration-office/students/8/assignment', () => problem(422, 'VALIDATION_ERROR', ['class is not in this grade'])),
    )
    open()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('combobox', { name: 'Class' }))
    await user.click(await screen.findByTitle('一年级乙(1B)'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('That class cannot be used for this student. Please choose another.')).toBeInTheDocument()
  })

  it('shows Not found for an unknown student (404)', async () => {
    mockMe([...READ, 'registration.assignments.edit'])
    server.use(csrf, yearsHandler, countsHandler, http.put('/api/v1/registration-office/students/8/assignment', () => problem(404, 'NOT_FOUND')))
    open()
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByText(/not found/i)).toBeInTheDocument())
  })

  it('is forbidden without the edit permission', async () => {
    mockMe(READ)
    open()
    expect(await screen.findByText(forbidden)).toBeInTheDocument()
  })
})
