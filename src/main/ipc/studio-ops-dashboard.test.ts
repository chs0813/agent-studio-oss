import { beforeEach, expect, it, vi } from 'vitest'
import { setTrustedBrowserRendererWebContentsId } from './browser-renderer-trust'
import { emptyDashboard } from '../../shared/studio-ops-dashboard.fixture'
import { getDefaultSettings } from '../../shared/constants'
import { createEmptyRateLimitState } from '../../shared/rate-limit-state-factory'
const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  removeHandler: vi.fn(),
  once: vi.fn(),
  read: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  close: vi.fn(),
  refreshUsage: vi.fn(),
  getUsage: vi.fn(),
  usageSubscribe: vi.fn(),
  history: vi.fn(),
  readMeasurements: vi.fn()
}))
vi.mock('electron', () => ({
  app: { once: mocks.once },
  ipcMain: { handle: mocks.handle, removeHandler: mocks.removeHandler }
}))
vi.mock('../usage/session-usage-service', () => ({
  SessionUsageService: class {
    read = mocks.readMeasurements
    close = vi.fn()
  }
}))
vi.mock('../agent-hooks/server', () => ({ agentHookServer: {} }))
vi.mock('../studio-ops/studio-dashboard-service', () => ({
  StudioDashboardService: class {
    read = mocks.read
    subscribe = mocks.subscribe
    close = mocks.close
  }
}))
vi.mock('../studio-ops/studio-workflow-node-history', () => ({
  readStudioWorkflowNodeHistory: mocks.history
}))
import { registerStudioDashboardHandlers } from './studio-ops-dashboard'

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
beforeEach(() => {
  vi.resetAllMocks()
  setTrustedBrowserRendererWebContentsId(7)
  mocks.subscribe.mockReturnValue(mocks.unsubscribe)
  mocks.read.mockResolvedValue(emptyDashboard())
  mocks.readMeasurements.mockReturnValue({
    scannedAt: null,
    scanning: false,
    failed: false,
    rows: [],
    unavailableSystems: ['grok']
  })
  mocks.refreshUsage.mockResolvedValue(undefined)
  mocks.usageSubscribe.mockReturnValue(() => {})
  const pending = { revision: 0, items: [], unavailableSources: [] }
  registerStudioDashboardHandlers({
    store: {
      getManagedAgentInstances: () => [],
      getSettings: () => getDefaultSettings('/tmp'),
      onSettingsChanged: () => () => {},
      onManagedAgentDirectoryChanged: () => () => {}
    },
    rooms: null,
    usage: {
      refresh: mocks.refreshUsage,
      subscribe: mocks.usageSubscribe,
      getStudioUsage: mocks.getUsage,
      getSessionModel: () => null
    },
    queue: { listActivity: () => [], subscribeAll: () => () => {} },
    pending: { read: async () => pending, snapshot: () => pending, subscribe: () => () => {} },
    quota: { getState: createEmptyRateLimitState, onStateChange: () => () => {} }
  })
})
function snapshotHandler() {
  const row = mocks.handle.mock.calls.find(([name]) => name === 'studioDashboard:getSnapshot')
  if (!row) {
    throw new Error('snapshot_handler_missing')
  }
  return row[1]
}
it('rejects subframes before exposing execution or ticket data', async () => {
  await expect(snapshotHandler()({ ...renderer(), senderFrame: {} })).rejects.toThrow(
    'ipc_untrusted_renderer'
  )
  expect(mocks.read).not.toHaveBeenCalled()
})
it('rejects a page that navigated while the first snapshot was loading', async () => {
  let resolve: (value: unknown) => void = () => {}
  mocks.read.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done
      })
  )
  const event = renderer()
  const result = snapshotHandler()(event)
  event.sender.getURL.mockReturnValue('https://outside.example/')
  resolve(emptyDashboard())
  await expect(result).rejects.toThrow('ipc_untrusted_renderer')
  mocks.subscribe.mock.calls[0][0]({ revision: 2, changed: {} })
  expect(event.sender.send).not.toHaveBeenCalled()
})
it('pushes only to the registered page and cleans up listeners on quit', async () => {
  const event = renderer()
  await snapshotHandler()(event)
  const update = { revision: 2, observedAt: '', changed: { tickets: [] } }
  mocks.subscribe.mock.calls[0][0](update)
  expect(event.sender.send).toHaveBeenCalledWith('studioDashboard:changed', update)
  event.sender.once.mock.calls[0][1]()
  mocks.subscribe.mock.calls[0][0](update)
  expect(event.sender.send).toHaveBeenCalledOnce()
  mocks.once.mock.calls[0][1]()
  expect(mocks.close).toHaveBeenCalledOnce()
  expect(mocks.unsubscribe).toHaveBeenCalledOnce()
})

it('rejects untrusted inspection and diagnostic requests before any owner access', async () => {
  const event = { ...renderer(), senderFrame: {} }
  for (const channel of ['studioDashboard:getEvent', 'studioDashboard:exportDiagnostics']) {
    const handler = mocks.handle.mock.calls.find(([name]) => name === channel)?.[1]
    expect(() => handler(event, '2026-10-31')).toThrow('ipc_untrusted_renderer')
  }
  const inspect = mocks.handle.mock.calls.find(
    ([name]) => name === 'studioDashboard:runInspection'
  )?.[1]
  await expect(inspect(event)).rejects.toThrow('ipc_untrusted_renderer')
})

it('validates usage scope and refresh before scanning local transcripts', async () => {
  const read = mocks.handle.mock.calls.find(([name]) => name === 'studioDashboard:getUsage')?.[1]
  await expect(read({ ...renderer(), senderFrame: {} }, '7d')).rejects.toThrow(
    'ipc_untrusted_renderer'
  )
  await expect(read(renderer(), '../other')).rejects.toThrow()
  await expect(read(renderer(), '7d', 'true')).rejects.toThrow()
  expect(mocks.refreshUsage).not.toHaveBeenCalled()
  mocks.getUsage.mockReturnValue({ rows: [] })
  await expect(read(renderer(), '30d', true)).resolves.toEqual({ rows: [] })
  expect(mocks.refreshUsage).toHaveBeenCalledWith(true)
  expect(mocks.getUsage).toHaveBeenCalledWith([], '30d', false)
})
it('does not expose usage after renderer navigation during a scan', async () => {
  let finish: () => void = () => {}
  mocks.refreshUsage.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )
  const read = mocks.handle.mock.calls.find(([name]) => name === 'studioDashboard:getUsage')?.[1]
  const event = renderer()
  const result = read(event, '7d')
  event.sender.getURL.mockReturnValue('https://outside.example/')
  finish()
  await expect(result).rejects.toThrow('ipc_untrusted_renderer')
  expect(mocks.getUsage).not.toHaveBeenCalled()
})

it('guards strict workflow history before owner access and after navigation', async () => {
  const handler = mocks.handle.mock.calls.find(
    ([name]) => name === 'studioDashboard:getWorkflowNodeHistory'
  )?.[1]
  const input = { ticketId: 'ticket', runId: 'run', nodeId: 'node' }
  await expect(handler({ ...renderer(), senderFrame: {} }, input)).rejects.toThrow(
    'ipc_untrusted_renderer'
  )
  expect(mocks.history).not.toHaveBeenCalled()
  const event = renderer()
  mocks.history.mockImplementation(async () => {
    event.sender.getURL.mockReturnValue('https://untrusted.example')
    return { available: false, reason: 'workflow_history_not_found' }
  })
  await expect(handler(event, input)).rejects.toThrow('ipc_untrusted_renderer')
})

it('routes the panel only through numeric measurements without requesting dialogue, history, or the old transcript refresh', () => {
  const handler = mocks.handle.mock.calls.find(
    ([name]) => name === 'studioDashboard:getMeasurements'
  )?.[1]
  expect(handler).toBeTypeOf('function')
  const result = handler(renderer(), 'today', { read: 0.1, write: 2, output: 5 }, false)
  expect(result).toMatchObject({ rows: [], unavailableSystems: ['grok'] })
  expect(mocks.readMeasurements).toHaveBeenCalledWith(
    [],
    'today',
    { read: 0.1, write: 2, output: 5 },
    false
  )
  expect(mocks.refreshUsage).not.toHaveBeenCalled()
  expect(mocks.getUsage).not.toHaveBeenCalled()
  expect(mocks.history).not.toHaveBeenCalled()
})
it('rejects untrusted measurement readers and invalid cost coefficients before starting a measurement', () => {
  const handler = mocks.handle.mock.calls.find(
    ([name]) => name === 'studioDashboard:getMeasurements'
  )?.[1]
  expect(() =>
    handler({ ...renderer(), senderFrame: {} }, 'today', { read: 0.1, write: 2, output: 5 })
  ).toThrow('ipc_untrusted_renderer')
  expect(() => handler(renderer(), 'today', { read: -1, write: 2, output: 5 })).toThrow()
  expect(mocks.readMeasurements).not.toHaveBeenCalled()
})
