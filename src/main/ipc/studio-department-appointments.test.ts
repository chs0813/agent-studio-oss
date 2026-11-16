import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { RoomV2ProductService } from '../room-v2/room-v2-product-service'

type Handler = (event: unknown, input: unknown) => unknown
const { handlers } = vi.hoisted(() => ({ handlers: new Map<string, Handler>() }))
vi.mock('electron', () => ({
  app: {
    getPath: () => tmpdir(),
    getName: () => 'studio-test',
    getVersion: () => '0.0.0-test',
    isPackaged: false,
    on: () => {},
    whenReady: () => Promise.resolve()
  },
  safeStorage: { isEncryptionAvailable: () => false },
  ipcMain: { handle: (name: string, handler: Handler) => handlers.set(name, handler) },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('./browser-renderer-trust', () => ({ requireTrustedBrowserRenderer: () => {} }))

const { Store } = await import('../persistence/loading-store/store')
const { registerManagedAgentHandlers } = await import('./managed-agents')
const { registerStudioTicketHandlers } = await import('./studio-tickets')
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) {
    close()
  }
  handlers.clear()
  vi.clearAllTimers()
  vi.useRealTimers()
})

function fixture() {
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  const root = mkdtempSync(join(tmpdir(), 'studio-department-appointments-'))
  const store = new Store({ dataFile: join(root, 'state.json') })
  const repository = new RoomV2Repository(':memory:')
  cleanup.push(() => {
    store.flush()
    repository.close()
    rmSync(root, { recursive: true, force: true })
  })
  const rooms = new RoomV2ProductService(repository, {
    listAgents: () => store.getManagedAgentInstances()
  })
  const roomId = rooms.createRoom({
    title: 'Development',
    defaultPolicy: 'mention_only',
    memberAgentIds: [],
    idempotencyKey: 'department-fixture'
  }).room.id
  store.saveManagedAgentStructure({
    expectedRevision: store.getManagedAgentDirectory().revision,
    organizationUnits: [
      { id: 'root', name: 'Organization', kind: 'group', parentId: null },
      { id: 'dev', name: 'Development', kind: 'department', parentId: 'root', roomId }
    ],
    roles: [{ id: 'engineer', name: 'Engineer', responsibilities: '', organizationUnitId: 'dev' }],
    structurePositions: [],
    appointments: []
  })
  registerManagedAgentHandlers(store)
  registerStudioTicketHandlers(
    store,
    {
      repository,
      issueOperatorGrant: () => {
        throw new Error('No lead grant is requested by this fixture')
      },
      listOperatorGrants: () => []
    },
    () => rooms
  )
  const agent: ManagedAgentInstance = {
    id: 'department-appointment-fixture',
    system: 'codex',
    displayName: 'Department appointment fixture',
    workspaceId: 'global-floating-terminal',
    workspacePath: root,
    createdAt: '2026-11-01T00:00:00.000Z',
    lastOpenedAt: null,
    tabId: null
  }
  const invoke = (channel: string, input: unknown) => {
    const handler = handlers.get(channel)
    if (!handler) {
      throw new Error(`Missing IPC handler: ${channel}`)
    }
    return handler({}, input)
  }
  const expectMember = async () => {
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(rooms.getRoom(roomId).members).toEqual([
      expect.objectContaining({ agentId: agent.id, status: 'active' })
    ])
  }
  return { store, agent, invoke, expectMember }
}

it('adds a create-dialog department appointment through the existing directory subscription', async () => {
  const f = fixture()
  await f.invoke('managedAgents:createWithProfile', {
    instance: f.agent,
    expectedRevision: f.store.getManagedAgentDirectory().revision,
    assignments: [{ projectId: null, roleIds: ['engineer'], responsibilities: '' }]
  })
  await f.expectMember()
})

it('adds an unplaced-panel appointment through the original profile IPC', async () => {
  const f = fixture()
  f.store.upsertManagedAgentInstance(f.agent)
  await f.invoke('managedAgents:saveProfile', {
    agentId: f.agent.id,
    expectedRevision: 0,
    assignments: [{ projectId: null, roleIds: ['engineer'], responsibilities: '' }]
  })
  await f.expectMember()
})

it('adds a position-inspector appointment through the original structure IPC', async () => {
  const f = fixture()
  f.store.upsertManagedAgentInstance(f.agent)
  const directory = f.store.getManagedAgentDirectory()
  await f.invoke('managedAgents:saveStructure', {
    expectedRevision: directory.revision,
    organizationUnits: directory.organizationUnits,
    roles: directory.roles,
    structurePositions: directory.structurePositions ?? [],
    appointments: [{ roleId: 'engineer', projectId: null, agentIds: [f.agent.id] }]
  })
  await f.expectMember()
})
