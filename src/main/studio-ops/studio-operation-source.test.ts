import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { WorkflowRunRecordSchema } from '../../shared/agent-studio/workflow-types'
import { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { readStudioOperations } from './studio-operation-source'
const owner = vi.hoisted(() => ({ read: vi.fn(() => null) }))
vi.mock('../startup/studio-orchestration-owner', () => ({
  readStudioOrchestrationOwner: owner.read
}))
const run = WorkflowRunRecordSchema.parse({
  schemaVersion: 1,
  workflowRunId: 'run',
  correlationId: 'ticket',
  status: 'blocked',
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
      status: 'blocked',
      attempts: 1,
      failureReason: 'Original failure',
      updatedAt: '2026-11-01T00:00:00Z'
    }
  ],
  updatedAt: '2026-11-01T00:00:00Z'
})
it('keeps original legacy run facts without inventing ticket links or a ready Ticket owner', () => {
  const directory = mkdtempSync(join(tmpdir(), 'studio-u5-source-'))
  const room = new RoomV2Runtime(directory, { messages: [], agents: [] })
  try {
    const result = readStudioOperations(
      { getWorkflowRuns: () => [run], listAutomations: () => [], listAutomationRuns: () => [] },
      room
    )
    expect(result.workflows[0]).toMatchObject({
      runId: 'run',
      status: 'blocked',
      verification: 'unverified',
      target: null,
      nodes: [{ failureReason: 'Original failure', target: null }]
    })
    expect(result.unavailable).toContain('external:owner_unavailable')
    expect(result.n8n.configuration).toBe('unavailable')
    expect(room.repository.listRooms()).toEqual([])
  } finally {
    room.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
