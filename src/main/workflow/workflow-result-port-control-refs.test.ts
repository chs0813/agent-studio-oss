import { describe, expect, it } from 'vitest'
import { ValueRefSchema, type ValueRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type { WorkflowNodeRun } from '../../shared/agent-studio/workflow-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { WorkflowDataPlane } from './workflow-data-plane'
import {
  agentTask,
  downstreamNode,
  NOW,
  resultRef,
  runWith,
  sourceNode
} from './workflow-data-plane-test-fixtures'
import { workflowOutputRefId } from './workflow-data-plane-utils'

function valueRef(overrides: Partial<ValueRef> = {}): ValueRef {
  return ValueRefSchema.parse({
    schemaVersion: 1,
    refId: 'task-bus:intent:source',
    kind: 'inline_json',
    scope: { kind: 'task', id: 'source-task:source-run' },
    schemaId: 'task-bus-dispatch-intent.v1',
    value: { requestDigest: 'request', inputDigest: 'input' },
    ...overrides
  })
}

async function resolve(source: WorkflowNodeRun, native = false): Promise<string> {
  const repository = new CollaborationKernelRepository(':memory:')
  try {
    repository.putReference(resultRef())
    repository.putWorkflowResultMaterialization({
      resultRef: resultRef(),
      value: 'Provider answer',
      updatedAt: NOW
    })
    const plane = new WorkflowDataPlane({
      repository,
      agents: { getManagedAgentInstances: () => [] },
      readProviderMessages: async () => {
        throw new Error('durable output must not open a provider session')
      }
    })
    const run = runWith([source])
    return await plane.resolvePrompt({
      task: agentTask({ answer: { kind: 'node_output', nodeId: 'source', port: 'result' } }),
      run: native ? { ...run, executionAuthority: 'native_orchestration' } : run,
      node: downstreamNode()
    })
  } finally {
    repository.close()
  }
}

describe('Workflow result port dispatch control references', () => {
  it.each([
    ['intent schema', { refId: 'control', schemaId: 'task-bus-dispatch-intent.v1' }],
    ['acceptance schema', { refId: 'control', schemaId: 'task-bus-outcome-acceptance.v1' }],
    ['legacy intent prefix', { refId: 'task-bus:intent:source', schemaId: undefined }],
    ['legacy acceptance prefix', { refId: 'task-bus:acceptance:source', schemaId: undefined }]
  ])('excludes %s and reads the durable provider reply', async (_label, overrides) => {
    await expect(resolve({ ...sourceNode(), valueRefs: [valueRef(overrides)] })).resolves.toBe(
      'Summarize Provider answer'
    )
  })

  it('retains legacy business values alongside intent and approval evidence', async () => {
    await expect(
      resolve({
        ...sourceNode(),
        valueRefs: [
          valueRef(),
          valueRef({
            refId: 'task-bus:acceptance:source',
            schemaId: 'task-bus-outcome-acceptance.v1'
          }),
          valueRef({ refId: 'legacy-output', schemaId: undefined, value: 'Business value' })
        ]
      })
    ).resolves.toBe('Summarize Business value')
  })

  it('retains a native output bound to the exact producer result', async () => {
    const business = valueRef({
      refId: workflowOutputRefId('workflow-run-1', 'source', 'Native value', resultRef().refId),
      scope: { kind: 'workflow', id: 'workflow-run-1' },
      schemaId: 'workflow.output.source',
      value: 'Native value'
    })
    await expect(
      resolve({ ...sourceNode(), valueRefs: [valueRef(), business] }, true)
    ).resolves.toBe('Summarize Native value')
  })

  it('still rejects foreign business scope instead of falling back to a provider reply', async () => {
    await expect(
      resolve({
        ...sourceNode(),
        valueRefs: [
          valueRef(),
          valueRef({
            refId: 'foreign-output',
            schemaId: undefined,
            scope: { kind: 'task', id: 'another-task' }
          })
        ]
      })
    ).rejects.toThrow('workflow_value_ref_scope_mismatch')
  })

  it('still rejects a native business value owned by another node', async () => {
    await expect(
      resolve(
        {
          ...sourceNode(),
          valueRefs: [
            valueRef(),
            valueRef({
              refId: 'foreign-output',
              schemaId: 'workflow.output.other',
              scope: { kind: 'workflow', id: 'workflow-run-1' }
            })
          ]
        },
        true
      )
    ).rejects.toThrow('workflow_value_ref_owner_mismatch')
  })

  it('does not invent a result when only control evidence exists', async () => {
    await expect(
      resolve({ ...sourceNode(), valueRefs: [valueRef()], resultRefs: [] })
    ).rejects.toThrow('workflow_node_output_empty')
  })
})
