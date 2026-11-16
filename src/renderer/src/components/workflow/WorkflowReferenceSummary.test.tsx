// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  WorkflowNodeRun,
  WorkflowRunRecord
} from '../../../../shared/agent-studio/workflow-types'
import { WorkflowReferenceSummary } from './WorkflowReferenceSummary'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const sourceNode = {
  nodeId: 'source',
  kind: 'task',
  status: 'completed',
  attempts: 1,
  resultRefs: [],
  artifactRefs: [],
  valueRefs: [],
  updatedAt: '2026-01-01T00:00:00.000Z'
} as WorkflowNodeRun

const targetNode = {
  nodeId: 'target',
  kind: 'task',
  status: 'queued',
  attempts: 0,
  updatedAt: '2026-01-01T00:00:00.000Z'
} as WorkflowNodeRun

const run = {
  definition: {
    nodes: [
      { id: 'source', task: undefined },
      {
        id: 'target',
        task: {
          bindings: {
            input: { kind: 'node_output', nodeId: 'source', port: 'text' }
          }
        }
      }
    ]
  },
  nodes: [sourceNode, targetNode]
} as unknown as Pick<WorkflowRunRecord, 'definition' | 'nodes'>

describe('WorkflowReferenceSummary', () => {
  let root: Root | null = null

  afterEach(() => {
    act(() => root?.unmount())
    root = null
  })

  it('shows explicit producer and consumer edges', () => {
    const container = document.createElement('div')
    root = createRoot(container)
    act(() => root?.render(<WorkflowReferenceSummary run={run} node={targetNode} />))
    expect(container.textContent).toContain('Data handoff')
    expect(container.textContent).toContain('Consumes explicit outputs from')
    expect(container.textContent).toContain('source')
  })

  it('keeps missing edges explicitly unknown', () => {
    const container = document.createElement('div')
    root = createRoot(container)
    const isolatedNode = { ...sourceNode, nodeId: 'isolated' }
    const isolatedRun = {
      definition: { nodes: [{ id: 'isolated', task: undefined }] },
      nodes: [isolatedNode]
    } as unknown as Pick<WorkflowRunRecord, 'definition' | 'nodes'>
    act(() => root?.render(<WorkflowReferenceSummary run={isolatedRun} node={isolatedNode} />))
    expect(container.textContent).toContain('No persisted reference edge is available')
  })
})
