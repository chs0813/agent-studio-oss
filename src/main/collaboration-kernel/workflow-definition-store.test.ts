import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import type { WorkflowDefinitionV2 } from '../../shared/agent-studio/workflow-v2-types'
import { CollaborationKernelRepository } from './collaboration-kernel-repository'
import { createBuiltinWorkflowNodeRegistry } from '../workflow-v2/workflow-node-registry'
import { WorkflowV2Compiler } from '../workflow-v2/workflow-v2-compiler'
import {
  HistoricalWorkflowRepository,
  seedHistoricalWorkflowVersion
} from '../workflow-v2/historical-workflow-version.fixture'

const NOW = '2026-08-31T10:00:00.000+08:00'
const PUBLISHED_AT = '2026-08-31T10:01:00.000+08:00'

describe('CollaborationWorkflowDefinitionStore historical reads', () => {
  it('exposes Studio authoring on the original definition owner and retains no rollback writer', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      expect(typeof repository.saveWorkflowDraft).toBe('function')
      expect(typeof repository.publishWorkflowDraft).toBe('function')
      expect('rollbackWorkflowDefinition' in repository).toBe(false)
    } finally {
      repository.close()
    }
  })

  it('keeps exact version reads and latest summaries for retained published history', () => {
    const repository = new HistoricalWorkflowRepository(':memory:')
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    try {
      const first = seedHistoricalWorkflowVersion({
        repository,
        compiler,
        definition: definition(),
        publishedAt: PUBLISHED_AT
      })
      const second = seedHistoricalWorkflowVersion({
        repository,
        compiler,
        definition: { ...definition(), version: 2, title: 'Second version' },
        publishedAt: PUBLISHED_AT
      })
      expect(repository.getWorkflowDefinition('workflow-w2-1', 1)).toEqual(first)
      expect(repository.getPublishedWorkflowDefinition('workflow-w2-1')).toEqual(second)
      expect(repository.getWorkflowDefinition('workflow-w2-1', 99)).toBeNull()
      expect(repository.listWorkflowDefinitions()).toEqual([
        expect.objectContaining({
          workflowId: 'workflow-w2-1',
          title: 'Second version',
          lifecycle: 'published',
          latestPublishedVersion: 2,
          publishedVersions: [1, 2]
        })
      ])
    } finally {
      repository.close()
    }
  })

  it('reads a retained draft without hiding explicitly selected published history', () => {
    const repository = new HistoricalWorkflowRepository(':memory:')
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    try {
      const published = seedHistoricalWorkflowVersion({
        repository,
        compiler,
        definition: definition(),
        publishedAt: PUBLISHED_AT
      })
      const draft = repository.seedHistoricalDraft({
        ...definition(),
        version: 2,
        title: 'Retained draft'
      })
      expect(repository.getWorkflowDefinition('workflow-w2-1')).toEqual(draft)
      expect(repository.getWorkflowDefinitionDraft('workflow-w2-1')).toEqual(draft)
      expect(repository.getWorkflowDefinition('workflow-w2-1', 1)).toEqual(published)
      expect(repository.listWorkflowDefinitions()).toEqual([
        expect.objectContaining({
          lifecycle: 'draft',
          title: 'Retained draft',
          draftVersion: 2,
          latestPublishedVersion: 1,
          publishedVersions: [1]
        })
      ])
    } finally {
      repository.close()
    }
  })

  it('reopens persisted snapshots with the production read-only repository', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-studio-workflow-history-'))
    const dbPath = join(directory, 'collaboration-kernel.sqlite')
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    try {
      const writer = new HistoricalWorkflowRepository(dbPath)
      let published
      let draft
      try {
        published = seedHistoricalWorkflowVersion({
          repository: writer,
          compiler,
          definition: definition(),
          publishedAt: PUBLISHED_AT
        })
        draft = writer.seedHistoricalDraft({ ...definition(), version: 2 })
      } finally {
        writer.close()
      }
      const reader = new CollaborationKernelRepository(dbPath)
      try {
        expect(reader.getPublishedWorkflowDefinition('workflow-w2-1', 1)).toEqual(published)
        expect(reader.getWorkflowDefinitionDraft('workflow-w2-1')).toEqual(draft)
      } finally {
        reader.close()
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

function definition(): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId: 'workflow-w2-1',
    version: 1,
    lifecycle: 'draft',
    title: 'Workflow W2',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'task',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Task',
        config: {
          target: { mode: 'fixed_agent', agentId: 'agent-1' },
          promptTemplate: 'Do the work',
          bindings: {},
          output: { mode: 'reply_ref' },
          retryPolicy: { maxAttempts: 1, backoff: 'none' },
          legacyWorkspaceId: 'workspace-1'
        }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'start-task',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'task', port: 'input' }
      },
      {
        id: 'task-end',
        source: { nodeId: 'task', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ],
    createdAt: NOW,
    updatedAt: NOW
  }
}
