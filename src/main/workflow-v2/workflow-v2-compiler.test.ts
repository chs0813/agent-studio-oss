import { describe, expect, it } from 'vitest'

import type { WorkflowDefinitionV2 } from '../../shared/agent-studio/workflow-v2-types'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { WorkflowV2Compiler } from './workflow-v2-compiler'

const NOW = '2026-08-29T10:00:00.000+08:00'

describe('WorkflowV2Compiler', () => {
  it('compiles a version-bound DAG into a deterministic immutable plan', () => {
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    const definition = workflowDefinition()
    const first = compiler.compile(definition)
    const second = compiler.compile(structuredClone(definition))

    expect(first.planHash).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(second).toEqual(first)
    expect(first.nodes.map((node) => node.id)).toEqual([
      'start',
      'research',
      'review',
      'approval',
      'end'
    ])
    expect(first).toMatchObject({ workflowId: 'workflow-1', definitionVersion: 1 })
  })

  it('rejects an unknown node version instead of silently using the latest descriptor', () => {
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    const definition = workflowDefinition()
    definition.nodes[1] = { ...definition.nodes[1]!, typeVersion: 99 }
    expect(() => compiler.compile(definition)).toThrow('workflow_node_descriptor_not_found')
  })

  it('rejects invalid ports, incompatible port types, cycles and duplicate edges', () => {
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    const badPort = workflowDefinition()
    badPort.edges[0] = {
      ...badPort.edges[0]!,
      source: { nodeId: 'start', port: 'missing' }
    }
    expect(() => compiler.compile(badPort)).toThrow('workflow_edge_source_port_not_found')

    const incompatible = workflowDefinition()
    incompatible.edges[0] = {
      ...incompatible.edges[0]!,
      target: { nodeId: 'approval', port: 'decision' }
    }
    expect(() => compiler.compile(incompatible)).toThrow('workflow_edge_port_type_mismatch')

    const cyclic = workflowDefinition()
    cyclic.edges.push({
      id: 'cycle',
      source: { nodeId: 'approval', port: 'approved' },
      target: { nodeId: 'research', port: 'input' }
    })
    expect(() => compiler.compile(cyclic)).toThrow('workflow_cycle')

    const duplicate = workflowDefinition()
    duplicate.edges.push({ ...duplicate.edges[0]!, id: 'duplicate' })
    expect(() => compiler.compile(duplicate)).toThrow('workflow_duplicate_connection')
  })

  it('requires one start and one end node and refuses gateway secrets in ordinary output config', () => {
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    const noStart = workflowDefinition()
    noStart.nodes = noStart.nodes.filter((node) => node.type !== 'start')
    noStart.edges = noStart.edges.filter((edge) => edge.source.nodeId !== 'start')
    expect(() => compiler.compile(noStart)).toThrow('workflow_start_node_required')

    const secretOutput = workflowDefinition()
    secretOutput.nodes[1] = {
      ...secretOutput.nodes[1]!,
      config: {
        ...secretOutput.nodes[1]!.config,
        bindings: { token: { kind: 'gateway_secret', secretRef: 'secret-1' } },
        output: { mode: 'structured', schema: { secretRef: 'must-not-materialize' } }
      }
    }
    expect(() => compiler.compile(secretOutput)).toThrow('workflow_gateway_secret_output_forbidden')
  })

  it('enforces scalar input cardinality while allowing declared fan-in inputs', () => {
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    const scalar = workflowDefinition()
    scalar.edges.push({
      id: 'e-extra-input',
      source: { nodeId: 'research', port: 'result' },
      target: { nodeId: 'approval', port: 'input' }
    })
    expect(() => compiler.compile(scalar)).toThrow('workflow_input_port_multiple_edges_forbidden')

    const fanOut = workflowDefinition()
    fanOut.nodes.splice(1, 0, {
      id: 'fan-out',
      type: 'fan_out',
      typeVersion: 1,
      title: 'Fan out',
      config: { items: { kind: 'workflow_input', path: '$.items' } }
    })
    fanOut.edges = [
      {
        id: 'e-start-fan-out',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'fan-out', port: 'input' }
      },
      {
        id: 'e-fan-out-research',
        source: { nodeId: 'fan-out', port: 'item' },
        target: { nodeId: 'research', port: 'input' }
      },
      ...fanOut.edges.slice(1)
    ]
    expect(() => compiler.compile(fanOut)).toThrow('workflow_edge_cardinality_mismatch')
  })

  it('requires node output references to point to an upstream node', () => {
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    const definition = workflowDefinition()
    definition.nodes[1] = {
      ...definition.nodes[1]!,
      config: {
        ...definition.nodes[1]!.config,
        bindings: { topic: { kind: 'node_output', nodeId: 'review', port: 'result' } }
      }
    }
    expect(() => compiler.compile(definition)).toThrow('workflow_value_ref_not_upstream')
  })
})

function workflowDefinition(): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId: 'workflow-1',
    version: 1,
    lifecycle: 'draft',
    title: 'Research and approve',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'research',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Research',
        config: {
          target: { mode: 'fixed_agent', agentId: 'agent-1' },
          promptTemplate: 'Research {{topic}}',
          bindings: { topic: { kind: 'workflow_input', path: '$.topic' } },
          output: { mode: 'reply_ref' },
          retryPolicy: { maxAttempts: 2, backoff: 'bounded_exponential' }
        }
      },
      {
        id: 'review',
        type: 'fan_in',
        typeVersion: 1,
        title: 'Review inputs',
        config: {
          inputs: { research: { kind: 'node_output', nodeId: 'research', port: 'result' } },
          mode: 'object',
          require: 'all'
        }
      },
      {
        id: 'approval',
        type: 'approval',
        typeVersion: 1,
        title: 'Approve',
        config: { prompt: 'Approve this result', expiresInMs: 3_600_000 }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'e1',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'research', port: 'input' }
      },
      {
        id: 'e2',
        source: { nodeId: 'research', port: 'result' },
        target: { nodeId: 'review', port: 'input' }
      },
      {
        id: 'e3',
        source: { nodeId: 'review', port: 'result' },
        target: { nodeId: 'approval', port: 'input' }
      },
      {
        id: 'e4',
        source: { nodeId: 'approval', port: 'approved' },
        target: { nodeId: 'end', port: 'input' }
      }
    ],
    createdAt: NOW,
    updatedAt: NOW
  }
}
