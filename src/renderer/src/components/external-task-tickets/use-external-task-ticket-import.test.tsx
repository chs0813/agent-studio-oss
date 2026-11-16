// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { dashboardTicket } from '../../../../shared/studio-ops-dashboard.fixture'
import type { StudioExternalTaskImport } from '../../../../shared/studio-external-task-ticket'
import { externalImport } from './external-task-ticket.fixture'
import { useExternalTaskTicketImport } from './use-external-task-ticket-import'

beforeEach(() => useAppStore.setState({ externalTaskTicketDrafts: [] }))
afterEach(cleanup)
it('preserves the full original source while choosing an independent registered execution Project and only imports once', async () => {
  const create = vi.fn(async (_request: StudioExternalTaskImport) => dashboardTicket())
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { importExternalTaskTicket: create } }
  })
  const hook = renderHook(() => useExternalTaskTicketImport(externalImport))
  await act(async () => {
    await Promise.all([
      hook.result.current.submit(externalImport),
      hook.result.current.submit(externalImport)
    ])
  })
  expect(create).toHaveBeenCalledExactlyOnceWith(externalImport)
  expect(create.mock.calls[0]?.[0].sourceContext).toEqual(externalImport.sourceContext)
  expect(hook.result.current.ticket?.ticketId).toBe('ticket')
})
it('retains unknown conversion across routes and retries the same original request explicitly', async () => {
  const create = vi
    .fn(async (_request: StudioExternalTaskImport) => dashboardTicket())
    .mockRejectedValueOnce(new Error('response_lost'))
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { importExternalTaskTicket: create } }
  })
  const first = renderHook(() => useExternalTaskTicketImport(externalImport))
  await act(async () => first.result.current.submit(externalImport))
  expect(first.result.current.error).toBe('response_lost')
  first.unmount()
  const next = renderHook(() => useExternalTaskTicketImport(externalImport))
  expect(create).toHaveBeenCalledTimes(1)
  expect(next.result.current.draft?.request).toEqual(externalImport)
  await act(async () =>
    next.result.current.submit({
      ...externalImport,
      department: 'Changed',
      projectRef: { projectId: 'other', repoId: 'other' }
    })
  )
  expect(create.mock.calls[1]?.[0]).toEqual(externalImport)
  await waitFor(() => expect(next.result.current.ticket?.ticketId).toBe('ticket'))
})
