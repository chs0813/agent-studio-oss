import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import type { TaskBusRecord } from '../../shared/agent-studio/task-bus-types'
import {
  ArtifactRefSchema,
  type ArtifactRef,
  type ResultRef
} from '../../shared/agent-studio/collaboration-kernel-types'
// Why these come from shared: the renderer must recognise the exact scope ids this module writes,
// and a second implementation of the same digest would drift silently. See workflow-artifact-scope.
import {
  hashRef,
  taskBusAttemptScopeId,
  taskBusReferenceScopeId
} from '../../shared/agent-studio/workflow-artifact-scope'

export { taskBusAttemptScopeId, taskBusReferenceScopeId }

export function uniqueArtifactRefs(references: readonly ArtifactRef[]): ArtifactRef[] {
  const byId = new Map<string, ArtifactRef>()
  for (const input of references) {
    const reference = ArtifactRefSchema.parse(input)
    const existing = byId.get(reference.refId)
    if (existing && JSON.stringify(existing) !== JSON.stringify(reference)) {
      throw new Error('task_bus_artifact_ref_identity_conflict')
    }
    if (!existing) {
      byId.set(reference.refId, reference)
    }
  }
  return [...byId.values()]
}

export function taskScopedArtifactRefs(
  record: Pick<TaskBusRecord, 'taskId' | 'runId'> & { dispatchId?: string },
  references: readonly ArtifactRef[]
): ArtifactRef[] {
  const scope = {
    kind: 'task' as const,
    id: record.dispatchId
      ? taskBusAttemptScopeId(record.taskId, record.runId, record.dispatchId)
      : taskBusReferenceScopeId(record)
  }
  return uniqueArtifactRefs(
    references.map((input) => {
      const reference = ArtifactRefSchema.parse(input)
      if (!record.dispatchId) {
        return { ...reference, scope }
      }
      // Artifact reference rows are keyed by refId, so repeated outputs need a per-attempt ID.
      return {
        ...reference,
        refId: `provider-artifact:${hashRef(
          'provider-artifact-attempt',
          record.taskId,
          record.runId,
          record.dispatchId,
          reference.refId
        )}`,
        scope
      }
    })
  )
}

export function providerMessageResultRef(
  record: Pick<TaskBusRecord, 'taskId' | 'runId' | 'targetAgentId'> & { dispatchId?: string },
  binding: NativeSessionEvent['binding'],
  message: NonNullable<NativeSessionEvent['message']>
): ResultRef {
  const attemptIdentity = record.dispatchId ? [record.taskId, record.runId, record.dispatchId] : []
  return {
    schemaVersion: 1,
    refId: `provider-message:${hashRef(
      'provider-message',
      binding.agent,
      binding.sessionId,
      message.id,
      ...attemptIdentity
    )}`,
    kind: 'provider_message',
    scope: {
      kind: 'task',
      id: record.dispatchId
        ? taskBusAttemptScopeId(record.taskId, record.runId, record.dispatchId)
        : taskBusReferenceScopeId(record)
    },
    provider: binding.agent,
    sessionId: binding.sessionId,
    messageId: message.id,
    ownerAgentId: record.targetAgentId
  }
}
