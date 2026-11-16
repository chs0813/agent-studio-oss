import { readN8nNativeOutputHistory } from '../workflow-n8n/n8n-native-output-history'
vi.mock('../native-chat/transcript-read-cache', () => ({
  readNativeChatTranscriptCached: () => {
    throw new Error('filesystem_history_must_not_be_read')
  }
}))

import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkBuddyAcpSessionAdapter, type WorkBuddyAdapterOptions } from './workbuddy-acp'
import { spawnNativeSessionProcess, type NativeSessionSpawn } from './native-session-process'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { MANAGED_AGENT_ROLE_TEMPLATES } from '../../shared/managed-agent-role-template-catalog'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import {
  resolveManagedAgentRoleContext,
  recordManagedAgentRoleContext
} from './managed-agent-role-context'

const binding = {
  agent: 'workbuddy',
  sessionId: 'original-workbuddy',
  managedAgentId: 'stable-position',
  cwd: '/original/project'
}
const childFixture = fileURLToPath(new URL('./workbuddy-acp-child.fixture.mjs', import.meta.url))
const adapters: WorkBuddyAcpSessionAdapter[] = []
afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.close()))
})
function fixture(options: Partial<WorkBuddyAdapterOptions> = {}, delegates = true) {
  const events: NativeSessionEvent[] = []
  const spawnProcess = vi.fn<NativeSessionSpawn>((_program, args, spawnOptions) =>
    spawnNativeSessionProcess(
      process.execPath,
      [childFixture, ...args.slice(1), ...(delegates ? [] : ['--no-delegates'])],
      { ...spawnOptions, cwd: process.cwd() }
    )
  )
  const adapter = new WorkBuddyAcpSessionAdapter({
    resolveRuntime: async () => ({
      executablePath: '/original/runtime',
      cliEntryPath: '/original/cli',
      productConfigPath: '/original/product.json',
      launchProductConfigPath: '/original/product.json',
      providerHome: '/original/home'
    }),
    spawnProcess,
    requestTimeoutMs: 1_000,
    ...options
  })
  adapter.onEvent((event) => events.push(event))
  adapters.push(adapter)
  return { adapter, events, spawnProcess }
}
function toolSet(signal?: AbortSignal) {
  const execute = vi.fn<NativeSessionToolSet['execute']>(async () => ({
    success: true,
    text: 'tool-result'
  }))
  const tools: NativeSessionToolSet = {
    namespaceKey: 'stable-room',
    signal,
    definitions: [
      {
        name: 'room_get_context',
        description: 'Read Room context',
        inputSchema: { type: 'object' }
      }
    ],
    execute
  }
  return { tools, execute }
}
describe('WorkBuddy original ACP roles and delegated tools', () => {
  it('reads n8n output from the original SDK history without a new prompt or App index', async () => {
    const { adapter, spawnProcess } = fixture({ readDesktopSession: () => null })
    const send = vi.spyOn(adapter, 'send')
    const output = await readN8nNativeOutputHistory(binding, new Map([['workbuddy', adapter]]))
    expect(output.messages.some((message) => message.role === 'assistant')).toBe(true)
    expect(output.artifactRefs).toEqual([])
    expect(spawnProcess).toHaveBeenCalledTimes(1)
    expect(send).not.toHaveBeenCalled()
  })

  it('prepares original owner metadata without starting a provider process', async () => {
    const { adapter, spawnProcess } = fixture()
    expect(adapter.getNativeSessionOwner(binding)).toBeNull()
    await adapter.prepareMetadata()
    expect(adapter.getNativeSessionOwner(binding)).toEqual({
      provider: 'workbuddy',
      home: '/original/home',
      profile: null
    })
    expect(adapter.getNativeSessionOwner({ ...binding, agent: 'grok' })).toBeNull()
    expect(spawnProcess).not.toHaveBeenCalled()
  })

  it('creates a separate Room thread with original model and permissions, without launching the source SID', async () => {
    const original = {
      sessionId: 'original-private',
      cwd: '/original/private',
      displayName: 'Original',
      model: 'primary-model',
      effort: 'low',
      permissionMode: 'plan',
      expertId: null,
      createdAtMs: 1,
      updatedAtMs: 2,
      lastActivityAtMs: null,
      deletedAtMs: null,
      desktopStatus: null
    }
    const readDesktopSession = vi.fn((id: string) => (id === original.sessionId ? original : null))
    const { adapter, spawnProcess } = fixture({ readDesktopSession })
    const child = { ...binding, sessionId: '', sourceSessionId: original.sessionId }
    const created = await adapter.createSession(child)
    expect(created.runtimeSessionId).not.toBe(original.sessionId)
    const args = spawnProcess.mock.calls[0][1]
    expect(args).toContain('primary-model')
    expect(args).toContain('plan')
    expect(args).not.toContain('--session-id')
    expect(readDesktopSession).toHaveBeenCalledWith(original.sessionId)
    expect(original.sessionId).toBe('original-private')
    await adapter.sendWithReceipt({ ...child, sessionId: created.runtimeSessionId }, 'echo')
  })

  it('reads live source settings in their original workspace when creating a child elsewhere', async () => {
    const original = {
      sessionId: binding.sessionId,
      cwd: binding.cwd,
      displayName: 'Original',
      model: 'primary-model',
      effort: 'low',
      permissionMode: 'plan',
      expertId: null,
      createdAtMs: 1,
      updatedAtMs: 2,
      lastActivityAtMs: null,
      deletedAtMs: null,
      desktopStatus: null
    }
    const { adapter, spawnProcess } = fixture({
      readDesktopSession: (id) => (id === original.sessionId ? original : null)
    })
    await adapter.getSessionControls(binding)
    await adapter.setSessionControl(binding, 'model', 'fast-model')
    const created = await adapter.createSession({
      ...binding,
      sessionId: '',
      cwd: '/new/workspace',
      sourceSessionId: binding.sessionId
    })
    expect(created.runtimeSessionId).not.toBe(binding.sessionId)
    expect(spawnProcess.mock.calls[1][1]).toContain('fast-model')
    expect(spawnProcess.mock.calls[1][2]?.cwd).toBe('/new/workspace')
  })

  it('seeds a Room from original SDK controls when the private SID has no App index', async () => {
    const { adapter, spawnProcess } = fixture({ readDesktopSession: () => null })
    await adapter.resume(binding)
    await adapter.setSessionControl(binding, 'model', 'primary-model')
    await adapter.setSessionControl(binding, 'mode', 'plan')
    const child = {
      ...binding,
      sessionId: '',
      cwd: '/new/unindexed-workspace',
      sourceSessionId: binding.sessionId
    }
    const created = await adapter.createSession(child)
    expect(created.runtimeSessionId).not.toBe(binding.sessionId)
    const args = spawnProcess.mock.calls[1][1]
    expect(args).toContain('primary-model')
    expect(args).toContain('plan')
    expect(args).not.toContain('--session-id')
    expect(
      (await adapter.getSessionControls(binding)).options.find((option) => option.id === 'model')
        ?.kind
    ).toMatchObject({
      currentValue: 'primary-model'
    })
  })

  it('uses one saved position and its edited template in private and Room threads with completed evidence', async () => {
    const template = MANAGED_AGENT_ROLE_TEMPLATES[0]
    const directory: ManagedAgentDirectorySnapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      profiles: [
        {
          agentId: binding.managedAgentId,
          revision: 1,
          assignments: [],
          roleTemplate: {
            templateId: template.id,
            version: template.version,
            contentHash: template.contentHash
          },
          templateCustomization: 'POSITION FIRST'
        }
      ]
    }
    const record = vi.fn()
    const store = {
      getManagedAgentInstances: () => [
        {
          id: binding.managedAgentId,
          system: 'workbuddy',
          providerSession: { id: binding.sessionId }
        }
      ],
      getManagedAgentDirectory: () => directory,
      recordManagedAgentTemplateApplication: record
    }
    const { adapter, events } = fixture({
      resolveRoleContext: (b) => resolveManagedAgentRoleContext(store, b),
      recordRoleContext: (b, c, t) =>
        recordManagedAgentRoleContext(store, b, c, t, 'native-completed')
    })
    await adapter.sendWithReceipt(binding, 'ROLE ECHO')
    expect(
      events.some((event) =>
        event.message?.blocks.some(
          (block) =>
            block.type === 'text' &&
            block.text.includes('ROLE ECHO\n\nAgent Studio instance role context.')
        )
      )
    ).toBe(true)
    const firstHash = record.mock.calls[0][1].contextHash
    directory.profiles[0].templateCustomization = 'POSITION EDITED'
    const room = { ...binding, sessionId: 'different-native-room-sid' }
    await adapter.sendWithReceipt(room, 'ROLE ECHO')
    expect(JSON.stringify(events)).toContain('POSITION EDITED')
    expect(record).toHaveBeenCalledTimes(2)
    expect(record.mock.calls[1]).toEqual([
      binding.managedAgentId,
      expect.objectContaining({
        sessionId: room.sessionId,
        evidence: 'native-completed',
        mode: 'per-turn-context'
      })
    ])
    expect(record.mock.calls[1][1].contextHash).not.toBe(firstHash)
    expect(store.getManagedAgentInstances()[0].providerSession.id).toBe(binding.sessionId)
    await expect(adapter.sendWithReceipt(binding, 'refuse')).rejects.toThrow(
      'Authentication required'
    )
    expect(record).toHaveBeenCalledTimes(2)
    expect(events.findLast((event) => event.lifecycle)).toMatchObject({
      terminalFailure: true,
      lifecycle: { state: 'interrupted' }
    })
  })
  it('registers original tools after loading and dispatches only with the host binding and current turn', async () => {
    const { adapter, events } = fixture()
    const { tools, execute } = toolSet()
    await adapter.resume(binding)
    await adapter.resume(binding, tools)
    const receipt = await adapter.sendWithReceipt(binding, 'delegate')
    expect(execute).toHaveBeenCalledOnce()
    expect(execute.mock.calls[0][0]).toMatchObject({
      binding,
      turnId: receipt.turnId,
      callId: 'native-delegate-1',
      tool: 'room_get_context',
      arguments: { message: 'delegate' }
    })
    expect(execute.mock.calls[0][0].isCurrent()).toBe(false)
    expect(JSON.stringify(events)).toContain('tool-result')
    await adapter.refreshSessionControls(binding)
    await adapter.sendWithReceipt(binding, 'delegate')
    expect(execute).toHaveBeenCalledTimes(2)
  })
  it('uses the SDK-created SID for tools instead of inventing an identity', async () => {
    const { adapter } = fixture()
    const { tools, execute } = toolSet()
    const created = await adapter.createSession({ ...binding, sessionId: '' }, tools)
    await adapter.sendWithReceipt({ ...binding, sessionId: created.runtimeSessionId }, 'delegate')
    expect(execute.mock.calls[0][0].binding.sessionId).toBe('created-workbuddy')
  })
  it('rejects unsupported native tool negotiation without silently delivering a tool-less turn', async () => {
    const { adapter } = fixture({}, false)
    await expect(adapter.resume(binding, toolSet().tools)).rejects.toThrow(
      'native_session_tools_unsupported'
    )
  })
  it('fences a revoked tool registration after an idle reload', async () => {
    const { adapter } = fixture()
    const controller = new AbortController()
    const { tools, execute } = toolSet(controller.signal)
    await adapter.resume(binding, tools)
    controller.abort()
    await expect(adapter.refreshSessionControls(binding)).rejects.toThrow(
      'native_tool_registration_closed'
    )
    expect(execute).not.toHaveBeenCalled()
  })
  it('applies current role guidance on each turn and records only native completion', async () => {
    let text = 'CURRENT ROLE'
    const recordRoleContext = vi.fn()
    const { adapter, events } = fixture({
      resolveRoleContext: () => ({ agentId: binding.managedAgentId, contextHash: 'hash', text }),
      recordRoleContext
    })
    const receipt = await adapter.sendWithReceipt(binding, 'ROLE ECHO')
    expect(JSON.stringify(events)).toContain('ROLE ECHO\\n\\nCURRENT ROLE')
    expect(recordRoleContext).toHaveBeenCalledWith(
      binding,
      expect.objectContaining({ text }),
      receipt.turnId
    )
    text = 'UPDATED ROLE'
    await adapter.send(binding, 'ROLE ECHO')
    expect(JSON.stringify(events)).toContain('ROLE ECHO\\n\\nUPDATED ROLE')
    expect(recordRoleContext).toHaveBeenCalledTimes(2)
  })
  it('validates role context before opening the original process', async () => {
    const { adapter, spawnProcess } = fixture({
      resolveRoleContext: () => {
        throw new Error('invalid-role')
      }
    })
    await expect(adapter.send(binding, 'ROLE ECHO')).rejects.toThrow('invalid-role')
    expect(spawnProcess).not.toHaveBeenCalled()
  })
  it.each(['failure', 'malformed', 'cancel'])(
    'does not record %s as role completion',
    async (outcome) => {
      const recordRoleContext = vi.fn()
      const { adapter, events } = fixture({
        resolveRoleContext: () => ({ agentId: 'role', contextHash: 'hash', text: 'ROLE' }),
        recordRoleContext
      })
      const turn = adapter.sendWithReceipt(binding, outcome === 'cancel' ? 'hold' : outcome)
      const rejected = expect(turn).rejects.toThrow()
      if (outcome === 'cancel') {
        await vi.waitFor(() =>
          expect(events.some((event) => event.lifecycle?.state === 'working')).toBe(true)
        )
        await adapter.abort(binding)
      }
      await rejected
      expect(recordRoleContext).not.toHaveBeenCalled()
    }
  )
  it('does not turn a completion-record failure into a retryable send failure', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const { adapter } = fixture({
        resolveRoleContext: () => ({ agentId: 'role', contextHash: 'hash', text: 'ROLE' }),
        recordRoleContext: () => {
          throw new Error('record-failed')
        }
      })
      await expect(adapter.sendWithReceipt(binding, 'ROLE ECHO')).resolves.toHaveProperty('turnId')
    } finally {
      error.mockRestore()
    }
  })
})
