// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  StudioWorkflowCreateTicket,
  StudioWorkflowRunRequest
} from '../../../../shared/agent-studio/studio-workflow-execution'
import { useAppStore } from '@/store'
import { useWorkflowTicketLaunch } from './use-workflow-ticket-launch'
import {
  bindTicket,
  launchRequest,
  planHash,
  runFixture,
  ticketFixture
} from './workflow-ticket-test-fixtures'

let ticket = ticketFixture()
let run: ReturnType<typeof runFixture> | null = null
let ticketChanged = () => {}
let directoryChanged = () => {}
const stopTicket = vi.fn()
const stopDirectory = vi.fn()
const api = {
  createTicketV2: vi.fn(async (_request: StudioWorkflowCreateTicket) => ticket),
  getTicketV2: vi.fn(async () => ticket),
  get: vi.fn(async () => run),
  onTicketChangedV2: vi.fn((listener: () => void) => {
    ticketChanged = listener
    return stopTicket
  }),
  previewStartV2: vi.fn(async (_request: StudioWorkflowRunRequest) => ({
    ready: true,
    reasons: [],
    previewHash: planHash,
    directoryRevision: 2,
    targets: []
  })),
  startV2: vi.fn(async (request: { workflowRunId: string }) => {
    run = runFixture(request.workflowRunId)
    ticket = bindTicket(run)
    return run
  })
}
beforeEach(() => {
  vi.clearAllMocks()
  ticket = ticketFixture()
  run = null
  useAppStore.setState({ workflowTicketLaunchDrafts: [] })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      workflow: api,
      managedAgents: {
        onDirectoryChanged: (listener: () => void) => {
          directoryChanged = listener
          return stopDirectory
        }
      }
    }
  })
})
afterEach(cleanup)
async function create() {
  const hook = renderHook(useWorkflowTicketLaunch)
  act(() => hook.result.current.createNew(launchRequest))
  await waitFor(() => expect(hook.result.current.ticket?.ticketId).toBe('ticket'))
  await waitFor(() => expect(hook.result.current.busy).toBe(false))
  return hook
}
describe('original workflow ticket launch', () => {
  it('creates once, waits on original events, previews and explicitly starts with stable original identity', async () => {
    ticket = ticketFixture({ status: 'waiting', waitingReason: 'workspace_preparing' })
    const hook = await create()
    expect(api.startV2).not.toHaveBeenCalled()
    const entry = hook.result.current.draft
    expect(entry).toBeTruthy()
    ticket = ticketFixture({
      updatedAt: '2026-11-01T00:01:00Z',
      workspaces: [{ hostId: 'host', workspaceId: 'ws', workspacePath: '/workspace' }]
    })
    act(() => ticketChanged())
    await waitFor(() => expect(hook.result.current.ticket?.workspaces?.[0]?.workspaceId).toBe('ws'))
    await act(async () => hook.result.current.inspect())
    expect(api.startV2).not.toHaveBeenCalled()
    expect(api.previewStartV2).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowRunId: entry?.workflowRunId,
        correlationId: 'ticket',
        ticketId: 'ticket',
        expectedTicketUpdatedAt: ticket.updatedAt
      })
    )
    expect(api.previewStartV2.mock.calls[0]?.[0]).not.toHaveProperty('executionAuthority')
    await act(async () => {
      await Promise.all([hook.result.current.start(), hook.result.current.start()])
    })
    expect(api.createTicketV2).toHaveBeenCalledTimes(1)
    expect(api.startV2).toHaveBeenCalledTimes(1)
    expect(hook.result.current.run?.workflowRunId).toBe(entry?.workflowRunId)
    hook.unmount()
    expect(stopTicket).toHaveBeenCalled()
    expect(stopDirectory).toHaveBeenCalled()
  })
  it('retains an unknown create identity across navigation and scopes without retrying automatically', async () => {
    api.createTicketV2.mockRejectedValueOnce(new Error('response_lost'))
    const first = renderHook(useWorkflowTicketLaunch)
    act(() => first.result.current.createNew(launchRequest))
    await waitFor(() => expect(first.result.current.error).toBe('response_lost'))
    const held = first.result.current.draft
    first.unmount()
    const next = renderHook(useWorkflowTicketLaunch)
    act(() =>
      next.result.current.createNew({ ...launchRequest, projectId: 'other', title: 'Other' })
    )
    await waitFor(() => expect(next.result.current.busy).toBe(false))
    act(() => next.result.current.createNew(launchRequest))
    expect(next.result.current.draft?.request.requestId).toBe(held?.request.requestId)
    expect(api.createTicketV2).toHaveBeenCalledTimes(2)
    act(() => next.result.current.retryCreate())
    await waitFor(() => expect(api.createTicketV2).toHaveBeenCalledTimes(3))
    expect(api.createTicketV2.mock.calls[2]?.[0]).toEqual(api.createTicketV2.mock.calls[0]?.[0])
    expect(useAppStore.getState().workflowTicketLaunchDrafts).toHaveLength(2)
  })
  it('invalidates directory and ticket source changes and requires another preview before start', async () => {
    const hook = await create()
    await act(async () => hook.result.current.inspect())
    act(() => directoryChanged())
    expect(hook.result.current.preview).toBeNull()
    await act(async () => hook.result.current.start())
    expect(api.startV2).not.toHaveBeenCalled()
    await act(async () => hook.result.current.inspect())
    ticket = ticketFixture({ updatedAt: '2026-11-01T00:02:00Z' })
    await act(async () => hook.result.current.start())
    expect(hook.result.current.error).toBe('workflow_preview_source_changed')
    expect(hook.result.current.preview).toBeNull()
    expect(api.startV2).not.toHaveBeenCalled()
  })
  it('keeps an unconfirmed registered run and recovers the original run without another SDK dispatch', async () => {
    const hook = await create()
    const id = hook.result.current.draft?.workflowRunId
    if (!id) {
      throw new Error('missing run identity')
    }
    await act(async () => hook.result.current.inspect())
    ticket = bindTicket(runFixture(id))
    await act(async () => hook.result.current.start())
    expect(hook.result.current.error).toBe('workflow_start_result_unconfirmed')
    expect(api.startV2).not.toHaveBeenCalled()
    run = runFixture(id)
    await act(async () => hook.result.current.refresh())
    expect(hook.result.current.run?.workflowRunId).toBe(id)
    expect(api.createTicketV2).toHaveBeenCalledTimes(1)
    expect(api.startV2).not.toHaveBeenCalled()
  })
  it('keeps the original run identity after a lost start response and never redispatches a registered attempt', async () => {
    const hook = await create()
    const id = hook.result.current.draft?.workflowRunId
    if (!id) {
      throw new Error('missing identity')
    }
    api.startV2.mockImplementationOnce(async (request) => {
      ticket = bindTicket(runFixture(request.workflowRunId))
      throw new Error('start_response_lost')
    })
    await act(async () => hook.result.current.inspect())
    await act(async () => hook.result.current.start())
    expect(hook.result.current.error).toBe('start_response_lost')
    expect(hook.result.current.draft?.workflowRunId).toBe(id)
    expect(hook.result.current.run).toBeNull()
    await act(async () => hook.result.current.inspect())
    await act(async () => hook.result.current.start())
    expect(api.startV2).toHaveBeenCalledTimes(1)
    expect(hook.result.current.error).toBe('workflow_start_result_unconfirmed')
    run = runFixture(id)
    await act(async () => hook.result.current.refresh())
    expect(hook.result.current.run?.workflowRunId).toBe(id)
    expect(api.startV2).toHaveBeenCalledTimes(1)
  })
})
