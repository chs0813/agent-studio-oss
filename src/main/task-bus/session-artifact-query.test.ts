import { describe, expect, it } from 'vitest'

import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { TaskBusRecord } from '../../shared/agent-studio/task-bus-types'
import { nativeSessionBindingForManagedAgent, nativeSessionRef } from './task-bus-native-session'
import { taskBusReferenceScopeId } from './task-bus-native-event-refs'
import { querySessionArtifacts } from './session-artifact-query'

const request = {
  schemaVersion: 1 as const,
  managedAgentId: 'agent-1',
  tabId: 'tab-1',
  provider: 'claude' as const,
  providerSessionId: 'session-1'
}

function managedAgent(overrides: Partial<ManagedAgentInstance> = {}): ManagedAgentInstance {
  return {
    id: 'agent-1',
    system: 'claude',
    displayName: 'Claude session',
    workspaceId: 'global-floating-terminal',
    workspacePath: null,
    createdAt: '2026-09-22T00:00:00.000Z',
    lastOpenedAt: null,
    tabId: 'tab-1',
    providerSession: { key: 'session_id', id: 'session-1' },
    ...overrides
  }
}

function taskRecord(
  agent: ManagedAgentInstance,
  overrides: Partial<TaskBusRecord> = {}
): TaskBusRecord {
  const binding = nativeSessionBindingForManagedAgent(agent)
  if (!binding) {
    throw new Error('test_agent_binding_missing')
  }
  const identity = { taskId: 'task-1', runId: 'run-1' }
  return {
    schemaVersion: 1,
    ...identity,
    correlationId: 'correlation-1',
    idempotencyKey: 'idempotency-1',
    workspaceId: 'global-floating-terminal',
    targetAgentId: agent.id,
    title: 'Generate report',
    status: 'completed',
    execution: {
      attemptId: 'attempt-1',
      runtimeId: 'runtime-1',
      transport: 'native_session',
      nativeSessionRef: nativeSessionRef(binding),
      state: 'terminal'
    },
    artifactRefs: [
      {
        schemaVersion: 1,
        refId: 'artifact-1',
        scope: { kind: 'task', id: taskBusReferenceScopeId(identity) },
        kind: 'provider_artifact',
        uri: 'provider://artifact-1',
        mediaType: 'text/plain'
      }
    ],
    updatedAt: '2026-09-22T00:01:00.000Z',
    ...overrides
  }
}

function source(agents: ManagedAgentInstance[], records: TaskBusRecord[]) {
  return {
    getManagedAgentInstances: () => agents,
    getTaskBusRecords: () => records
  }
}

describe('querySessionArtifacts', () => {
  it('returns only exact-session, exact-task-scoped artifact metadata', () => {
    const agent = managedAgent()
    const record = taskRecord(agent)
    const otherSession = managedAgent({ id: 'agent-2', tabId: 'tab-2' })
    const result = querySessionArtifacts(
      source([agent, otherSession], [record, taskRecord(otherSession)]),
      request,
      () => true
    )

    expect(result).toMatchObject({
      status: 'ready',
      binding: {
        managedAgentId: request.managedAgentId,
        tabId: request.tabId,
        provider: request.provider,
        providerSessionId: request.providerSessionId
      },
      matchedTaskCount: 1,
      tasks: [{ taskId: 'task-1', runId: 'run-1', rejectedArtifactCount: 0 }]
    })
  })

  it('reads owner-proven Git workspace artifacts without accepting a different workspace', () => {
    const agent = managedAgent({ workspaceId: 'repo::/repo', workspacePath: '/repo' })
    const original = structuredClone(agent)
    const record = taskRecord(managedAgent(), { workspaceId: agent.workspaceId })
    const records = [record, { ...record, taskId: 'foreign', workspaceId: 'other-workspace' }]
    expect(
      querySessionArtifacts(
        {
          ...source([agent], records),
          getRepos: () => [
            { id: 'repo', path: '/repo', displayName: 'Repo', badgeColor: '', addedAt: 0 }
          ]
        },
        request,
        () => true
      )
    ).toMatchObject({
      status: 'ready',
      matchedTaskCount: 1,
      tasks: [{ taskId: record.taskId }]
    })
    expect(agent).toEqual(original)
  })

  it('fails closed when the persisted tab, provider, or session changed', () => {
    expect(
      querySessionArtifacts(source([managedAgent({ tabId: 'tab-new' })], []), request, () => true)
    ).toEqual({ status: 'unbound', reason: 'tab_mismatch' })
    expect(
      querySessionArtifacts(source([managedAgent({ system: 'codex' })], []), request, () => true)
    ).toEqual({ status: 'unbound', reason: 'provider_mismatch' })
    expect(
      querySessionArtifacts(
        source([managedAgent({ providerSession: { key: 'session_id', id: 'session-new' } })], []),
        request,
        () => true
      )
    ).toEqual({ status: 'unbound', reason: 'session_mismatch' })
  })

  it('rejects unresolved host/workspace bindings and cross-agent records', () => {
    const agent = managedAgent()
    expect(
      querySessionArtifacts(
        source([managedAgent({ workspaceId: 'remote-workspace' })], []),
        request,
        () => true
      )
    ).toEqual({ status: 'unbound', reason: 'local_workspace_binding_unavailable' })

    const foreign = taskRecord(agent, { targetAgentId: 'agent-foreign' })
    const otherBinding = nativeSessionBindingForManagedAgent(
      managedAgent({ providerSession: { key: 'session_id', id: 'session-other' } })
    )
    if (!otherBinding) {
      throw new Error('test_other_binding_missing')
    }
    const wrongSession = taskRecord(agent, {
      execution: {
        attemptId: 'attempt-other',
        runtimeId: 'runtime-other',
        transport: 'native_session',
        nativeSessionRef: nativeSessionRef(otherBinding),
        state: 'terminal'
      }
    })
    expect(
      querySessionArtifacts(source([agent], [foreign, wrongSession]), request, () => true)
    ).toMatchObject({
      status: 'empty',
      matchedTaskCount: 0
    })
  })

  it('excludes wrong-scope refs and distinguishes bound-empty from unsupported', () => {
    const agent = managedAgent()
    const wrongScope = taskRecord(agent, {
      artifactRefs: [
        {
          schemaVersion: 1,
          refId: 'artifact-wrong',
          scope: { kind: 'task', id: 'other-task:other-run' },
          kind: 'provider_artifact',
          uri: 'provider://artifact-wrong',
          mediaType: 'text/plain'
        }
      ]
    })
    expect(querySessionArtifacts(source([agent], [wrongScope]), request, () => true)).toEqual({
      status: 'error',
      code: 'artifact_scope_mismatch',
      rejectedArtifactCount: 1
    })
    expect(querySessionArtifacts(source([agent], []), request, () => false)).toEqual({
      status: 'unsupported',
      reason: 'task_bus_read_model_disabled'
    })
  })

  it('returns explicit unbound and invalid-request outcomes', () => {
    expect(querySessionArtifacts(source([], []), request, () => true)).toEqual({
      status: 'unbound',
      reason: 'managed_agent_not_found'
    })
    expect(querySessionArtifacts(source([], []), { ...request, host: 'ssh' }, () => true)).toEqual({
      status: 'error',
      code: 'invalid_request'
    })
  })
})
