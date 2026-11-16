import { expect, it } from 'vitest'
import type { AgentStatusEntry } from '../../../../shared/agent-status-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import {
  buildManagedLiveRuntimeBindings,
  createManagedAgentInstance,
  managedAgentIdForProviderSession
} from './managed-agent-registry'
import { buildManagedProviderBindings } from './managed-agent-runtime-bindings'

it('keeps live bindings for identical native IDs on separate owners', () => {
  const local: AgentStatusEntry = {
    state: 'waiting',
    prompt: '',
    updatedAt: 1,
    stateStartedAt: 1,
    stateHistory: [],
    paneKey: 'local-pane',
    worktreeId: 'local-worktree',
    agentType: 'claude',
    providerSession: { key: 'session_id', id: 'shared-native-id' }
  }
  const rows = buildManagedLiveRuntimeBindings(
    [local, { ...local, paneKey: 'remote-pane', connectionId: 'peer' }],
    []
  )
  expect(rows.size).toBe(2)
  expect(rows.get('local:claude:shared-native-id')?.runtimeRef?.paneKey).toBe('local-pane')
  expect(rows.get('ssh:peer:claude:shared-native-id')?.runtimeRef?.paneKey).toBe('remote-pane')
  const runtime = buildManagedLiveRuntimeBindings([local], [], () => 'runtime:host')
  expect(runtime.get('runtime:host:claude:shared-native-id')?.runtimeRef?.paneKey).toBe(
    'local-pane'
  )
  expect(buildManagedLiveRuntimeBindings([local], [], () => null).size).toBe(0)
})

it('matches managed identities only on the native session owner', () => {
  const local = {
    ...createManagedAgentInstance({
      system: 'claude',
      displayName: 'Local',
      workspaceId: 'local-workspace',
      workspacePath: '/work'
    }),
    id: 'local-agent',
    providerSession: { key: 'session_id' as const, id: 'shared-native-id' }
  }
  const remote = { ...local, id: 'remote-agent', workspaceId: 'remote-workspace' }
  const owner = {
    executionHostId: 'ssh:peer',
    executionHostForInstance: (instance: ManagedAgentInstance) =>
      instance.workspaceId === 'remote-workspace' ? 'ssh:peer' : 'local'
  }
  expect(
    managedAgentIdForProviderSession([local, remote], 'claude', local.providerSession, owner)
  ).toBe('remote-agent')
})

it('retains durable provider bindings across hosts without inventing live runtime state', () => {
  const instance = {
    ...createManagedAgentInstance({
      system: 'workbuddy',
      displayName: 'Original',
      workspaceId: 'local',
      workspacePath: '/work'
    }),
    id: 'local-agent',
    providerSession: { key: 'session_id' as const, id: 'same-native-id' }
  }
  const remote = { ...instance, id: 'remote-agent', workspaceId: 'remote' }
  const rows = buildManagedProviderBindings([instance, remote], (agent) =>
    agent.workspaceId === 'remote' ? 'ssh:peer' : 'local'
  )
  expect(rows.size).toBe(2)
  expect(rows.get('local:workbuddy:same-native-id')?.managedAgentId).toBe('local-agent')
  expect(rows.get('ssh:peer:workbuddy:same-native-id')?.managedAgentId).toBe('remote-agent')
  expect([...rows.values()].every((binding) => binding.runtimeRef === null)).toBe(true)
  expect(buildManagedProviderBindings([instance], () => null).size).toBe(0)
})
