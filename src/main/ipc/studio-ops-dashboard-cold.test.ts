import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../shared/constants'
import { createEmptyRateLimitState } from '../../shared/rate-limit-state-factory'
import { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { setTrustedBrowserRendererWebContentsId } from './browser-renderer-trust'
import type { RuntimeClientEvent } from '../../shared/runtime-client-events'
const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  quit: new Array<() => void>(),
  path: ''
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (...args: unknown[]) => unknown) =>
      mocks.handlers.set(name, handler),
    removeHandler: vi.fn()
  },
  app: {
    getPath: () => mocks.path,
    once: (_name: string, callback: () => void) => mocks.quit.push(callback)
  }
}))
vi.mock('../agent-hooks/server', () => ({
  agentHookServer: { getStatusSnapshot: () => [], subscribeStatusRowMutations: () => () => {} }
}))
vi.mock('../startup/studio-orchestration-owner', () => ({
  readStudioOrchestrationOwner: () => null
}))
import { registerStudioDashboardHandlers } from './studio-ops-dashboard'

it('registered trusted WP6 IPC recovers current original owner and subscribes automation changes without polling', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-u5-ipc-'))
  mocks.path = directory
  let current: RoomV2Runtime | null = null
  const room = new RoomV2Runtime(directory, { messages: [], agents: [] })
  let automationChanged: ((event: RuntimeClientEvent) => void) | undefined
  const readPending = vi.fn(async () => ({ items: [], unavailableSources: [], revision: 0 }))
  const mainFrame = {}
  const event = {
    senderFrame: mainFrame,
    sender: {
      id: 7,
      mainFrame,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => 'file:///studio/index.html',
      once: vi.fn(),
      send: vi.fn()
    }
  }
  setTrustedBrowserRendererWebContentsId(7)
  registerStudioDashboardHandlers({
    store: {
      getManagedAgentInstances: () => [],
      getSettings: () => getDefaultSettings(directory),
      onSettingsChanged: () => () => {},
      onManagedAgentDirectoryChanged: () => () => {},
      listAutomations: () => [],
      listAutomationRuns: () => []
    },
    rooms: null,
    readRooms: () => current,
    runtime: {
      onClientEvent: (listener) => {
        automationChanged = listener
        return () => {
          automationChanged = undefined
        }
      }
    },
    pending: {
      read: readPending,
      snapshot: () => ({ items: [], unavailableSources: [], revision: 0 }),
      subscribe: () => () => {}
    },
    queue: { listActivity: () => [], subscribeAll: () => () => {} },
    quota: { getState: createEmptyRateLimitState, onStateChange: () => () => {} }
  })
  const getSnapshot = mocks.handlers.get('studioDashboard:getSnapshot')
  if (!getSnapshot) {
    throw new Error('missing original registered handler')
  }
  try {
    expect(await getSnapshot(event)).toMatchObject({
      operations: { unavailable: expect.arrayContaining(['workflow:owner_unavailable']) },
      unavailable: expect.arrayContaining(['runtime_events'])
    })
    current = room
    expect(await getSnapshot(event)).toMatchObject({
      operations: { workflows: [], automations: [] }
    })
    const before = readPending.mock.calls.length
    automationChanged?.({ type: 'automationsChanged' })
    await vi.waitFor(() => expect(readPending.mock.calls.length).toBeGreaterThan(before))
    current = null
    expect(await getSnapshot(event)).toMatchObject({
      unavailable: expect.arrayContaining(['runtime_events'])
    })
    expect(room.repository.listRooms()).toEqual([])
  } finally {
    mocks.quit.forEach((close) => close())
    room.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
