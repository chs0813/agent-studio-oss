import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setTrustedBrowserRendererWebContentsId } from './browser-renderer-trust'
const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  removeHandler: vi.fn(),
  once: vi.fn(),
  read: vi.fn(),
  hooks: vi.fn(),
  unsubscribe: vi.fn(),
  queue: vi.fn()
}))
vi.mock('electron', () => ({
  app: { once: mocks.once },
  ipcMain: { handle: mocks.handle, removeHandler: mocks.removeHandler }
}))
vi.mock('../agent-hooks/server', () => ({
  agentHookServer: { getStatusSnapshot: () => [], subscribeStatusRowMutations: mocks.hooks }
}))
vi.mock('../studio-ops/studio-agent-activity', () => ({ readStudioAgentActivity: mocks.read }))
import { registerStudioAgentActivityHandlers } from './studio-agent-activity'
function renderer() {
  const mainFrame = {}
  return {
    senderFrame: mainFrame,
    sender: {
      id: 7,
      mainFrame,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: vi.fn(() => 'file:///studio/index.html'),
      once: vi.fn(),
      send: vi.fn()
    }
  }
}
afterEach(() => vi.useRealTimers())
beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  setTrustedBrowserRendererWebContentsId(7)
  mocks.read.mockReturnValue([])
  mocks.hooks.mockReturnValue(mocks.unsubscribe)
  mocks.queue.mockReturnValue(mocks.unsubscribe)
  registerStudioAgentActivityHandlers(
    { getManagedAgentInstances: () => [], onManagedAgentDirectoryChanged: () => mocks.unsubscribe },
    null,
    { listActivity: () => [], subscribeAll: mocks.queue }
  )
})
it('rejects subframes before reading locations', () => {
  expect(() => mocks.handle.mock.calls[0][1]({ ...renderer(), senderFrame: {} })).toThrow(
    'ipc_untrusted_renderer'
  )
  expect(mocks.read).not.toHaveBeenCalled()
})
it('coalesces owner changes and stops sending after navigation or shutdown', async () => {
  const event = renderer()
  mocks.handle.mock.calls[0][1](event)
  mocks.read.mockReturnValue([{ agentId: 'agent', state: 'working' }])
  for (let i = 0; i < 3; i++) {
    mocks.hooks.mock.calls[0][0]()
  }
  await vi.advanceTimersByTimeAsync(250)
  expect(mocks.read).toHaveBeenCalledTimes(2)
  expect(event.sender.send).toHaveBeenCalledTimes(1)
  event.sender.getURL.mockReturnValue('https://outside.example/')
  mocks.read.mockReturnValue([])
  mocks.queue.mock.calls[0][0]()
  await vi.advanceTimersByTimeAsync(250)
  expect(event.sender.send).toHaveBeenCalledTimes(1)
  mocks.once.mock.calls[0][1]()
  mocks.queue.mock.calls[0][0]()
  await vi.advanceTimersByTimeAsync(250)
  expect(mocks.unsubscribe).toHaveBeenCalledTimes(3)
  expect(mocks.removeHandler).toHaveBeenCalledWith('studioAgentActivity:getSnapshot')
  expect(mocks.read).toHaveBeenCalledTimes(3)
})
it('retains the last snapshot as unavailable when its owner cannot be read', () => {
  mocks.read.mockReturnValue([{ agentId: 'agent', state: 'working' }])
  const first = mocks.handle.mock.calls[0][1](renderer())
  mocks.read.mockImplementation(() => {
    throw new Error('owner_unavailable')
  })
  expect(mocks.handle.mock.calls[0][1](renderer())).toMatchObject({
    items: first.items,
    unavailable: true,
    revision: first.revision + 1
  })
})
