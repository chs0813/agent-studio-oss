import { describe, expect, it, vi } from 'vitest'
import type { JsonValue, WorkflowDefinitionV2 } from '../../shared/agent-studio/workflow-v2-types'
import {
  validateWorkflowInputAgainstSchema,
  workflowInputFieldsFromSchema
} from '../../shared/agent-studio/workflow-variable-contract'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { WorkflowV2DefinitionService } from './workflow-v2-definition-service'
import { adaptWorkflowV2ToV1 } from './workflow-v2-runtime-adapter'
import { WorkflowV2Compiler } from './workflow-v2-compiler'
import {
  HistoricalWorkflowRepository,
  seedHistoricalWorkflowVersion
} from './historical-workflow-version.fixture'

const NOW = '2026-08-31T11:00:00.000+08:00'

describe('WorkflowV2DefinitionService', () => {
  it('only reads retained immutable versions and never compiles or exposes fresh execution', () => {
    const repository = new HistoricalWorkflowRepository(':memory:')
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    try {
      const original = seedHistoricalWorkflowVersion({
        repository,
        compiler,
        definition: definition()
      })
      const later = seedHistoricalWorkflowVersion({
        repository,
        compiler,
        definition: { ...definition(), version: 2 }
      })
      const compile = vi.spyOn(compiler, 'compile')
      const service = new WorkflowV2DefinitionService({ repository })
      expect(service.list()).toEqual(repository.listWorkflowDefinitions())
      expect(service.get({ workflowId: original.definition.workflowId, version: 1 })).toEqual(
        original
      )
      expect(service.get({ workflowId: original.definition.workflowId, version: 2 })).toEqual(later)
      expect(service.get({ workflowId: original.definition.workflowId, version: 99 })).toBeNull()
      expect(original.planHash).toMatch(/^sha256:/)
      expect('run' in service).toBe(false)
      expect(compile).not.toHaveBeenCalled()
    } finally {
      repository.close()
    }
  })

  it('resolves static bindings at the runtime boundary and defers node outputs', () => {
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    const source = definition({
      promptTemplate: 'Research {{topic}}',
      bindings: { topic: { kind: 'workflow_input', path: '$.topic' } }
    })
    const plan = compiler.compile(source)
    const adapted = adaptWorkflowV2ToV1(source, plan, { topic: 'Cumora' })
    expect(adapted.nodes[0]).toMatchObject({ task: { prompt: 'Research Cumora' } })
    expect(() => adaptWorkflowV2ToV1(source, plan)).toThrow('workflow_v2_runtime_input_required')
    const typedSource = {
      ...source,
      inputSchema: {
        type: 'object',
        properties: { topic: { type: 'string' } },
        required: ['topic']
      }
    }
    expect(workflowInputFieldsFromSchema(typedSource.inputSchema)).toHaveLength(1)
    expect(() => validateWorkflowInputAgainstSchema(typedSource.inputSchema, { topic: 7 })).toThrow(
      'workflow_input_topic_type_invalid'
    )
    const typedPlan = compiler.compile(typedSource)
    expect(workflowInputFieldsFromSchema(typedSource.inputSchema)).toHaveLength(1)
    expect(() => adaptWorkflowV2ToV1(typedSource, typedPlan, { topic: 7 })).toThrow(
      'workflow_input_topic_type_invalid'
    )

    const deferred = definition({
      bindings: { result: { kind: 'node_output', nodeId: 'start', port: 'output' } }
    })
    const deferredPlan = compiler.compile(deferred)
    expect(adaptWorkflowV2ToV1(deferred, deferredPlan)).toMatchObject({
      nodes: [
        expect.objectContaining({
          task: expect.objectContaining({
            prompt: 'Research the topic',
            bindings: { result: { kind: 'node_output', nodeId: 'start', port: 'output' } }
          })
        })
      ]
    })
  })

  it('fails closed for fan-in min_success until partial-success readiness exists', () => {
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    const source = definition({})
    source.nodes.splice(1, 0, {
      id: 'fan-in',
      type: 'fan_in',
      typeVersion: 1,
      title: 'Collect',
      config: {
        inputs: { task: { kind: 'node_output', nodeId: 'task', port: 'result' } },
        mode: 'object',
        require: 'min_success',
        minSuccess: 1
      }
    })
    source.edges = [
      source.edges[0]!,
      {
        id: 'task-fan-in',
        source: { nodeId: 'task', port: 'result' },
        target: { nodeId: 'fan-in', port: 'input' }
      },
      {
        id: 'fan-in-end',
        source: { nodeId: 'fan-in', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ]
    const plan = compiler.compile(source)
    expect(() => adaptWorkflowV2ToV1(source, plan)).toThrow(
      'workflow_v2_runtime_fan_in_min_success_not_supported'
    )
  })
})

function definition(task: Record<string, JsonValue> = {}): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId: 'workflow-service-1',
    version: 1,
    lifecycle: 'draft',
    title: 'Service workflow',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'task',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Research',
        config: {
          target: { mode: 'fixed_agent', agentId: 'agent-1' },
          promptTemplate: 'Research the topic',
          bindings: {},
          output: { mode: 'reply_ref' },
          retryPolicy: { maxAttempts: 1, backoff: 'none' },
          legacyWorkspaceId: 'workspace-1',
          ...task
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
