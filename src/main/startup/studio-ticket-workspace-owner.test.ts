import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../shared/constants'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import {
  departmentDirectory,
  organizationOf,
  member,
  room
} from '../studio-tickets/studio-ticket.fixture'
import { attachStudioTicketWorkspaces } from './studio-ticket-workspace-owner'

const mocks = vi.hoisted(() => ({
  busy: false,
  unsubscribe: vi.fn(),
  queueListeners: new Set<() => void>()
}))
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
  ipcMain: { on: () => {}, handle: () => {} }
}))
vi.mock('../agent-hooks/server', () => ({
  agentHookServer: {
    getStatusSnapshot: () => [],
    setPaneKeyAliasPersistenceListener: () => {},
    subscribeStatusRowMutations: () => mocks.unsubscribe
  }
}))
vi.mock('../native-chat/native-chat-message-queue-runtime', () => {
  const queue = {
    listActivity: () => [],
    listOpenActivity: () => [],
    hasWorkingFolderWithin: () => mocks.busy,
    subscribeAll: (listener: () => void) => {
      mocks.queueListeners.add(listener)
      return () => {
        mocks.queueListeners.delete(listener)
        mocks.unsubscribe()
      }
    }
  }
  return { existingNativeChatMessageQueue: () => queue }
})
const { Store } = await import('../persistence/loading-store/store')

it('prepares the original catalog before dispatch and archives only after fresh execution evidence', async () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-ticket-directory-'))
  const store = new Store({ dataFile: join(root, 'state.json') })
  const kernel = new CollaborationKernelRepository(join(root, 'kernel.sqlite'))
  const runtime = new RoomV2Runtime(root, { messages: [], agents: [] }, kernel)
  const directory = departmentDirectory('dev-room')
  for (const id of ['dev-room', 'tank']) {
    runtime.repository.createRoomWithMembers({
      room: room(id),
      members: [member(id, id === 'dev-room' ? 'lead' : 'chair')],
      events: []
    })
  }
  const delivery = vi.fn(async () => undefined)
  const tickets = new StudioTicketService({
    store: kernel.tickets,
    rooms: runtime.repository,
    organization: () => organizationOf(directory),
    deliver: delivery
  })
  runtime.tickets = tickets
  const source = {
    getManagedAgentInstances: () =>
      ['lead', 'chair'].map((id) => ({
        id,
        system: 'codex' as const,
        displayName: id,
        workspaceId: FLOATING_TERMINAL_WORKTREE_ID,
        workspacePath: null,
        createdAt: '2026-10-31T00:00:00.000Z',
        lastOpenedAt: null,
        tabId: null
      })),
    getSettings: () => ({
      ...store.getSettings(),
      studioWorkspaceRoots: { local: join(root, 'studio') }
    }),
    getRepos: store.getRepos.bind(store),
    getProjectGroups: store.getProjectGroups.bind(store),
    getFolderWorkspaces: store.getFolderWorkspaces.bind(store),
    createProjectGroup: store.createProjectGroup.bind(store),
    createFolderWorkspace: store.createFolderWorkspace.bind(store),
    updateFolderWorkspace: store.updateFolderWorkspace.bind(store)
  }
  let covered = false
  let hold: Promise<void> | undefined
  const listTerminals = vi.fn(async () => {
    if (hold) {
      const waiting = hold
      hold = undefined
      await waiting
    }
    return {
      terminals: [],
      totalCount: 0,
      truncated: false,
      ...(covered ? { hostScope: { hostIds: ['local' as const], omittedHostIds: [] } } : {})
    }
  })
  try {
    attachStudioTicketWorkspaces(runtime, source, kernel, { listTerminals })
    const [opened] = tickets.openFromMemo({
      roomId: 'tank',
      eventId: 'memo',
      moderatorAgentId: 'chair',
      memo: {
        conclusion: 'Do it',
        disagreements: [],
        departments: [],
        approval: { needsOperator: false, reason: 'Routine' },
        items: [
          { title: 'Shared artifact', department: '开发部', goal: 'Share', acceptance: 'Readable' }
        ]
      }
    })
    expect(opened.status).toBe('waiting')
    expect(delivery).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(tickets.list()[0]?.status).toBe('open'))
    const ready = tickets.list()[0]
    const ref = ready.workspaces?.[0]
    if (!ref) {
      throw new Error('Workspace reference missing')
    }
    const folder = store.getFolderWorkspaces()[0]
    expect(ref.workspaceId).toBe(`folder:${folder.id}`)
    expect(folder.studioOwner).toEqual({ kind: 'collaboration', id: ready.ticketId })
    expect(delivery).toHaveBeenCalledOnce()
    expect(runtime.repository.getEventById('dev-room', ready.dispatch!.eventId)?.body).toContain(
      ref.workspacePath
    )
    const artifact = join(ref.workspacePath, 'output.txt')
    writeFileSync(artifact, 'Keep this artifact')
    tickets.deliver(
      { kind: 'agent', roomId: 'dev-room', agentId: 'lead' },
      { ticketId: ready.ticketId, report: 'Done' }
    )
    tickets.review({ kind: 'operator' }, { ticketId: ready.ticketId, verdict: 'accept' })
    await tickets.workspaces?.reconcile()
    expect(store.getFolderWorkspaces()[0].isArchived).toBe(false)
    covered = true
    mocks.busy = true
    await tickets.workspaces?.reconcile()
    expect(store.getFolderWorkspaces()[0].isArchived).toBe(false)
    mocks.busy = false
    let release: (() => void) | undefined
    hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const previousCalls = listTerminals.mock.calls.length
    mocks.queueListeners.forEach((listener) => listener())
    await vi.waitFor(() => expect(listTerminals.mock.calls.length).toBeGreaterThan(previousCalls))
    mocks.queueListeners.forEach((listener) => listener())
    release?.()
    await vi.waitFor(() => expect(store.getFolderWorkspaces()[0].isArchived).toBe(true))
    expect(existsSync(artifact)).toBe(true)
    expect(listTerminals).toHaveBeenCalledWith(undefined, 1000, { requireFreshPtyLiveness: true })
  } finally {
    await runtime.close()
    kernel.close()
    store.flush()
    rmSync(root, { recursive: true, force: true })
    mocks.busy = false
  }
  expect(mocks.unsubscribe).toHaveBeenCalled()
})
