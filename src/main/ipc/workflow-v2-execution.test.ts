import { beforeEach, expect, it, vi } from 'vitest'
import { registerWorkflowV2ExecutionHandlers } from './workflow-v2-execution'

const state = vi.hoisted(() => ({
  trusted: false,
  handlers: new Map<string, (event: unknown, input: unknown) => Promise<unknown>>()
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, input: unknown) => Promise<unknown>) =>
      state.handlers.set(channel, handler)
  }
}))
vi.mock('./browser-renderer-trust', () => ({
  requireTrustedBrowserRenderer: () => {
    if (!state.trusted) {
      throw new Error('untrusted_renderer')
    }
  }
}))
beforeEach(() => {
  state.trusted = false
  state.handlers.clear()
})
const channels = [
  'workflow:v2CreateTicket',
  'workflow:v2PreviewStart',
  'workflow:v2Start',
  'workflow:v2GetTicket'
]
it.each(channels)('guards %s before touching original business owners', async (channel) => {
  const owner = {
    createTicket: vi.fn(),
    preview: vi.fn(),
    start: vi.fn(),
    ownsRun: vi.fn(),
    getTicket: vi.fn(),
    subscribeTickets: vi.fn(() => () => {})
  }
  registerWorkflowV2ExecutionHandlers(owner)
  const handler = state.handlers.get(channel)
  if (!handler) {
    throw new Error('missing handler')
  }
  await expect(handler({}, {})).rejects.toThrow('untrusted_renderer')
  expect(owner.createTicket).not.toHaveBeenCalled()
  expect(owner.preview).not.toHaveBeenCalled()
  expect(owner.start).not.toHaveBeenCalled()
})
it.each(channels)('reports unavailable original owner for %s', async (channel) => {
  state.trusted = true
  registerWorkflowV2ExecutionHandlers(null)
  const handler = state.handlers.get(channel)
  if (!handler) {
    throw new Error('missing handler')
  }
  await expect(handler({}, {})).rejects.toThrow('studio_workflow_execution_unavailable')
})

it('subscribes to the original ticket owner and disposes renderer listeners on unsubscribe and teardown', async () => {
  state.trusted = true
  let changed = () => {}
  const remove = vi.fn()
  const owner = {
    createTicket: vi.fn(),
    preview: vi.fn(),
    start: vi.fn(),
    ownsRun: vi.fn(),
    getTicket: vi.fn(),
    subscribeTickets: vi.fn((listener: () => void) => {
      changed = listener
      return remove
    })
  }
  const close = registerWorkflowV2ExecutionHandlers(owner)
  const sender = {
    id: 1,
    isDestroyed: () => false,
    send: vi.fn(),
    once: vi.fn(),
    removeListener: vi.fn()
  }
  const subscribe = state.handlers.get('workflow:v2SubscribeTickets')
  const unsubscribe = state.handlers.get('workflow:v2UnsubscribeTickets')
  if (!subscribe || !unsubscribe) {
    throw new Error('missing ticket subscription')
  }
  await subscribe({ sender }, {})
  changed()
  expect(sender.send).toHaveBeenCalledExactlyOnceWith('workflow:v2TicketChanged')
  await unsubscribe({ sender }, {})
  expect(remove).toHaveBeenCalledOnce()
  await subscribe({ sender }, {})
  close()
  expect(remove).toHaveBeenCalledTimes(2)
  expect(sender.removeListener).toHaveBeenCalledTimes(2)
})
