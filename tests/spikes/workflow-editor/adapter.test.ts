import { describe, expect, it } from 'vitest'
import { createFixture, fromCanvas, toCanvas } from './adapter'
import { WorkflowV2Compiler } from '../../../src/main/workflow-v2/workflow-v2-compiler'
import { createBuiltinWorkflowNodeRegistry } from '../../../src/main/workflow-v2/workflow-node-registry'

describe('Workflow editor projection boundary', () => {
  it('uses semantically valid fixtures and keeps plan identity across view reordering', () => {
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    for (const count of [6, 500]) {
      const original = createFixture(count)
      const before = compiler.compile(original)
      const scene = toCanvas(original)
      scene.nodes.reverse()
      scene.edges.reverse()
      const after = fromCanvas(original, scene)
      expect(after).toEqual(original)
      expect(compiler.compile(after).planHash).toBe(before.planHash)
    }
  })
  it('preserves order-sensitive parallel plan hashes', () => {
    const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
    const original = createFixture(6)
    original.edges[1] = {
      id: 'parallel',
      source: { nodeId: 'node-0', port: 'output' },
      target: { nodeId: 'node-2', port: 'input' }
    }
    original.edges.push({
      id: 'join',
      source: { nodeId: 'node-1', port: 'result' },
      target: { nodeId: 'node-3', port: 'input' }
    })
    const before = compiler.compile(original)
    expect(
      compiler.compile({ ...original, nodes: [...original.nodes].toReversed() }).planHash
    ).not.toBe(before.planHash)
    const canvas = toCanvas(original)
    canvas.nodes.reverse()
    canvas.edges.reverse()
    expect(fromCanvas(original, canvas)).toEqual(original)
    expect(compiler.compile(fromCanvas(original, canvas)).planHash).toBe(before.planHash)
  })
  it('round-trips IDs, versions, config and ports without adding layout to the definition', () => {
    const original = createFixture(6)
    const scene = toCanvas(original)
    scene.nodes[0].meta!.position = { x: 999, y: 888 }
    expect(fromCanvas(original, scene)).toEqual(original)
    expect(original.nodes[0]).not.toHaveProperty('meta')
  })

  it('isolates editable data from the source definition', () => {
    const original = createFixture(6)
    const scene = toCanvas(original)
    scene.nodes[1].data.definition.config.promptTemplate = 'edited'
    expect(fromCanvas(original, scene).nodes[1].config.promptTemplate).toBe('edited')
    expect(original.nodes[1].config.promptTemplate).not.toBe('edited')
  })

  it('rejects missing edge identity, endpoints, and duplicate node identity', () => {
    const original = createFixture(6)
    const scene = toCanvas(original)
    delete scene.edges[0].data.studioEdgeId
    expect(() => fromCanvas(original, scene)).toThrow()
    const dangling = toCanvas(original)
    dangling.edges[0].targetNodeID = 'missing'
    expect(() => fromCanvas(original, dangling)).toThrow()
    const duplicate = toCanvas(original)
    duplicate.nodes.push(duplicate.nodes[0])
    expect(() => fromCanvas(original, duplicate)).toThrow()
  })

  it('rejects silent node type/version changes and leaves published definitions immutable', () => {
    const original = createFixture(6)
    const scene = toCanvas(original)
    scene.nodes[0].type = 'unknown'
    expect(() => fromCanvas(original, scene)).toThrow()
    expect(() => fromCanvas({ ...original, lifecycle: 'published' }, toCanvas(original))).toThrow()
  })

  it('bounds the 500-node/2000-edge contract and preserves provider/secret references', () => {
    const original = createFixture(500)
    original.nodes[1].config.bindings = {
      literal: { kind: 'literal', value: { nested: [1, true, null] } },
      workflow: { kind: 'workflow_input', path: 'topic' },
      node: { kind: 'node_output', nodeId: 'node-0', port: 'output', path: 'text' },
      room: { kind: 'room_event', roomId: 'room-fixture', eventId: 'event-fixture' },
      artifact: { kind: 'artifact', artifactId: 'artifact-fixture', sha256: 'a'.repeat(64) },
      secret: { kind: 'gateway_secret', secretRef: 'fixture-only' },
      message: {
        kind: 'provider_message',
        provider: 'codex',
        agentId: 'fixture',
        messageRef: 'ref'
      }
    }
    original.nodes[1].config.legacyWorkspaceId = 'fixture-workspace'
    original.nodes[1].config.timeoutMs = 5000
    expect(fromCanvas(original, toCanvas(original))).toEqual(original)
    expect(() => createFixture(501)).toThrow()
  })
})
