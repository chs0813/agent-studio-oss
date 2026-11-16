// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { StudioAgentActivitySnapshot } from '../../../../shared/studio-agent-activity'
import { useStudioAgentActivity } from './use-studio-agent-activity'
const original = window.api
afterEach(() => {
  cleanup()
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})

it('shares one subscription and does not rewind a push with a slow initial snapshot', async () => {
  let pushed: (snapshot: StudioAgentActivitySnapshot) => void = () => {}
  let resolve: (snapshot: StudioAgentActivitySnapshot) => void = () => {}
  const close = vi.fn()
  const onChanged = vi.fn((listener: typeof pushed) => {
    pushed = listener
    return close
  })
  const getSnapshot = vi.fn(
    () =>
      new Promise<StudioAgentActivitySnapshot>((done) => {
        resolve = done
      })
  )
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { studioAgentActivity: { onChanged, getSnapshot } }
  })
  const first = renderHook(useStudioAgentActivity)
  const second = renderHook(useStudioAgentActivity)
  act(() => pushed({ revision: 2, items: [], unavailable: false }))
  await act(async () => resolve({ revision: 1, items: [], unavailable: true }))
  await waitFor(() => expect(first.result.current.revision).toBe(2))
  expect(second.result.current.unavailable).toBe(false)
  expect(onChanged).toHaveBeenCalledOnce()
  expect(getSnapshot).toHaveBeenCalledOnce()
  first.unmount()
  expect(close).not.toHaveBeenCalled()
  second.unmount()
  expect(close).toHaveBeenCalledOnce()
})
