import type { ManagedAgentWorkspaceSource } from '../native-session/managed-agent-workspace-host'
import { normalizeAgentProviderSession } from '../../shared/agent-session-resume'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import {
  SessionArtifactQueryRequestSchema,
  type SessionArtifactBinding,
  type SessionArtifactQueryResult
} from '../../shared/agent-studio/session-artifact-query'
import {
  buildTaskBusReadModel,
  isTaskBusReadModelEnabled,
  type TaskBusRecord
} from '../../shared/agent-studio/task-bus-types'
import { nativeSessionRef, nativeSessionBindingForManagedAgent } from './task-bus-native-session'
import { taskBusReferenceScopeId } from './task-bus-native-event-refs'

type SessionArtifactSource = Partial<ManagedAgentWorkspaceSource> &
  Readonly<{
    getManagedAgentInstances: () => ManagedAgentInstance[]
    getTaskBusRecords: () => TaskBusRecord[]
  }>

export function querySessionArtifacts(
  source: SessionArtifactSource,
  rawRequest: unknown,
  readModelEnabled: () => boolean = isTaskBusReadModelEnabled
): SessionArtifactQueryResult {
  const parsed = SessionArtifactQueryRequestSchema.safeParse(rawRequest)
  if (!parsed.success) {
    return { status: 'error', code: 'invalid_request' }
  }
  if (!readModelEnabled()) {
    return { status: 'unsupported', reason: 'task_bus_read_model_disabled' }
  }

  try {
    const request = parsed.data
    const agent = source
      .getManagedAgentInstances()
      .find((candidate) => candidate.id === request.managedAgentId)
    if (!agent) {
      return { status: 'unbound', reason: 'managed_agent_not_found' }
    }
    if (agent.tabId !== request.tabId) {
      return { status: 'unbound', reason: 'tab_mismatch' }
    }
    if (agent.system !== request.provider) {
      return { status: 'unbound', reason: 'provider_mismatch' }
    }
    const providerSession = normalizeAgentProviderSession(agent.providerSession)
    if (!providerSession) {
      return { status: 'unbound', reason: 'provider_session_missing' }
    }
    if (providerSession.id !== request.providerSessionId) {
      return { status: 'unbound', reason: 'session_mismatch' }
    }
    const nativeBinding = nativeSessionBindingForManagedAgent(agent, source)
    if (!nativeBinding) {
      return { status: 'unbound', reason: 'local_workspace_binding_unavailable' }
    }

    const binding: SessionArtifactBinding = {
      managedAgentId: agent.id,
      tabId: request.tabId,
      provider: agent.system,
      providerSessionId: providerSession.id
    }
    const sessionRef = nativeSessionRef(nativeBinding)
    const matched = buildTaskBusReadModel(source.getTaskBusRecords()).filter(
      (task) =>
        task.workspaceId === agent.workspaceId &&
        task.targetAgentId === agent.id &&
        task.execution?.transport === 'native_session' &&
        task.execution.nativeSessionRef === sessionRef
    )
    const tasks = matched.flatMap((task) => {
      const expectedScopeId = taskBusReferenceScopeId(task)
      const references = task.artifactRefs ?? []
      const artifactRefs = references.filter(
        (reference) => reference.scope.kind === 'task' && reference.scope.id === expectedScopeId
      )
      if (artifactRefs.length === 0) {
        return []
      }
      return [
        {
          taskKey: task.taskKey,
          taskId: task.taskId,
          runId: task.runId,
          title: task.title,
          status: task.status,
          updatedAt: task.updatedAt,
          artifactRefs,
          rejectedArtifactCount: references.length - artifactRefs.length
        }
      ]
    })
    const rejectedArtifactCount = matched.reduce(
      (total, task) =>
        total +
        (task.artifactRefs ?? []).filter(
          (reference) =>
            reference.scope.kind !== 'task' || reference.scope.id !== taskBusReferenceScopeId(task)
        ).length,
      0
    )
    if (tasks.length > 0) {
      return { status: 'ready', binding, matchedTaskCount: matched.length, tasks }
    }
    if (rejectedArtifactCount > 0) {
      return {
        status: 'error',
        code: 'artifact_scope_mismatch',
        rejectedArtifactCount
      }
    }
    return {
      status: 'empty',
      binding,
      matchedTaskCount: matched.length,
      rejectedArtifactCount,
      tasks: []
    }
  } catch {
    return { status: 'error', code: 'read_failed' }
  }
}
