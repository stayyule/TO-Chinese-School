import '@testing-library/jest-dom/vitest'
import { configure } from '@testing-library/react'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { resetCsrfToken } from '../api/client'
import { server } from './server'

// AntD pages render slowly in jsdom and the date-heavy forms type dozens of fields: the 1 s default for findBy/waitFor (the first render of a file also pays the cold module load)
// made whole-suite runs flaky on a busy machine. A real failure still fails, only later.
configure({ asyncUtilTimeout: 10_000 })

// Unhandled requests fail the test instead of silently hitting the network.
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  server.resetHandlers()
  resetCsrfToken()
})
afterAll(() => server.close())

// jsdom lacks matchMedia, which Ant Design's responsive hooks call.
if (!window.matchMedia) {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList
}

// jsdom lacks ResizeObserver, which Ant Design's Menu (rendered by AppLayout) observes.
if (!('ResizeObserver' in globalThis)) {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver
}

// jsdom does not implement getComputedStyle(el, pseudoElement), which Ant Design's Table calls to measure scrollbars.
const realGetComputedStyle = window.getComputedStyle.bind(window)
window.getComputedStyle = (element: Element) => realGetComputedStyle(element)
