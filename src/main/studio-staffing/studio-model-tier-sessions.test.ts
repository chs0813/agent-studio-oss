import { describe, expect, it, vi } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { SessionOptionDescriptor } from '../../shared/native-chat-session-options'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { StudioModelTierSessions } from './studio-model-tier-sessions'
import {
  registerStudioSessionModelPolicy,
  StudioSessionModelPolicy
} from './studio-session-model-policy'

it('uses the group-scope post default only when the Agent has no personal tier', () => {
  const directory: ManagedAgentDirectorySnapshot = {
    ...emptyDirectoryGovernance(),
    projects: [],
    roles: [
      { id: 'engineer', name: 'Engineer', responsibilities: '', suggestedModelTier: 'standard' }
    ],
    profiles: [
      {
        agentId: 'staff',
        revision: 1,
        assignments: [{ projectId: null, roleIds: ['engineer'], responsibilities: '' }]
      }
    ],
    modelTiers: { claude: { standard: 'sonnet' } }
  }
  const sessions = new StudioModelTierSessions({
    agents: () => [agent('staff', 'claude')],
    directory: () => directory,
    adapter: () => undefined,
    roomBindings: () => []
  })
  expect(sessions.modelFor('staff')).toBe('sonnet')
})

const agent = (id: string, system: 'claude' | 'codex', session = true): ManagedAgentInstance => ({
  id,
  system,
  displayName: id,
  workspaceId: 'folder',
  workspacePath: '/work',
  createdAt: '2026-10-28T00:00:00.000Z',
  lastOpenedAt: null,
  tabId: null,
  ...(session ? { providerSession: { key: 'session_id', id: `${id}-session` } } : {})
})

function modelOption(current: string): SessionOptionDescriptor {
  return {
    id: 'model',
    label: 'Model',
    category: 'model',
    kind: {
      type: 'select',
      currentValue: current,
      choices: [
        { value: 'opus', label: 'Opus' },
        { value: 'sonnet', label: 'Sonnet' }
      ]
    },
    valueSource: 'reported',
    transport: 'agent-session',
    settable: true
  }
}

function fixture(tier: 'strong' | 'light' = 'strong') {
  const set = vi.fn(async () => ({ options: [], commands: [], approvals: [] }))
  const adapter = {
    getSessionControls: vi.fn(async () => ({
      options: [modelOption('sonnet')],
      commands: [],
      approvals: []
    })),
    setSessionControl: set
  }
  const room: NativeSessionBinding = { agent: 'claude', sessionId: 'room-thread' }
  const sessions = new StudioModelTierSessions({
    agents: () => [agent('lead', 'claude'), agent('hire', 'claude', false)],
    directory: () => ({
      ...emptyDirectoryGovernance(),
      projects: [],
      modelTiers: { claude: { strong: 'opus', light: 'haiku' } },
      profiles: [
        { agentId: 'lead', revision: 1, assignments: [], modelTier: tier },
        { agentId: 'hire', revision: 1, assignments: [], modelTier: 'strong' }
      ]
    }),
    adapter: () => adapter,
    roomBindings: (agentId) => (agentId === 'lead' ? [room] : [])
  })
  registerStudioSessionModelPolicy(
    adapter,
    new StudioSessionModelPolicy({
      modelFor: (agentId) => sessions.modelFor(agentId),
      localAgent: () => true,
      events: { latest: () => null, append: () => null }
    })
  )
  return { sessions, set, adapter, room }
}

describe('putting an Agent on its model tier', () => {
  it('preserves legacy private and Room selections whose source is unknown', async () => {
    const f = fixture()
    await expect(f.sessions.apply('lead')).resolves.toEqual({ model: 'opus', sessions: 0 })
    expect(f.set).not.toHaveBeenCalled()
  })

  it('never forces a model the system does not offer', async () => {
    const f = fixture('light')
    await expect(f.sessions.apply('lead')).resolves.toEqual({ model: 'haiku', sessions: 0 })
    expect(f.set).not.toHaveBeenCalled()
  })

  it('starts a fresh hire’s first Room conversation on its tier', async () => {
    const f = fixture()
    await expect(f.sessions.applyToBinding('hire', f.room, f.adapter)).resolves.toBe(true)
    expect(f.set).toHaveBeenCalledWith({ ...f.room, managedAgentId: 'hire' }, 'model', 'opus')
  })

  it('lists a system nobody has chatted with from its provider, not only from a session', async () => {
    const listModelChoices = vi.fn(async () => [{ value: 'haiku', label: 'Haiku' }])
    const sessions = new StudioModelTierSessions({
      agents: () => [],
      directory: () => ({
        ...emptyDirectoryGovernance(),
        projects: [],
        roleTemplateSystems: ['claude', 'codex']
      }),
      adapter: (system) =>
        system === 'claude'
          ? {
              getSessionControls: vi.fn(),
              setSessionControl: vi.fn(),
              getRuntimeFacts: vi.fn(),
              listModelChoices
            }
          : undefined,
      roomBindings: () => []
    })
    await expect(sessions.choices()).resolves.toEqual({
      claude: [{ value: 'haiku', label: 'Haiku' }]
    })
  })

  it('reads each system’s models from one of its Agents', async () => {
    await expect(fixture().sessions.choices()).resolves.toEqual({
      claude: [
        { value: 'opus', label: 'Opus' },
        { value: 'sonnet', label: 'Sonnet' }
      ]
    })
  })
})

it.each(['live', 'unverifiable', 'exited'] as const)(
  'replaces an unsupported-model session only with %s owner evidence',
  async (state) => {
    const renewSession = vi.fn(async () => true)
    const binding = { agent: 'grok', sessionId: 'old', managedAgentId: 'lead' }
    const sessions = new StudioModelTierSessions({
      agents: () => [{ ...agent('lead', 'claude'), system: 'grok' }],
      directory: () => ({
        ...emptyDirectoryGovernance(),
        projects: [],
        modelTiers: { grok: { standard: 'grok-4.7' } },
        profiles: [{ agentId: 'lead', revision: 1, assignments: [], modelTier: 'standard' }]
      }),
      adapter: () => ({
        getSessionControls: async () => ({
          options: [],
          commands: [],
          approvals: [],
          reportedModel: { id: 'grok-4.6', source: 'session-configuration' }
        }),
        inspectExecutionState: async () => state
      }),
      roomBindings: () => [],
      localAgent: () => true,
      renewSession
    })
    expect(await sessions.reconcileIdle(binding)).toBe(state === 'exited')
    if (state === 'exited') {
      expect(renewSession).toHaveBeenCalledWith(binding, 'grok-4.7')
    } else {
      expect(renewSession).not.toHaveBeenCalled()
    }
  }
)
