import { beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RoomV2Runtime } from '../room-v2/room-v2-runtime'
const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  trusted: vi.fn(),
  pool: vi.fn(),
  readOwner: vi.fn(),
  rotation: vi.fn()
}))
vi.mock('../studio-subscriptions/subscription-auto-rotation', () => ({
  StudioSubscriptionAutoRotation: class {
    constructor(deps: unknown) {
      mocks.rotation(deps)
    }
    tick() {
      return Promise.resolve(false)
    }
  }
}))
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle } }))
vi.mock('./browser-renderer-trust', () => ({ requireTrustedBrowserRenderer: mocks.trusted }))
vi.mock('../studio-subscriptions/subscription-account-pool', () => ({
  readSubscriptionAccountPool: mocks.pool
}))
vi.mock('../startup/studio-orchestration-owner', () => ({
  readStudioOrchestrationOwner: mocks.readOwner
}))
import {
  registerStudioSubscriptionHandlers,
  readStudioSubscriptionEvents
} from './studio-subscriptions'
import { registerStudioKnowledgeHandlers } from './studio-knowledge'
const events = { list: vi.fn() }
const deps = {
  sources: {
    claude: { listAccounts: vi.fn() },
    codex: { listAccounts: vi.fn() },
    rateLimits: { getState: vi.fn() }
  },
  parameters: vi.fn(() => ({ subscriptionRotation: { rotationUsedPercent: 85 } })),
  events: () => events
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.readOwner.mockReturnValue(null)
  deps.sources.claude.listAccounts.mockReturnValue({ accounts: [] })
  deps.sources.codex.listAccounts.mockReturnValue({ accounts: [] })
  mocks.pool.mockReturnValue({ accounts: [], selectedAccountId: null })
  events.list.mockReturnValue([])
  registerStudioSubscriptionHandlers(deps)
})
function read(input: unknown) {
  const entry = mocks.handle.mock.calls.find(([channel]) => channel === 'studioSubscriptions:read')
  if (!entry) {
    throw new Error('subscription_read_handler_missing')
  }
  return entry[1]({}, input)
}
it('uses original native pools, runtime rules, and bounded decision events', async () => {
  const result = await read({ runtime: 'host', wslDistro: null })
  expect(result.rules.rotationUsedPercent).toBe(85)
  expect(mocks.pool).toHaveBeenCalledWith(deps.sources, 'claude', {
    runtime: 'host',
    wslDistro: null
  })
  expect(mocks.pool).toHaveBeenCalledWith(deps.sources, 'codex', {
    runtime: 'host',
    wslDistro: null
  })
  expect(events.list).toHaveBeenCalledWith({ kind: 'quota', limit: 30 })
})
it('validates WSL boundaries and trusts only the original renderer', async () => {
  await expect(read({ runtime: 'wsl', wslDistro: '' })).rejects.toThrow()
  mocks.trusted.mockImplementationOnce(() => {
    throw new Error('untrusted')
  })
  await expect(read({ runtime: 'host', wslDistro: null })).rejects.toThrow('untrusted')
  expect(mocks.pool).not.toHaveBeenCalled()
})

it('keeps a WSL distribution called host separate from the native host', async () => {
  deps.sources.claude.listAccounts.mockReturnValue({
    accounts: [
      {
        id: 'wsl-account',
        email: 'demo@example.test',
        managedAuthRuntime: 'wsl',
        wslDistro: 'host'
      }
    ]
  })
  const result = await read({ runtime: 'host', wslDistro: null })
  expect(result.targets).toEqual([
    { runtime: 'host', wslDistro: null },
    { runtime: 'wsl', wslDistro: 'host' }
  ])
})

it('keeps canonical read and rotationRecords on the same current original events through cold recovery and detachment', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-cold-subscriptions-'))
  let current: RoomV2Runtime | null = null
  let initialized: RoomV2Runtime | null = null
  mocks.handle.mockClear()
  mocks.readOwner.mockReturnValue({ currentRoomV2: () => current })
  registerStudioKnowledgeHandlers(() => current)
  registerStudioSubscriptionHandlers({
    ...deps,
    events: readStudioSubscriptionEvents
  })
  const recordsHandler = mocks.handle.mock.calls.find(
    ([channel]) => channel === 'studioSubscriptions:rotationRecords'
  )?.[1]
  if (!recordsHandler) {
    throw new Error('subscription_records_handler_missing')
  }
  const target = { runtime: 'host', wslDistro: null }
  try {
    expect(await read(target)).toMatchObject({ decisionsAvailable: false, decisions: [] })
    expect(recordsHandler({}, {})).toEqual({ available: false, items: [] })
    initialized = new RoomV2Runtime(directory, { messages: [], agents: [] })
    current = initialized
    expect(initialized.getStatus().ready).toBe(true)
    initialized.repository.runtimeEvents.append({
      kind: 'quota',
      objectId: 'cold-rotation',
      state: 'rotate',
      reason: 'subscription_threshold',
      level: 'info'
    })
    const snapshot = await read(target)
    const records = recordsHandler({}, {})
    expect(snapshot.decisionsAvailable).toBe(true)
    expect(records.available).toBe(true)
    expect(snapshot.decisions).toHaveLength(1)
    expect(snapshot.decisions).toEqual(records.items)
    expect(initialized.repository.listRooms()).toEqual([])
    current = null
    expect(await read(target)).toMatchObject({ decisionsAvailable: false, decisions: [] })
    expect(recordsHandler({}, {})).toEqual({ available: false, items: [] })
  } finally {
    await initialized?.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

it('passes room-only quota refusals to rotation alongside private holds without another resume path', () => {
  vi.useFakeTimers()
  try {
    const identity = { provider: 'claude', credentialRef: 'a'.repeat(64) }
    mocks.readOwner.mockReturnValue({
      currentRoomV2: () => ({
        getStatus: () => ({ ready: true }),
        repository: { listQuotaHeldDeliveries: () => [{ quotaIdentity: identity }] }
      })
    })
    const stop = registerStudioSubscriptionHandlers({
      ...deps,
      rotation: {
        selectClaudeAccount: async () => {},
        refreshInactiveClaudeUsage: async () => {},
        queue: {
          listQuotaRecoveryCandidates: () => [],
          listActivity: () => [],
          enqueue: vi.fn(),
          listScopeBindings: () => [],
          recoverQuota: vi.fn()
        }
      }
    })
    const options = mocks.rotation.mock.calls.at(-1)?.[0]
    expect(options.heldIdentities()).toEqual([identity])
    expect(options).not.toHaveProperty('resumeHeld')
    stop()
  } finally {
    vi.useRealTimers()
  }
})
