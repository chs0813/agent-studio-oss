/**
 * The multi-node canary's fixture: one Managed Agent bound to a real provider session, and the
 * graph that exercises every multi-node semantic at once — two parallel branches, a fan-in that
 * aggregates both, a human approval gate, and one task that only runs after the decision.
 */
import type { JsonValue } from '../../src/shared/agent-studio/collaboration-kernel-types'
import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import type { WorkflowDefinitionV2 } from '../../src/shared/agent-studio/workflow-v2-types'

export function agentRegistry(
  agentId: string,
  sessionId: string,
  directory: string
): { getManagedAgentInstances(): ManagedAgentInstance[] } {
  return {
    getManagedAgentInstances: () => [
      {
        id: agentId,
        system: 'grok',
        displayName: 'Grok multi-node canary',
        workspaceId: 'global-floating-terminal',
        workspacePath: directory,
        createdAt: new Date().toISOString(),
        lastOpenedAt: new Date().toISOString(),
        tabId: 'native-canary-tab',
        providerSession: { key: 'conversation_id', id: sessionId }
      }
    ]
  }
}

/**
 * A graph whose every shape the two-branch canary left unverified: three inputs into one fan-in,
 * two approval gates in sequence with a task between them, and a task after the second gate.
 *
 * Why these three together: they are the shapes named as unverified when native admission opened,
 * and a single run that carries all three is evidence about the family rather than about one
 * arrangement. Three branches also put three turns on one provider handle, which exercises the
 * concurrency contract under more contention than the two-branch case did.
 */
export function threeInputFanInTwoGatesDefinition(
  agentId: string,
  runToken: string
): WorkflowDefinitionV2 {
  const now = new Date().toISOString()
  const taskNode = (id: string, maxAttempts = 1) => ({
    id,
    type: 'agent_task' as const,
    typeVersion: 1,
    title: id,
    config: {
      target: { mode: 'fixed_agent' as const, agentId },
      promptTemplate: `Reply with exactly this JSON and no Markdown or other text: {"node":"${id}","token":"${runToken}"}`,
      bindings: {} as Record<string, JsonValue>,
      output: {
        mode: 'structured' as const,
        schema: {
          type: 'object',
          required: ['node', 'token'],
          properties: { node: { type: 'string' }, token: { type: 'string' } }
        }
      },
      // Why `mid` carries three: it is the one node in this graph whose retry budget the old
      // admission ceiling refused. A provider that answers on the first send still exercises the
      // admission change end to end — the budget is accepted, carried, and left unspent — which
      // is the part a unit test of the policy cannot show.
      retryPolicy: { maxAttempts, backoff: 'none' as const },
      legacyWorkspaceId: 'global-floating-terminal'
    }
  })
  const approvalNode = (id: string) => ({
    id,
    type: 'approval' as const,
    typeVersion: 1,
    title: id,
    config: { prompt: `Approve ${id}?` }
  })
  return {
    schemaVersion: 2,
    workflowId: `workflow-${runToken}`,
    version: 1,
    lifecycle: 'published',
    title: 'Native three-input fan-in, two gates',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      taskNode('a'),
      taskNode('b'),
      taskNode('c'),
      {
        id: 'merge',
        type: 'fan_in',
        typeVersion: 1,
        title: 'merge',
        config: {
          inputs: {
            a: { kind: 'node_output', nodeId: 'a', port: 'result' },
            b: { kind: 'node_output', nodeId: 'b', port: 'result' },
            c: { kind: 'node_output', nodeId: 'c', port: 'result' }
          },
          mode: 'object',
          require: 'all'
        }
      },
      approvalNode('gate1'),
      taskNode('mid', 3),
      approvalNode('gate2'),
      taskNode('tail'),
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      edge('start', 'output', 'a', 'input'),
      edge('start', 'output', 'b', 'input'),
      edge('start', 'output', 'c', 'input'),
      edge('a', 'result', 'merge', 'input'),
      edge('b', 'result', 'merge', 'input'),
      edge('c', 'result', 'merge', 'input'),
      edge('merge', 'result', 'gate1', 'input'),
      // Why `approved` and not `result`: an approval node's outbound port is named for the
      // decision that released it, so the compiler can tell a decided gate from a data node.
      edge('gate1', 'approved', 'mid', 'input'),
      edge('mid', 'result', 'gate2', 'input'),
      edge('gate2', 'approved', 'tail', 'input'),
      edge('tail', 'result', 'end', 'input')
    ],
    createdAt: now,
    updatedAt: now
  }
}

export function workflowDefinition(
  agentId: string,
  runToken: string,
  /**
   * Points this node at an agent the registry does not know, so it fails on the real dispatch
   * path rather than at a stubbed turn. Optional: the happy-path canary leaves it unset.
   */
  unresolvableNodeId?: string
): WorkflowDefinitionV2 {
  const now = new Date().toISOString()
  const taskNode = (id: string) => ({
    id,
    type: 'agent_task' as const,
    typeVersion: 1,
    title: id,
    config: {
      target: {
        mode: 'fixed_agent' as const,
        // Why a bogus id rather than a stubbed throw: the point of the failure canary is to fail
        // on the path a real run takes — resolving the node's provider — so nothing about the
        // failure may be injected by the canary itself.
        agentId: id === unresolvableNodeId ? `missing-agent-${id}` : agentId
      },
      promptTemplate: `Reply with exactly this JSON and no Markdown or other text: {"node":"${id}","token":"${runToken}"}`,
      bindings: {} as Record<string, JsonValue>,
      output: {
        mode: 'structured' as const,
        schema: {
          type: 'object',
          required: ['node', 'token'],
          properties: { node: { type: 'string' }, token: { type: 'string' } }
        }
      },
      retryPolicy: { maxAttempts: 1, backoff: 'none' as const },
      legacyWorkspaceId: 'global-floating-terminal'
    }
  })
  return {
    schemaVersion: 2,
    workflowId: `workflow-${runToken}`,
    version: 1,
    lifecycle: 'published',
    title: 'Native multi-node canary',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      taskNode('left'),
      taskNode('right'),
      {
        id: 'merge',
        type: 'fan_in',
        typeVersion: 1,
        title: 'merge',
        config: {
          inputs: {
            left: { kind: 'node_output', nodeId: 'left', port: 'result' },
            right: { kind: 'node_output', nodeId: 'right', port: 'result' }
          },
          mode: 'object',
          require: 'all'
        }
      },
      {
        id: 'gate',
        type: 'approval',
        typeVersion: 1,
        title: 'gate',
        config: { prompt: 'Approve?' }
      },
      taskNode('after'),
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      edge('start', 'output', 'left', 'input'),
      edge('start', 'output', 'right', 'input'),
      edge('left', 'result', 'merge', 'input'),
      edge('right', 'result', 'merge', 'input'),
      edge('merge', 'result', 'gate', 'input'),
      // Why `approved` and not `result`: an approval node's outbound port is named for the
      // decision that released it, so the compiler can tell a decided gate from a data node.
      edge('gate', 'approved', 'after', 'input'),
      edge('after', 'result', 'end', 'input')
    ],
    createdAt: now,
    updatedAt: now
  }
}

function edge(source: string, sourcePort: string, target: string, targetPort: string) {
  return {
    id: `${source}:${sourcePort}->${target}:${targetPort}`,
    source: { nodeId: source, port: sourcePort },
    target: { nodeId: target, port: targetPort }
  }
}
