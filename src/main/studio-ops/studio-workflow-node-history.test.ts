import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { WorkflowRunRecordSchema } from '../../shared/agent-studio/workflow-types'
import { readNativeChatTranscriptCached } from '../native-chat/transcript-read-cache'
import { readStudioWorkflowNodeHistory } from './studio-workflow-node-history'
import { readNativeChatSession } from '../ipc/native-chat-read-session'
vi.mock('../startup/studio-orchestration-owner', () => ({
  readStudioOrchestrationOwner: () => null
}))
vi.mock('../ipc/native-chat-read-session', () => ({ readNativeChatSession: vi.fn() }))
const run = WorkflowRunRecordSchema.parse({
  schemaVersion: 1,
  workflowRunId: 'run',
  correlationId: 'ticket',
  status: 'queued',
  definition: {
    schemaVersion: 1,
    workflowId: 'method',
    title: 'Method',
    nodes: [{ id: 'node', kind: 'task', title: 'Task' }]
  },
  nodes: [
    {
      nodeId: 'node',
      kind: 'task',
      status: 'queued',
      attempts: 0,
      updatedAt: '2026-11-01T00:00:00Z'
    }
  ],
  updatedAt: '2026-11-01T00:00:00Z'
})
const input = { ticketId: 'ticket', runId: 'run', nodeId: 'node' }
const source = {
  binding: { agent: 'claude' as const, sessionId: 'node-session', cwd: '/fixture' },
  workspaceId: 'workspace',
  executionHostId: 'local'
}

it('reads an exact fixture transcript through the original byte reader and never resumes or adopts', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-u5-history-'))
  const file = join(directory, 'node-session.jsonl')
  writeFileSync(
    file,
    `${JSON.stringify({ type: 'user', uuid: 'u', message: { role: 'user', content: 'fixture' }, timestamp: '2026-11-01T00:00:00Z' })}\n`
  )
  try {
    const value = {
      ...source,
      binding: { ...source.binding, cwd: directory, transcriptPath: file }
    }
    const result = await readStudioWorkflowNodeHistory(input, {
      readWorkflow: () => ({ run }),
      readNode: () => value,
      readTranscript: readNativeChatTranscriptCached
    })
    expect(result.available).toBe(true)
    if (result.available) {
      expect(result.messages).toHaveLength(1)
      expect(result.source).toEqual(value)
    }
    expect(readNativeChatSession).not.toHaveBeenCalled()
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
it('never falls back on missing, failed, queued, remote or mismatched source identities', async () => {
  const readTranscript = vi.fn(async () => ({ error: 'fixture missing', notFound: true as const }))
  const deps = { readWorkflow: () => ({ run }), readNode: () => source, readTranscript }
  expect(await readStudioWorkflowNodeHistory(input, deps)).toEqual({
    available: false,
    reason: 'workflow_history_not_found'
  })
  expect(await readStudioWorkflowNodeHistory(input, { ...deps, readNode: () => null })).toEqual({
    available: false,
    reason: 'workflow_node_not_started'
  })
  expect(
    await readStudioWorkflowNodeHistory(input, {
      ...deps,
      readNode: () => ({ ...source, executionHostId: 'ssh:fixture' })
    })
  ).toEqual({ available: false, reason: 'workflow_session_remote' })
  expect(await readStudioWorkflowNodeHistory({ ...input, runId: 'other' }, deps)).toEqual({
    available: false,
    reason: 'workflow_binding_unverified'
  })
  expect(readTranscript).toHaveBeenCalledOnce()
  expect(readNativeChatSession).not.toHaveBeenCalled()
})

it('keeps failed reads, unsupported providers and lineage changes unavailable without any adapter fallback', async () => {
  const readTranscript = vi.fn(async () => {
    throw new Error('fixture IO failure')
  })
  const deps = { readWorkflow: () => ({ run }), readNode: () => source, readTranscript }
  expect(await readStudioWorkflowNodeHistory(input, deps)).toEqual({
    available: false,
    reason: 'workflow_history_read_failed'
  })
  expect(
    await readStudioWorkflowNodeHistory(input, {
      ...deps,
      readNode: () => ({ ...source, binding: { ...source.binding, agent: 'openclaw' } })
    })
  ).toEqual({ available: false, reason: 'workflow_history_unsupported' })
  let reads = 0
  expect(
    await readStudioWorkflowNodeHistory(input, {
      ...deps,
      readTranscript: async () => ({ messages: [] }),
      readNode: () =>
        ++reads === 1 ? source : { ...source, binding: { ...source.binding, sessionId: 'changed' } }
    })
  ).toEqual({ available: false, reason: 'workflow_session_changed' })
  await expect(
    readStudioWorkflowNodeHistory({ ...input, binding: source.binding }, deps)
  ).rejects.toThrow()
  expect(readNativeChatSession).not.toHaveBeenCalled()
})
