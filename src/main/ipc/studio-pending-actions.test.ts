import { beforeEach, expect, it, vi } from 'vitest'
import { setTrustedBrowserRendererWebContentsId } from './browser-renderer-trust'
import type { StudioPendingActionsUpdate } from '../../shared/studio-pending-actions'
import { getDefaultSettings } from '../../shared/constants'

const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  removeHandler: vi.fn(),
  once: vi.fn(),
  read: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  close: vi.fn(),
  sources: vi.fn(),
  settingsCleanup: vi.fn()
}))
vi.mock('electron', () => ({
  app: { once: mocks.once },
  ipcMain: { handle: mocks.handle, removeHandler: mocks.removeHandler }
}))
vi.mock('../agent-hooks/server', () => ({ agentHookServer: {} }))
vi.mock('./native-chat-session-adapters', () => ({
  nativeApprovalInbox: {},
  nativeSessionAdapters: { onEvent: vi.fn() }
}))
vi.mock('../studio-ops/studio-pending-action-sources', () => ({
  studioPendingActionSources: mocks.sources
}))
vi.mock('./studio-pending-action-notifications', () => ({
  createPendingActionNotifications: () => ({
    update: vi.fn(),
    settingsChanged: vi.fn(),
    close: vi.fn()
  })
}))
vi.mock('../studio-ops/studio-pending-actions', () => ({
  StudioPendingActions: class {
    read = mocks.read
    snapshot = () => ({ revision: 0, items: [], unavailableSources: [] })
    subscribe = mocks.subscribe
    close = mocks.close
  }
}))

import { registerStudioPendingActionHandlers } from './studio-pending-actions'

function renderer() {
  const mainFrame = {}
  const sender = {
    id: 7,
    mainFrame,
    isDestroyed: vi.fn(() => false),
    getType: () => 'window',
    getURL: vi.fn(() => 'file:///studio/index.html'),
    once: vi.fn(),
    send: vi.fn()
  }
  return { sender, senderFrame: mainFrame }
}

beforeEach(() => {
  vi.resetAllMocks()
  setTrustedBrowserRendererWebContentsId(7)
  mocks.subscribe.mockReturnValue(mocks.unsubscribe)
  mocks.read.mockResolvedValue({ revision: 0, items: [], unavailableSources: [] })
  registerStudioPendingActionHandlers(
    {
      onSettingsChanged: () => mocks.settingsCleanup,
      getSettings: () => getDefaultSettings('/tmp'),
      getManagedAgentInstances: () => []
    },
    null,
    { listQuotaRecoveryCandidates: () => [], subscribeAll: () => () => {} }
  )
})

it('rejects subframes before exposing or reading approval content', async () => {
  const event = renderer()
  await expect(mocks.handle.mock.calls[0][1]({ ...event, senderFrame: {} })).rejects.toThrow(
    'ipc_untrusted_renderer'
  )
  expect(mocks.read).not.toHaveBeenCalled()
  expect(event.sender.once).not.toHaveBeenCalled()
})

it('drops a renderer that navigates while its snapshot is loading', async () => {
  const event = renderer()
  let resolve: (value: unknown) => void = () => {}
  mocks.read.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done
      })
  )
  const result = mocks.handle.mock.calls[0][1](event)
  event.sender.getURL.mockReturnValue('https://outside.example/')
  resolve({ revision: 0, items: [], unavailableSources: [] })
  await expect(result).rejects.toThrow('ipc_untrusted_renderer')
  mocks.subscribe.mock.calls[0][0]({ revision: 1 })
  expect(event.sender.send).not.toHaveBeenCalled()
})

it('pushes only to the current trusted page and cleans up on destruction and shutdown', async () => {
  const event = renderer()
  await mocks.handle.mock.calls[0][1](event)
  const update: StudioPendingActionsUpdate = {
    revision: 1,
    upserted: [],
    removed: [],
    unavailableSources: []
  }
  mocks.subscribe.mock.calls[0][0](update)
  expect(event.sender.send).toHaveBeenCalledWith('studioPendingActions:changed', update)
  event.sender.once.mock.calls[0][1]()
  mocks.subscribe.mock.calls[0][0](update)
  expect(event.sender.send).toHaveBeenCalledTimes(1)
  await mocks.handle.mock.calls[0][1](event)
  event.sender.getURL.mockReturnValue('https://outside.example/')
  mocks.subscribe.mock.calls[0][0](update)
  expect(event.sender.send).toHaveBeenCalledTimes(1)
  mocks.once.mock.calls[0][1]()
  expect(mocks.unsubscribe).toHaveBeenCalledOnce()
  expect(mocks.close).toHaveBeenCalledOnce()
  expect(mocks.removeHandler).toHaveBeenCalledWith('studioPendingActions:getSnapshot')
})
