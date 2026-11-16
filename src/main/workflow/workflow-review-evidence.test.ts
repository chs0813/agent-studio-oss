import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nativeLocalFileArtifactRef } from '../native-session/native-local-file-artifacts'
import {
  taskScopedArtifactRefs,
  taskBusAttemptScopeId
} from '../task-bus/task-bus-native-event-refs'
import type { WorkflowReviewNodeIdentity } from './workflow-review-execution-reader'
import { describe, expect, it, vi } from 'vitest'
import {
  CollaborationReferenceSchema,
  ResultRefSchema,
  ValueRefSchema
} from '../../shared/agent-studio/collaboration-kernel-types'
import { WorkflowRunRecordSchema } from '../../shared/agent-studio/workflow-types'
import { assertWorkflowReviewEvidenceScope } from './workflow-review-evidence'
import { workflowOutputRefId } from './workflow-data-plane-utils'

const value = ValueRefSchema.parse({
  schemaVersion: 1,
  kind: 'inline_json',
  schemaId: 'workflow.output.node',
  refId: workflowOutputRefId('run', 'node', { ok: true }, 'result'),
  scope: { kind: 'workflow', id: 'run' },
  value: { ok: true }
})
function fixture() {
  const result = ResultRefSchema.parse({
    schemaVersion: 1,
    refId: 'result',
    kind: 'provider_message',
    scope: { kind: 'task', id: taskBusAttemptScopeId('task', 'native-run', 'dispatch') },
    provider: 'codex',
    sessionId: 'session',
    messageId: 'message',
    ownerAgentId: 'agent'
  })
  if (result.kind !== 'provider_message') {
    throw new Error('fixture_provider_result_required')
  }
  const materialized = ValueRefSchema.parse({
    schemaVersion: 1,
    kind: 'inline_json',
    refId: 'materialized',
    schemaId: 'workflow.provider-result.text.v1',
    scope: result.scope,
    value: '{"ok":true}'
  })
  const run = WorkflowRunRecordSchema.parse({
    schemaVersion: 1,
    workflowRunId: 'run',
    correlationId: 'correlation',
    executionAuthority: 'native_orchestration',
    status: 'completed',
    definition: {
      schemaVersion: 1,
      workflowId: 'workflow',
      title: 'Workflow',
      nodes: [
        {
          id: 'node',
          kind: 'task',
          title: 'Task',
          task: {
            workspaceId: 'workspace',
            targetAgentId: 'agent',
            prompt: 'do',
            output: { mode: 'structured', schema: { type: 'object', required: ['ok'] } }
          }
        }
      ]
    },
    nodes: [
      {
        nodeId: 'node',
        kind: 'task',
        status: 'completed',
        attempts: 1,
        taskId: 'task',
        runId: 'native-run',
        dispatchId: 'dispatch',
        valueRefs: [value],
        resultRefs: [result],
        updatedAt: '2026-09-27T12:00:00.000Z'
      }
    ],
    updatedAt: '2026-09-27T12:00:00.000Z'
  })
  return {
    refId: value.refId,
    executorAgentId: 'agent',
    workflowRun: run,
    readNodeIdentity: vi.fn(
      (): WorkflowReviewNodeIdentity & {
        completion: NonNullable<WorkflowReviewNodeIdentity['completion']>
      } => ({
        workflowRunId: 'run',
        nativeRunId: 'native-run',
        nodeId: 'node',
        taskId: 'task',
        targetAgentId: 'agent',
        provider: 'codex',
        sessionId: 'session',
        authority: null,
        completion: {
          dispatchId: 'dispatch',
          turnId: 'turn',
          resultRef: structuredClone(result),
          valueRefs: [structuredClone(value)]
        }
      })
    ),
    repository: {
      getReference: vi.fn((id: string) => structuredClone(id === value.refId ? value : result)),
      getWorkflowResultMaterialization: vi.fn(() => structuredClone(materialized))
    }
  }
}

describe('workflow review evidence scope preflight', () => {
  it('verifies the compact original pointer and recorded file output after a later round replaces the file', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'studio-review-file-evidence-'))
    const input = fixture()
    const original = JSON.stringify(value.value)
    writeFileSync(join(cwd, 'draft.json'), original)
    const reference = nativeLocalFileArtifactRef({
      binding: { agent: 'codex', sessionId: 'session', cwd },
      rawPath: 'draft.json',
      sourceId: 'result'
    })
    if (!reference) {
      throw new Error('fixture file missing')
    }
    const node = input.workflowRun.nodes[0]!
    node.artifactRefs = taskScopedArtifactRefs(
      { taskId: 'task', runId: 'native-run', dispatchId: 'dispatch' },
      [reference]
    )
    input.workflowRun.definition.nodes[0]!.task!.output!.source = 'artifact_json'
    const identity = input.readNodeIdentity()!
    identity.authority = { executionHostId: 'local', approvedRoot: cwd }
    input.readNodeIdentity.mockReturnValue(identity)
    const materialized = input.repository.getWorkflowResultMaterialization()
    if (!materialized || materialized.kind !== 'inline_json') {
      throw new Error('fixture materialization missing')
    }
    materialized.value = JSON.stringify({
      schemaVersion: 1,
      artifactPath: 'draft.json',
      sha256: reference.sha256
    })
    input.repository.getWorkflowResultMaterialization.mockReturnValue(materialized)
    const getOriginalReference = input.repository.getReference
    const argument = {
      ...input,
      repository: {
        ...input.repository,
        getReference: (id: string) =>
          node.artifactRefs?.find((item) => item.refId === id) ?? getOriginalReference(id)
      }
    }
    try {
      // Old round replay must use authenticated captured refs, not today's overwritten file.
      writeFileSync(join(cwd, 'draft.json'), '{"ok":false}')
      expect(() => assertWorkflowReviewEvidenceScope(argument)).not.toThrow()
      materialized.value = JSON.stringify({
        schemaVersion: 1,
        artifactPath: 'draft.json',
        sha256: `sha256:${createHash('sha256').update('forged').digest('hex')}`
      })
      expect(() => assertWorkflowReviewEvidenceScope(argument)).toThrow(
        'workflow_review_evidence_artifact_mismatch'
      )
      materialized.value = JSON.stringify({
        schemaVersion: 1,
        artifactPath: '../outside.json',
        sha256: reference.sha256
      })
      expect(() => assertWorkflowReviewEvidenceScope(argument)).toThrow(
        'workflow_review_evidence_artifact_mismatch'
      )
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })
  it('authenticates a single fenced native JSON reply without replacing its original materialization', () => {
    const input = fixture()
    const recorded = input.repository.getWorkflowResultMaterialization()
    if (!recorded || recorded.kind !== 'inline_json') {
      throw new Error('fixture native materialization missing')
    }
    recorded.value = '```json\n{"ok":true}\n```'
    input.repository.getWorkflowResultMaterialization.mockReturnValue(recorded)
    expect(() => assertWorkflowReviewEvidenceScope(input)).not.toThrow()
    expect(recorded.value).toBe('```json\n{"ok":true}\n```')
  })
  it('accepts the exact stored completed executor output without mutating it', () => {
    const input = fixture()
    const before = structuredClone(input.workflowRun)
    expect(() => assertWorkflowReviewEvidenceScope(input)).not.toThrow()
    expect(input.workflowRun).toEqual(before)
  })
  it('rejects absent or differently keyed evidence', () => {
    const input = fixture()
    expect(() =>
      assertWorkflowReviewEvidenceScope({
        ...input,
        repository: { ...input.repository, getReference: () => null }
      })
    ).toThrow('workflow_review_evidence_not_found')
    expect(() => assertWorkflowReviewEvidenceScope({ ...input, refId: 'other' })).toThrow(
      'workflow_review_evidence_identity_invalid'
    )
  })
  it('rejects workflow scope, node membership and value substitution', () => {
    for (const change of [{ workflowRunId: 'other' }, { executionAuthority: undefined }]) {
      const input = fixture()
      expect(() =>
        assertWorkflowReviewEvidenceScope({
          ...input,
          workflowRun: { ...input.workflowRun, ...change }
        })
      ).toThrow('workflow_review_evidence_scope_mismatch')
    }
    for (const refs of [[], [{ ...value, value: { ok: false } }]]) {
      const input = fixture()
      input.workflowRun.nodes[0]!.valueRefs = refs
      expect(() => assertWorkflowReviewEvidenceScope(input)).toThrow(
        'workflow_review_evidence_node_mismatch'
      )
    }
    const input = fixture()
    input.workflowRun.nodes.push({ ...input.workflowRun.nodes[0]!, nodeId: 'second' })
    expect(() => assertWorkflowReviewEvidenceScope(input)).toThrow(
      'workflow_review_evidence_node_mismatch'
    )
  })
  it('rejects wrong executor, incomplete node and forged ownership digest', () => {
    const input = fixture()
    expect(() => assertWorkflowReviewEvidenceScope({ ...input, executorAgentId: 'other' })).toThrow(
      'workflow_review_evidence_producer_unverified'
    )
    input.workflowRun.nodes[0]!.status = 'running'
    expect(() => assertWorkflowReviewEvidenceScope(input)).toThrow(
      'workflow_review_evidence_producer_unverified'
    )
    const missingAttempt = fixture()
    missingAttempt.workflowRun.nodes[0]!.attempts = 0
    expect(() => assertWorkflowReviewEvidenceScope(missingAttempt)).toThrow(
      'workflow_review_evidence_producer_unverified'
    )
    const missingTaskBinding = fixture()
    missingTaskBinding.workflowRun.nodes[0]!.taskId = undefined
    expect(() => assertWorkflowReviewEvidenceScope(missingTaskBinding)).toThrow(
      'workflow_review_evidence_producer_unverified'
    )
    const forged = { ...value, refId: 'forged' }
    const next = fixture()
    next.workflowRun.nodes[0]!.valueRefs = [forged]
    expect(() =>
      assertWorkflowReviewEvidenceScope({
        ...next,
        refId: 'forged',
        repository: { ...next.repository, getReference: () => forged }
      })
    ).toThrow('workflow_review_evidence_producer_unverified')
  })

  it.each([
    'workflowRunId',
    'nativeRunId',
    'nodeId',
    'taskId',
    'targetAgentId',
    'provider',
    'sessionId'
  ] as const)('rejects a substituted native %s even when the output hash is unchanged', (field) => {
    const input = fixture()
    const identity = input.readNodeIdentity()
    input.readNodeIdentity.mockReturnValue({ ...identity, [field]: 'other' })
    expect(() => assertWorkflowReviewEvidenceScope(input)).toThrow(
      'workflow_review_evidence_native_identity_mismatch'
    )
  })
  it.each(['missing', 'dispatch', 'result', 'value'] as const)(
    'rejects %s completion evidence despite a matching projection',
    (change) => {
      const input = fixture()
      const identity = input.readNodeIdentity()
      if (change === 'missing') {
        expect(() =>
          assertWorkflowReviewEvidenceScope({
            ...input,
            readNodeIdentity: () => ({ ...identity, completion: null })
          })
        ).toThrow('workflow_review_evidence_completion_mismatch')
        return
      }
      if (change === 'dispatch') {
        identity.completion.dispatchId = 'other'
      }
      if (change === 'result') {
        identity.completion.resultRef.refId = 'other'
      }
      if (change === 'value') {
        identity.completion.valueRefs = []
      }
      input.readNodeIdentity.mockReturnValue(identity)
      expect(() => assertWorkflowReviewEvidenceScope(input)).toThrow(
        'workflow_review_evidence_completion_mismatch'
      )
    }
  )

  it('rejects missing native binding and missing result owner', () => {
    const input = fixture()
    expect(() =>
      assertWorkflowReviewEvidenceScope({ ...input, readNodeIdentity: () => null })
    ).toThrow('workflow_review_evidence_native_identity_mismatch')
    const result = input.workflowRun.nodes[0]!.resultRefs![0]!
    if (result.kind !== 'provider_message') {
      throw new Error('fixture_kind')
    }
    delete result.ownerAgentId
    expect(() => assertWorkflowReviewEvidenceScope(input)).toThrow(
      'workflow_review_evidence_native_identity_mismatch'
    )
  })
  it.each([undefined, 'new-dispatch'])('rejects missing or stale dispatch %s', (dispatchId) => {
    const input = fixture()
    input.workflowRun.nodes[0]!.dispatchId = dispatchId
    expect(() => assertWorkflowReviewEvidenceScope(input)).toThrow(
      'workflow_review_evidence_attempt_mismatch'
    )
  })
  it('rejects a task-only result scope even on the first attempt', () => {
    const input = fixture()
    input.workflowRun.nodes[0]!.resultRefs![0]!.scope.id = 'task:native-run'
    expect(() => assertWorkflowReviewEvidenceScope(input)).toThrow(
      'workflow_review_evidence_attempt_mismatch'
    )
  })
  it('rejects missing result registration or materialization', () => {
    const input = fixture()
    expect(() =>
      assertWorkflowReviewEvidenceScope({
        ...input,
        repository: {
          ...input.repository,
          getReference: (id) => (id === value.refId ? value : null)
        }
      })
    ).toThrow('workflow_review_evidence_materialization_missing')
    expect(() =>
      assertWorkflowReviewEvidenceScope({
        ...input,
        repository: { ...input.repository, getWorkflowResultMaterialization: () => null }
      })
    ).toThrow('workflow_review_evidence_materialization_missing')
  })
  it('rejects a substituted kernel result reference', () => {
    const input = fixture()
    const result = input.workflowRun.nodes[0]!.resultRefs![0]!
    const forged = ResultRefSchema.parse({ ...result, messageId: 'other' })
    if (forged.kind !== 'provider_message') {
      throw new Error('fixture_kind')
    }
    input.repository.getReference.mockImplementation((id) => (id === value.refId ? value : forged))
    expect(() => assertWorkflowReviewEvidenceScope(input)).toThrow(
      'workflow_result_ref_identity_conflict'
    )
  })
  it.each([
    ['value', '{"ok":false}', 'workflow_review_evidence_content_mismatch'],
    ['value', 'not json', 'workflow_structured_output_invalid'],
    ['value', '{}', 'workflow_structured_output_schema_required'],
    ['schemaId', 'wrong', 'workflow_result_materialization_schema_mismatch']
  ])('rejects materialization %s=%s', (field, replacement, error) => {
    const input = fixture()
    const materialized = input.repository.getWorkflowResultMaterialization()
    input.repository.getWorkflowResultMaterialization.mockReturnValue(
      ValueRefSchema.parse({ ...materialized, [field]: replacement })
    )
    expect(() => assertWorkflowReviewEvidenceScope(input)).toThrow(error)
  })
  it('rejects a materialization from another attempt', () => {
    const input = fixture()
    const materialized = input.repository.getWorkflowResultMaterialization()
    materialized.scope.id = 'old-attempt'
    input.repository.getWorkflowResultMaterialization.mockReturnValue(materialized)
    expect(() => assertWorkflowReviewEvidenceScope(input)).toThrow(
      'workflow_result_materialization_scope_mismatch'
    )
  })
  it.each([
    'workflow_output',
    'provider_message',
    'room_message',
    'task_result',
    'studio_file',
    'provider_artifact',
    'gateway_artifact'
  ])('does not certify %s merely from registered metadata', (kind) => {
    const fields = {
      workflow_output: { workflowRunId: 'run', nodeId: 'node' },
      provider_message: { provider: 'codex', sessionId: 's', messageId: 'm' },
      room_message: { roomId: 'room', messageId: 'm' },
      task_result: { taskId: 'task', runId: 'run' }
    }
    const extra =
      kind in fields
        ? Reflect.get(fields, kind)
        : {
            uri: 'file:///not-read',
            mediaType: 'text/plain',
            byteLength: 1,
            sha256: `sha256:${'a'.repeat(64)}`
          }
    const reference = CollaborationReferenceSchema.parse({
      schemaVersion: 1,
      refId: 'ref',
      scope: { kind: 'workflow', id: 'run' },
      kind,
      ...extra
    })
    expect(() =>
      assertWorkflowReviewEvidenceScope({
        ...fixture(),
        refId: 'ref',
        repository: { ...fixture().repository, getReference: () => reference }
      })
    ).toThrow('workflow_review_evidence_producer_unverified')
  })
})
