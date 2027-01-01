import { fireEvent, screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { mockMe, renderApp } from '../../test/render'
import { server } from '../../test/server'

const years = http.get('/api/v1/school-years/names', () => HttpResponse.json([{ id: 2, name: '2097-2098', endDate: '2098-06-30' }]))

describe('downloads', () => {
  it('offers only what the user may download', async () => {
    mockMe(['documents.fire_drill', 'exports.activity'])
    server.use(years)
    renderApp('/downloads')
    expect(await screen.findByRole('link', { name: 'Fire drill form (PDF)' })).toHaveAttribute('href', '/api/v1/documents/fire-drill-form.pdf')
    expect(screen.getByRole('link', { name: 'Students by class (CSV)' })).toHaveAttribute('href', '/api/v1/exports/activity/students-by-class')
    expect(screen.queryByRole('link', { name: 'MailChimp import (CSV)' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Picture taking form (PDF)' })).not.toBeInTheDocument()
    expect(screen.getByText('Downloads', { selector: 'h3' })).toBeInTheDocument()
  })

  it('puts the chosen school year and age range into the links', async () => {
    mockMe(['exports.registration'])
    server.use(years)
    renderApp('/downloads')
    const byAge = 'Contact list by age (CSV)'
    // No link until the range is complete.
    expect(await screen.findByText(byAge)).not.toHaveAttribute('href')
    for (const [label, value] of [['Born from year', '2010'], ['Born from month', '12'], ['Born to year', '2012'], ['Born to month', '11']]) {
      fireEvent.change(screen.getByRole('spinbutton', { name: label }), { target: { value } })
    }
    expect(screen.getByRole('link', { name: byAge })).toHaveAttribute('href', '/api/v1/exports/registration/contact-by-age?fromYear=2010&fromMonth=12&toYear=2012&toMonth=11')
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'School year' }))
    fireEvent.click(await screen.findByTitle('2097-2098'))
    expect(screen.getByRole('link', { name: 'Students by zip code (CSV)' })).toHaveAttribute('href', '/api/v1/exports/registration/count-by-zip?schoolYearId=2')
    expect(screen.getByRole('link', { name: 'All home phone numbers (CSV)' })).toHaveAttribute('href', '/api/v1/exports/registration/home-phones')
  })

  it('is forbidden to someone with nothing to download', async () => {
    mockMe(['people.read'])
    renderApp('/downloads')
    expect(await screen.findByText(/don't have access to this page/)).toBeInTheDocument()
  })
})
