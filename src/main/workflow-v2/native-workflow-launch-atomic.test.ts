import { afterEach, expect, it, vi } from 'vitest'
import { OrchestrationDb } from '../runtime/orchestration/db'
import type { WorkflowDefinitionV2 } from '../../shared/agent-studio/workflow-v2-types'
import { WorkflowV2Compiler } from './workflow-v2-compiler'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { LegacyNativeWorkflowFixture } from './legacy-native-workflow.fixture'
import { NativeWorkflowExecutionBindingRepository } from './native-workflow-execution-binding-repository'
import { nativeWorkflowCoordinatorKey } from './native-workflow-launch-policy'

afterEach(() => vi.restoreAllMocks())
function input() {
  const definition: WorkflowDefinitionV2 = {
    schemaVersion: 2,
    workflowId: 'source',
    version: 1,
    lifecycle: 'published',
    title: 'Atomic workflow',
    inputSchema: {},
    outputSchema: {},
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'review',
        type: 'approval',
        typeVersion: 1,
        title: 'Review',
        config: { prompt: 'Atomic review' }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'one',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'review', port: 'input' }
      },
      {
        id: 'two',
        source: { nodeId: 'review', port: 'approved' },
        target: { nodeId: 'end', port: 'input' }
      }
    ]
  }
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(definition)
  return {
    request: {
      workflowId: 'source',
      version: 1,
      workflowRunId: 'atomic-run',
      correlationId: 'atomic-ticket'
    },
    published: { definition, planHash: plan.planHash, publishedAt: definition.updatedAt },
    plan
  }
}

it('rolls back the entire original run/task/binding launch when the final mapping write fails', () => {
  const db = new OrchestrationDb(':memory:')
  const authority = new LegacyNativeWorkflowFixture({
    orchestrationDb: db,
    agents: { getManagedAgentInstances: () => [] },
    nativeSessionAdapters: new Map()
  })
  try {
    vi.spyOn(NativeWorkflowExecutionBindingRepository.prototype, 'insert').mockImplementationOnce(
      () => {
        throw new Error('mapping_write_failed')
      }
    )
    expect(() => authority.start(input())).toThrow('mapping_write_failed')
    expect(
      db.db
        .prepare('SELECT id FROM runs WHERE coordinator_pane_key = ?')
        .all(nativeWorkflowCoordinatorKey('atomic-run'))
    ).toHaveLength(0)
    expect(
      db.db.prepare('SELECT id FROM tasks WHERE spec = ?').all('approval:Atomic review')
    ).toHaveLength(0)
  } finally {
    db.close()
  }
})

it('commits one original mapping and treats a repeated workflow run identity as a read', async () => {
  const db = new OrchestrationDb(':memory:')
  const authority = new LegacyNativeWorkflowFixture({
    orchestrationDb: db,
    agents: { getManagedAgentInstances: () => [] },
    nativeSessionAdapters: new Map()
  })
  try {
    const first = await authority.run(input())
    const replay = authority.start(input())
    expect(replay.workflowRunId).toBe(first.workflowRunId)
    expect(
      db.db
        .prepare('SELECT id FROM runs WHERE coordinator_pane_key = ?')
        .all(nativeWorkflowCoordinatorKey('atomic-run'))
    ).toHaveLength(1)
    expect(
      db.db.prepare('SELECT id FROM tasks WHERE spec = ?').all('approval:Atomic review')
    ).toHaveLength(1)
  } finally {
    db.close()
  }
})

it('keeps an outer transaction and its unrelated run when a nested create fails', () => {
  const db = new OrchestrationDb(':memory:')
  try {
    db.db.exec('BEGIN IMMEDIATE')
    const first = db.createRun({
      objective: 'keep',
      coordinatorHandle: 'same',
      coordinatorPaneKey: 'same'
    })
    db.db.exec(
      "CREATE TEMP TRIGGER fail_nested_run BEFORE INSERT ON runs WHEN NEW.objective = 'fail' BEGIN SELECT RAISE(ABORT, 'nested_failure'); END"
    )
    expect(() =>
      db.createRun({ objective: 'fail', coordinatorHandle: 'same', coordinatorPaneKey: 'same' })
    ).toThrow('nested_failure')
    expect(db.db.isTransaction).toBe(true)
    expect(db.getRun(first.id)?.coordinator_pane_key).toBe('same')
    db.db.exec('COMMIT')
    expect(db.getRun(first.id)?.objective).toBe('keep')
  } finally {
    db.close()
  }
})

it('does not start another drive when a competing launch wins after the first read', async () => {
  const db = new OrchestrationDb(':memory:')
  const deps = {
    orchestrationDb: db,
    agents: { getManagedAgentInstances: () => [] },
    nativeSessionAdapters: new Map()
  }
  const first = new LegacyNativeWorkflowFixture(deps)
  try {
    await first.run(input())
    const competitor = new LegacyNativeWorkflowFixture(deps)
    const drive = vi.spyOn(competitor, 'driveRun')
    vi.spyOn(NativeWorkflowExecutionBindingRepository.prototype, 'get').mockReturnValueOnce(null)
    expect(competitor.start(input()).workflowRunId).toBe('atomic-run')
    await Promise.resolve()
    expect(drive).not.toHaveBeenCalled()
  } finally {
    db.close()
  }
})
