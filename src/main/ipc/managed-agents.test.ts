import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../shared/managed-agent-directory-types'
import { RoomV2Repository } from '../room-v2/room-v2-repository'

type Handler = (event: unknown, args?: unknown) => unknown
const { handle, getAllWindows } = vi.hoisted(() => ({
  handle: vi.fn<(channel: string, handler: Handler) => void>(),
  getAllWindows: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: { handle }, BrowserWindow: { getAllWindows } }))

function operatorEvent() {
  const frame = {}
  return {
    sender: {
      id: 1,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => 'file://fixture',
      mainFrame: frame
    },
    senderFrame: frame
  }
}

describe('managed agent IPC contract', () => {
  const store = {
    getManagedAgentInstances: vi.fn(),
    importManagedAgentInstances: vi.fn(),
    upsertManagedAgentInstance: vi.fn(),
    updateManagedAgentInstance: vi.fn(),
    getManagedAgentDirectory: vi.fn(),
    saveManagedAgentProfile: vi.fn(),
    saveManagedAgentRole: vi.fn(),
    saveManagedAgentOrganization: vi.fn(),
    saveManagedAgentStructure: vi.fn(),
    createManagedAgentWithProfile: vi.fn(),
    deleteManagedAgent: vi.fn()
  }

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.resetModules()
    const { setTrustedBrowserRendererWebContentsId } = await import('./browser-renderer-trust')
    setTrustedBrowserRendererWebContentsId(1)
  })

  it.each([
    'saveOrganization',
    'saveStructure',
    'saveProfile',
    'saveRole',
    'saveRoleTemplate',
    'createWithProfile'
  ])('rejects an untrusted renderer before the %s directory write', async (method) => {
    const { registerManagedAgentHandlers } = await import('./managed-agents')
    const { setTrustedBrowserRendererWebContentsId } = await import('./browser-renderer-trust')
    setTrustedBrowserRendererWebContentsId(1)
    registerManagedAgentHandlers(store)
    const handler = handle.mock.calls.find(
      ([channel]) => channel === `managedAgents:${method}`
    )?.[1]
    expect(handler).toBeDefined()
    const frame = {}
    const sender = {
      id: 2,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => 'file://fixture',
      mainFrame: frame
    }
    try {
      expect(() => handler?.({ sender, senderFrame: frame }, {})).toThrow('ipc_untrusted_renderer')
      expect(() => handler?.({ sender: { ...sender, id: 1 }, senderFrame: {} }, {})).toThrow(
        'ipc_untrusted_renderer'
      )
      expect(store.saveManagedAgentOrganization).not.toHaveBeenCalled()
      expect(store.saveManagedAgentStructure).not.toHaveBeenCalled()
      expect(store.saveManagedAgentProfile).not.toHaveBeenCalled()
      expect(store.saveManagedAgentRole).not.toHaveBeenCalled()
      expect(store.createManagedAgentWithProfile).not.toHaveBeenCalled()
    } finally {
      setTrustedBrowserRendererWebContentsId(null)
    }
  })

  it('reads the original permission catalog only from the trusted renderer without a write', async () => {
    const { registerManagedAgentHandlers } = await import('./managed-agents')
    const { setTrustedBrowserRendererWebContentsId } = await import('./browser-renderer-trust')
    setTrustedBrowserRendererWebContentsId(1)
    registerManagedAgentHandlers(store)
    const handler = handle.mock.calls.find(
      ([channel]) => channel === 'managedAgents:permissionCatalog'
    )?.[1]
    expect(handler).toBeDefined()
    const frame = {}
    const sender = {
      id: 1,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => 'file://fixture',
      mainFrame: frame
    }
    try {
      expect(() => handler?.({ sender: { ...sender, id: 2 }, senderFrame: frame })).toThrow(
        'ipc_untrusted_renderer'
      )
      expect(handler?.({ sender, senderFrame: frame })).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: 'studio_appoint',
            roleEditable: true,
            defaultResolver: 'original_owner'
          }),
          expect.objectContaining({ id: 'execution.command', roleEditable: false })
        ])
      )
      expect(store.saveManagedAgentStructure).not.toHaveBeenCalled()
      expect(store.upsertManagedAgentInstance).not.toHaveBeenCalled()
    } finally {
      setTrustedBrowserRendererWebContentsId(null)
    }
  })

  it('relays original directory commits to live windows without a payload or write', async () => {
    const { registerManagedAgentHandlers } = await import('./managed-agents')
    let notify = () => {}
    const send = vi.fn()
    const closedSend = vi.fn()
    getAllWindows.mockReturnValue([
      { isDestroyed: () => false, webContents: { isDestroyed: () => false, send } },
      { isDestroyed: () => true, webContents: { isDestroyed: () => false, send: closedSend } },
      { isDestroyed: () => false, webContents: { isDestroyed: () => true, send: closedSend } }
    ])
    registerManagedAgentHandlers({
      ...store,
      onManagedAgentDirectoryChanged: (listener) => {
        notify = listener
        return () => {}
      }
    })
    expect(send).not.toHaveBeenCalled()
    notify()
    expect(send).toHaveBeenCalledExactlyOnceWith('managedAgents:directoryChanged')
    expect(closedSend).not.toHaveBeenCalled()
    expect(store.saveManagedAgentStructure).not.toHaveBeenCalled()
  })

  it('adds read-only runtime facts to directory reads without persisting or adding IPC writes', async () => {
    const { registerManagedAgentHandlers } = await import('./managed-agents')
    store.getManagedAgentInstances.mockReturnValue([])
    store.getManagedAgentDirectory.mockReturnValue({
      revision: 0,
      profiles: [],
      roles: [],
      projects: []
    })
    registerManagedAgentHandlers(store, { adapters: new Map() })
    const read = handle.mock.calls.find(([channel]) => channel === 'managedAgents:directory')?.[1]
    expect(read?.({})).toMatchObject({ access: { roomAuthorityAvailable: false, agents: [] } })
    expect(handle).toHaveBeenCalledTimes(18)
    expect(store.saveManagedAgentProfile).not.toHaveBeenCalled()
    expect(store.updateManagedAgentInstance).not.toHaveBeenCalled()
  })

  it('keeps the registry main-owned behind a narrow IPC surface', async () => {
    const { registerManagedAgentHandlers } = await import('./managed-agents')
    registerManagedAgentHandlers(store)

    expect(handle).toHaveBeenCalledTimes(18)
    const handlerFor = (channel: string) =>
      handle.mock.calls.find((call) => call[0] === channel)?.[1] ??
      (() => {
        throw new Error('missing handler')
      })

    store.getManagedAgentInstances.mockReturnValue([{ id: 'agent-1' }])
    expect(await handlerFor('managedAgents:list')({})).toEqual([{ id: 'agent-1' }])
    store.importManagedAgentInstances.mockReturnValue([{ id: 'agent-1' }])
    expect(await handlerFor('managedAgents:import')({}, [{ id: 'agent-1' }])).toEqual([
      { id: 'agent-1' }
    ])
    expect(store.importManagedAgentInstances).toHaveBeenCalledWith([{ id: 'agent-1' }])

    const instance = { id: 'agent-1', system: 'hermes' }
    await handlerFor('managedAgents:upsert')({}, instance)
    expect(store.upsertManagedAgentInstance).toHaveBeenCalledWith(instance)

    await handlerFor('managedAgents:update')({}, { id: 'agent-1', updates: { tabId: 'tab-1' } })
    expect(store.updateManagedAgentInstance).toHaveBeenCalledWith('agent-1', { tabId: 'tab-1' })
    const profile = { agentId: 'agent-1', expectedRevision: 0, assignments: [] }
    await handlerFor('managedAgents:saveProfile')(operatorEvent(), profile)
    expect(store.saveManagedAgentProfile).toHaveBeenCalledWith(profile)
    await handlerFor('managedAgents:directory')({})
    expect(store.getManagedAgentDirectory).toHaveBeenCalledOnce()
    const organization = { projectId: null, expectedRevision: 0, positions: [], relations: [] }
    await handlerFor('managedAgents:saveOrganization')(operatorEvent(), organization)
    expect(store.saveManagedAgentOrganization).toHaveBeenCalledExactlyOnceWith(organization)
    await handlerFor('managedAgents:saveRole')(operatorEvent(), { name: '设计' })
    expect(store.saveManagedAgentRole).toHaveBeenCalledWith({ name: '设计' })
    await handlerFor('managedAgents:saveStructure')(operatorEvent(), { expectedRevision: 0 })
    expect(store.saveManagedAgentStructure).toHaveBeenCalledWith({ expectedRevision: 0 })
    await handlerFor('managedAgents:createWithProfile')(operatorEvent(), { instance })
    expect(store.createManagedAgentWithProfile).toHaveBeenCalledWith({ instance })
    // A store without the role library refuses instead of silently dropping the write.
    expect(() =>
      handlerFor('managedAgents:saveRoleTemplate')(operatorEvent(), { name: 'x' })
    ).toThrow('role_library_unavailable')
  })

  it('does not let an untrusted renderer invoke filesystem preparation', async () => {
    const { registerManagedAgentHandlers } = await import('./managed-agents')
    const { setTrustedBrowserRendererWebContentsId } = await import('./browser-renderer-trust')
    setTrustedBrowserRendererWebContentsId(1)
    const create = vi.fn(async () => {
      throw new Error('unexpected preparation')
    })
    const preview = vi.fn(async () => null)
    registerManagedAgentHandlers(store, undefined, create, preview)
    const handler = handle.mock.calls.find(
      ([channel]) => channel === 'managedAgents:createWithProfile'
    )?.[1]
    const frame = {}
    const event = {
      sender: {
        id: 2,
        isDestroyed: () => false,
        getType: () => 'window',
        getURL: () => 'https://untrusted.invalid',
        mainFrame: frame
      },
      senderFrame: frame
    }
    expect(() => handler?.(event, {})).toThrow('ipc_untrusted_renderer')
    const readPreview = handle.mock.calls.find(
      ([channel]) => channel === 'managedAgents:previewWorkspace'
    )?.[1]
    expect(() => readPreview?.(event, {})).toThrow('ipc_untrusted_renderer')
    expect(create).not.toHaveBeenCalled()
    expect(preview).not.toHaveBeenCalled()
  })

  it('restricts workspace migration to the original owner and trusted renderer', async () => {
    const { registerManagedAgentHandlers } = await import('./managed-agents')
    const { setTrustedBrowserRendererWebContentsId } = await import('./browser-renderer-trust')
    const saved = {
      id: 'existing',
      displayName: 'Existing',
      system: 'codex' as const,
      workspaceId: 'folder:target',
      workspacePath: '/target',
      createdAt: '2026-11-01T00:00:00.000Z',
      lastOpenedAt: null,
      tabId: null
    }
    const receipt = {
      instance: saved,
      previousWorkspace: { workspaceId: 'source', workspacePath: '/source', hostId: 'local' },
      privateExecutionState: 'unverifiable' as const
    }
    const migrate = vi.fn(async () => receipt)
    registerManagedAgentHandlers(store, undefined, undefined, undefined, migrate)
    const handler = handle.mock.calls.find(
      ([channel]) => channel === 'managedAgents:migrateWorkspace'
    )?.[1]
    expect(handler).toBeDefined()
    const frame = {}
    const sender = {
      id: 1,
      mainFrame: frame,
      getType: () => 'window',
      isDestroyed: () => false,
      getURL: () => 'file:///studio/index.html'
    }
    setTrustedBrowserRendererWebContentsId(1)
    try {
      expect(() => handler?.({ sender: { ...sender, id: 2 }, senderFrame: frame }, {})).toThrow(
        'ipc_untrusted_renderer'
      )
      expect(migrate).not.toHaveBeenCalled()
      const request = { agentId: 'existing' }
      await expect(handler?.({ sender, senderFrame: frame }, request)).resolves.toEqual(receipt)
      expect(migrate).toHaveBeenCalledExactlyOnceWith(request)
    } finally {
      setTrustedBrowserRendererWebContentsId(null)
    }
    expect(store.updateManagedAgentInstance).not.toHaveBeenCalled()
  })

  it('refuses migration when the original workspace owner is unavailable', async () => {
    const { registerManagedAgentHandlers } = await import('./managed-agents')
    registerManagedAgentHandlers(store)
    const handler = handle.mock.calls.find(
      ([channel]) => channel === 'managedAgents:migrateWorkspace'
    )?.[1]
    const frame = {}
    const sender = {
      id: 1,
      mainFrame: frame,
      getType: () => 'window',
      isDestroyed: () => false,
      getURL: () => 'file:///studio/index.html'
    }
    expect(() => handler?.({ sender, senderFrame: frame }, {})).toThrow(
      'studio_workspace_migration_unavailable'
    )
    expect(store.updateManagedAgentInstance).not.toHaveBeenCalled()
  })

  it.each(['workspaceId', 'workspacePath'])(
    'refuses %s writes through the generic metadata IPC',
    async (field) => {
      const { registerManagedAgentHandlers } = await import('./managed-agents')
      registerManagedAgentHandlers(store)
      const handler = handle.mock.calls.find(([channel]) => channel === 'managedAgents:update')?.[1]
      const frame = {}
      const sender = {
        id: 1,
        mainFrame: frame,
        getType: () => 'window',
        isDestroyed: () => false,
        getURL: () => 'file:///studio/index.html'
      }
      expect(() =>
        handler?.(
          { sender, senderFrame: frame },
          { id: 'existing', updates: { [field]: '/arbitrary' } }
        )
      ).toThrow('studio_workspace_migration_required')
      expect(store.updateManagedAgentInstance).not.toHaveBeenCalled()
    }
  )

  it('routes approval policy writes through the trusted renderer and original directory owner', async () => {
    const { registerManagedAgentHandlers } = await import('./managed-agents')
    const { setTrustedBrowserRendererWebContentsId } = await import('./browser-renderer-trust')
    setTrustedBrowserRendererWebContentsId(1)
    const policy = { schemaVersion: 1 as const, global: {} }
    const saved = {
      ...emptyDirectoryGovernance(),
      revision: 4,
      projects: [],
      approvalPolicy: policy
    }
    const saveStudioApprovalPolicy = vi.fn(() => saved)
    const repository = new RoomV2Repository(':memory:')
    const append = vi.spyOn(repository.runtimeEvents, 'append')
    store.getManagedAgentDirectory.mockReturnValue({
      ...emptyDirectoryGovernance(),
      revision: 3,
      projects: []
    })
    registerManagedAgentHandlers(
      { ...store, saveStudioApprovalPolicy },
      {
        adapters: new Map(),
        roomV2: { repository, getStatus: vi.fn(), listOperatorGrants: vi.fn() }
      }
    )
    const handler = handle.mock.calls.find(
      ([channel]) => channel === 'managedAgents:saveApprovalPolicy'
    )?.[1]
    expect(handler).toBeDefined()
    const frame = {}
    const sender = {
      id: 2,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => 'file://fixture',
      mainFrame: frame
    }
    const value = { expectedRevision: 3, policy: { schemaVersion: 1, global: {} } }
    expect(() => handler?.({ sender, senderFrame: frame }, value)).toThrow('ipc_untrusted_renderer')
    expect(saveStudioApprovalPolicy).not.toHaveBeenCalled()
    try {
      expect(handler?.({ sender: { ...sender, id: 1 }, senderFrame: frame }, value)).toEqual(saved)
      expect(saveStudioApprovalPolicy).toHaveBeenCalledExactlyOnceWith(value)
      expect(append).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'approval',
          state: 'policy_updated',
          approvalPolicyChange: {
            actor: 'operator',
            beforeRevision: 3,
            afterRevision: 4,
            after: policy
          }
        }),
        false
      )
      expect(
        repository.runtimeEvents.latest('approval', 'studio:approval-policy')?.approvalPolicyChange
      ).toEqual({
        actor: 'operator',
        beforeRevision: 3,
        afterRevision: 4,
        after: policy
      })
      append.mockReturnValueOnce(null)
      expect(() => handler?.({ sender: { ...sender, id: 1 }, senderFrame: frame }, value)).toThrow(
        'committed_audit_failed'
      )
      expect(saveStudioApprovalPolicy).toHaveBeenCalledTimes(2)
    } finally {
      repository.close()
    }
  })
})
