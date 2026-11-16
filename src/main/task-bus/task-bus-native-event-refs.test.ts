import { describe, expect, it } from 'vitest'

import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import {
  providerMessageResultRef,
  taskBusAttemptScopeId,
  taskBusReferenceScopeId,
  taskScopedArtifactRefs
} from './task-bus-native-event-refs'

describe('taskScopedArtifactRefs', () => {
  it('projects provider artifacts into the current Task Bus task scope', () => {
    const references = taskScopedArtifactRefs({ taskId: 'task-1', runId: 'run-1' }, [
      {
        schemaVersion: 1,
        refId: 'codex-file:abc123',
        kind: 'studio_file',
        scope: { kind: 'system', id: 'codex-session:thread-1' },
        uri: 'file:///tmp/project/result.json',
        mediaType: 'application/json',
        byteLength: 3,
        sha256: `sha256:${'a'.repeat(64)}`
      }
    ])

    expect(references).toEqual([
      expect.objectContaining({
        refId: 'codex-file:abc123',
        scope: { kind: 'task', id: 'task-1:run-1' },
        sha256: `sha256:${'a'.repeat(64)}`
      })
    ])
  })

  it('isolates provider artifact references by dispatch attempt', () => {
    const artifact = {
      schemaVersion: 1 as const,
      refId: 'codex-file:abc123',
      kind: 'studio_file' as const,
      scope: { kind: 'system' as const, id: 'codex-session:thread-1' },
      uri: 'file:///tmp/project/result.json',
      mediaType: 'application/json',
      byteLength: 3,
      sha256: `sha256:${'a'.repeat(64)}`
    }
    const firstAttempt = taskScopedArtifactRefs(
      { taskId: 'task-1', runId: 'run-1', dispatchId: 'dispatch-1' },
      [artifact]
    )[0]!
    const secondAttempt = taskScopedArtifactRefs(
      { taskId: 'task-1', runId: 'run-1', dispatchId: 'dispatch-2' },
      [artifact]
    )[0]!

    expect(firstAttempt.scope.id).toBe(taskBusAttemptScopeId('task-1', 'run-1', 'dispatch-1'))
    expect(secondAttempt.scope.id).toBe(taskBusAttemptScopeId('task-1', 'run-1', 'dispatch-2'))
    expect(firstAttempt.scope.id).not.toBe(secondAttempt.scope.id)
    expect(firstAttempt.refId).not.toBe(secondAttempt.refId)
  })

  it('binds provider result identity to the dispatch when present', () => {
    const record = { taskId: 'task-1', runId: 'run-1', targetAgentId: 'agent-1' }
    const binding = { agent: 'codex', sessionId: 'session-1' } satisfies NativeSessionBinding
    const message = {
      id: 'message-1',
      role: 'assistant',
      blocks: [],
      timestamp: null,
      source: 'transcript'
    } satisfies NativeChatMessage
    const legacy = providerMessageResultRef(record, binding, message)
    const firstAttempt = providerMessageResultRef(
      { ...record, dispatchId: 'dispatch-1' },
      binding,
      message
    )
    const secondAttempt = providerMessageResultRef(
      { ...record, dispatchId: 'dispatch-2' },
      binding,
      message
    )

    expect(legacy.scope.id).toBe(taskBusReferenceScopeId(record))
    expect(firstAttempt.scope.id).toBe(taskBusAttemptScopeId('task-1', 'run-1', 'dispatch-1'))
    expect(firstAttempt.refId).not.toBe(legacy.refId)
    expect(firstAttempt.refId).not.toBe(secondAttempt.refId)
  })
})
