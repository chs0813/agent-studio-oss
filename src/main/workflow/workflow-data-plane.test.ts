import { describe, expect, it } from 'vitest'
import {
  agentTask,
  downstreamNode,
  NOW,
  resultRef,
  runWith,
  sourceNode
} from './workflow-data-plane-test-fixtures'

import { ValueRefSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import {
  WorkflowRunRecordSchema,
  type WorkflowNodeRun,
  type WorkflowRunRecord
} from '../../shared/agent-studio/workflow-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { taskBusAttemptScopeId } from '../task-bus/task-bus-native-event-refs'
import { WorkflowDataPlane } from './workflow-data-plane'

describe('WorkflowDataPlane', () => {
  it('reads an exact durable provider materialization without opening a session', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      repository.putReference(resultRef())
      repository.putWorkflowResultMaterialization({
        resultRef: resultRef(),
        value: 'Durable provider answer',
        updatedAt: NOW
      })
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] },
        readProviderMessages: async () => {
          throw new Error('provider session must remain closed')
        }
      })

      expect(plane.readProviderResultMaterialization(resultRef())).toBe('Durable provider answer')
      expect(() =>
        plane.readProviderResultMaterialization({
          ...resultRef(),
          messageId: 'different-message'
        })
      ).toThrow('workflow_result_ref_identity_conflict')
      expect(
        plane.readProviderResultMaterialization({
          ...resultRef(),
          refId: 'legacy-provider-result'
        })
      ).toBeNull()
    } finally {
      repository.close()
    }
  })

  it('reads a legacy provider result from a serialized run into a downstream prompt', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      repository.putReference(resultRef())
      repository.putWorkflowResultMaterialization({
        resultRef: resultRef(),
        value: 'Codex answer',
        updatedAt: NOW
      })
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })
      const run = WorkflowRunRecordSchema.parse(JSON.parse(JSON.stringify(runWith([sourceNode()]))))
      const task = agentTask({
        answer: { kind: 'node_output', nodeId: 'source', port: 'result' }
      })

      await expect(
        plane.resolvePrompt({
          task,
          run,
          node: {
            nodeId: 'downstream',
            kind: 'task',
            status: 'queued',
            attempts: 0,
            updatedAt: NOW
          }
        })
      ).resolves.toBe('Summarize Codex answer')
    } finally {
      repository.close()
    }
  })

  it('rejects a node output value owned by another workflow run', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const plane = new WorkflowDataPlane({
      repository,
      agents: { getManagedAgentInstances: () => [] }
    })
    const run = runWith([
      {
        ...sourceNode(),
        resultRefs: [],
        valueRefs: [
          ValueRefSchema.parse({
            schemaVersion: 1,
            refId: 'foreign-workflow-value',
            kind: 'inline_json',
            scope: { kind: 'workflow', id: 'another-workflow-run' },
            value: 'private value'
          })
        ]
      }
    ])

    try {
      await expect(
        plane.resolvePrompt({
          task: agentTask({ answer: { kind: 'node_output', nodeId: 'source', port: 'result' } }),
          run,
          node: downstreamNode()
        })
      ).rejects.toThrow('workflow_value_ref_scope_mismatch')
    } finally {
      repository.close()
    }
  })

  it('rejects a native value detached from its source node terminal result', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const plane = new WorkflowDataPlane({
      repository,
      agents: { getManagedAgentInstances: () => [] }
    })
    const staleValues = [
      ValueRefSchema.parse({
        schemaVersion: 1,
        refId: 'another-node-output',
        kind: 'inline_json',
        scope: { kind: 'workflow', id: 'workflow-run-1' },
        schemaId: 'workflow.output.another-node',
        value: 'private value'
      }),
      ValueRefSchema.parse({
        schemaVersion: 1,
        refId: 'earlier-attempt-output',
        kind: 'inline_json',
        scope: { kind: 'workflow', id: 'workflow-run-1' },
        schemaId: 'workflow.output.source',
        value: 'stale value'
      })
    ]

    try {
      for (const valueRef of staleValues) {
        const run: WorkflowRunRecord = {
          ...runWith([{ ...sourceNode(), valueRefs: [valueRef] }]),
          executionAuthority: 'native_orchestration'
        }
        await expect(
          plane.resolvePrompt({
            task: agentTask({ answer: { kind: 'node_output', nodeId: 'source', port: 'result' } }),
            run,
            node: downstreamNode()
          })
        ).rejects.toThrow('workflow_value_ref_owner_mismatch')
      }
    } finally {
      repository.close()
    }
  })

  it('keeps exact task-scoped values readable for legacy workflow data', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const plane = new WorkflowDataPlane({
      repository,
      agents: { getManagedAgentInstances: () => [] }
    })
    const run = WorkflowRunRecordSchema.parse(
      JSON.parse(
        JSON.stringify(
          runWith([
            {
              ...sourceNode(),
              resultRefs: [],
              valueRefs: [
                ValueRefSchema.parse({
                  schemaVersion: 1,
                  refId: 'legacy-task-value',
                  kind: 'inline_json',
                  scope: { kind: 'task', id: 'source-task:source-run' },
                  value: 'legacy value'
                })
              ]
            }
          ])
        )
      )
    )

    try {
      await expect(
        plane.resolvePrompt({
          task: agentTask({ answer: { kind: 'node_output', nodeId: 'source', port: 'result' } }),
          run,
          node: downstreamNode()
        })
      ).resolves.toBe('Summarize legacy value')
    } finally {
      repository.close()
    }
  })

  it('rejects a task-scoped value from a previous dispatch attempt', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const plane = new WorkflowDataPlane({
      repository,
      agents: { getManagedAgentInstances: () => [] }
    })
    const run = runWith([
      {
        ...sourceNode(),
        attempts: 2,
        dispatchId: 'dispatch-2',
        resultRefs: [],
        valueRefs: [
          ValueRefSchema.parse({
            schemaVersion: 1,
            refId: 'prior-attempt-value',
            kind: 'inline_json',
            scope: {
              kind: 'task',
              id: taskBusAttemptScopeId('source-task', 'source-run', 'dispatch-1')
            },
            value: 'stale value'
          })
        ]
      }
    ])

    try {
      await expect(
        plane.resolvePrompt({
          task: agentTask({ answer: { kind: 'node_output', nodeId: 'source', port: 'result' } }),
          run,
          node: downstreamNode()
        })
      ).rejects.toThrow('workflow_value_ref_scope_mismatch')
    } finally {
      repository.close()
    }
  })

  it('creates a durable fan-in value and lets a later node consume it', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      repository.putReference(resultRef())
      repository.putWorkflowResultMaterialization({
        resultRef: resultRef(),
        value: 'Codex answer',
        updatedAt: NOW
      })
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })
      const fanInDefinition = {
        id: 'fan-in',
        kind: 'fan_in' as const,
        title: 'Collect',
        dependsOn: ['source'],
        fanIn: {
          inputs: { answer: { kind: 'node_output', nodeId: 'source', port: 'result' } },
          mode: 'object' as const,
          require: 'all' as const
        }
      }
      const run = runWith([sourceNode()])
      const fanInNode: WorkflowNodeRun = {
        nodeId: 'fan-in',
        kind: 'fan_in',
        status: 'queued',
        attempts: 0,
        updatedAt: NOW
      }
      const valueRef = await plane.materializeFanIn({
        run,
        node: fanInNode,
        definition: fanInDefinition
      })
      expect(valueRef).toMatchObject({ kind: 'inline_json', value: { answer: 'Codex answer' } })

      run.nodes.push({ ...fanInNode, status: 'completed', valueRefs: [valueRef!] })
      const downstream = agentTask({
        answer: { kind: 'node_output', nodeId: 'fan-in', port: 'result' }
      })
      await expect(plane.resolvePrompt({ task: downstream, run, node: fanInNode })).resolves.toBe(
        'Summarize {"answer":"Codex answer"}'
      )
    } finally {
      repository.close()
    }
  })

  it('parses structured output into a bounded ValueRef and rejects invalid JSON', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      repository.putReference(resultRef())
      repository.putWorkflowResultMaterialization({
        resultRef: resultRef(),
        value: '{"ok":true}',
        updatedAt: NOW
      })
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })
      const node = sourceNode()
      const run = runWith([node])
      run.definition.nodes = [
        {
          id: 'source',
          kind: 'task',
          title: 'Source',
          dependsOn: [],
          task: {
            workspaceId: 'workspace-1',
            targetAgentId: 'source-agent',
            prompt: 'source',
            maxAttempts: 1,
            output: { mode: 'structured', schema: { type: 'object' } }
          }
        }
      ]
      const valueRef = await plane.materializeStructuredOutput({
        run,
        node,
        record: { resultRefs: [resultRef()] }
      })
      expect(valueRef).toMatchObject({ kind: 'inline_json', value: { ok: true } })

      repository.putWorkflowResultMaterialization({
        resultRef: resultRef(),
        value: 'not-json',
        updatedAt: NOW
      })
      await expect(
        plane.materializeStructuredOutput({
          run,
          node,
          record: { resultRefs: [resultRef()] }
        })
      ).rejects.toThrow('workflow_structured_output_invalid')
      const task = run.definition.nodes[0]?.task
      if (!task?.output) {
        throw new Error('fixture output missing')
      }
      task.output.source = 'artifact_json'
      await expect(
        plane.materializeStructuredOutput({ run, node, record: { resultRefs: [resultRef()] } })
      ).rejects.toThrow('workflow_artifact_json_native_binding_required')
    } finally {
      repository.close()
    }
  })

  it('persists a live provider message and can recover it through the reader after a restart', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const message: NativeChatMessage = {
      id: 'message-1',
      role: 'assistant',
      blocks: [{ type: 'text', text: 'Recovered answer' }],
      timestamp: 1,
      source: 'hook'
    }
    try {
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })
      plane.persistProviderMessage({
        reference: resultRef(),
        message,
        updatedAt: NOW
      })
      expect(repository.getWorkflowResultMaterialization(resultRef().refId)).toMatchObject({
        value: 'Recovered answer'
      })
    } finally {
      repository.close()
    }
  })

  it('rejects a provider result reference from another task scope', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      const foreignReference = {
        ...resultRef(),
        scope: { kind: 'task' as const, id: 'other-task:other-run' }
      }
      repository.putReference(foreignReference)
      repository.putWorkflowResultMaterialization({
        resultRef: foreignReference,
        value: 'foreign answer',
        updatedAt: NOW
      })
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })

      await expect(
        plane.resolvePrompt({
          task: agentTask({ answer: { kind: 'node_output', nodeId: 'source', port: 'result' } }),
          run: runWith([
            {
              ...sourceNode(),
              resultRefs: [foreignReference]
            }
          ]),
          node: {
            nodeId: 'downstream',
            kind: 'task',
            status: 'queued',
            attempts: 0,
            updatedAt: NOW
          }
        })
      ).rejects.toThrow('workflow_result_ref_scope_mismatch')
    } finally {
      repository.close()
    }
  })

  it('rejects a provider result reference from a previous attempt of the same task', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      const previousAttemptReference = {
        ...resultRef(),
        refId: 'provider-result-attempt-1',
        scope: {
          kind: 'task' as const,
          id: taskBusAttemptScopeId('source-task', 'source-run', 'dispatch-1')
        }
      }
      repository.putReference(previousAttemptReference)
      repository.putWorkflowResultMaterialization({
        resultRef: previousAttemptReference,
        value: 'stale answer',
        updatedAt: NOW
      })
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })

      await expect(
        plane.resolvePrompt({
          task: agentTask({ answer: { kind: 'node_output', nodeId: 'source', port: 'result' } }),
          run: runWith([
            {
              ...sourceNode(),
              attempts: 2,
              dispatchId: 'dispatch-2',
              resultRefs: [previousAttemptReference]
            }
          ]),
          node: downstreamNode()
        })
      ).rejects.toThrow('workflow_result_ref_scope_mismatch')
    } finally {
      repository.close()
    }
  })

  it('keeps a single-attempt legacy result readable after dispatch projection', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      const legacyReference = resultRef()
      repository.putReference(legacyReference)
      repository.putWorkflowResultMaterialization({
        resultRef: legacyReference,
        value: 'legacy answer',
        updatedAt: NOW
      })
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })

      await expect(
        plane.resolvePrompt({
          task: agentTask({ answer: { kind: 'node_output', nodeId: 'source', port: 'result' } }),
          run: runWith([
            {
              ...sourceNode(),
              dispatchId: 'dispatch-1',
              resultRefs: [legacyReference]
            }
          ]),
          node: downstreamNode()
        })
      ).resolves.toBe('Summarize legacy answer')
    } finally {
      repository.close()
    }
  })

  it('fails closed for a retried legacy result without dispatch identity', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      const legacyReference = resultRef()
      repository.putReference(legacyReference)
      repository.putWorkflowResultMaterialization({
        resultRef: legacyReference,
        value: 'ambiguous answer',
        updatedAt: NOW
      })
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })

      await expect(
        plane.resolvePrompt({
          task: agentTask({ answer: { kind: 'node_output', nodeId: 'source', port: 'result' } }),
          run: runWith([
            {
              ...sourceNode(),
              attempts: 2,
              resultRefs: [legacyReference]
            }
          ]),
          node: downstreamNode()
        })
      ).rejects.toThrow('workflow_result_ref_scope_mismatch')
    } finally {
      repository.close()
    }
  })
})
