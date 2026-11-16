import { afterEach, expect, it, vi } from 'vitest'
import * as registry from './workflow-node-registry'
import { createBuiltinWorkflowCompiler, WorkflowV2Compiler } from './workflow-v2-compiler'

afterEach(() => vi.restoreAllMocks())

it('constructs the compatibility registry only on demand and preserves the exact compiled plan', () => {
  const createRegistry = vi.spyOn(registry, 'createBuiltinWorkflowNodeRegistry')
  const compiler = createBuiltinWorkflowCompiler()
  expect(createRegistry).not.toHaveBeenCalled()
  const definition = {
    schemaVersion: 2,
    workflowId: 'retained-compiler',
    version: 1,
    lifecycle: 'draft',
    title: 'Retained compiler',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'start-end',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'end', port: 'input' }
      }
    ],
    createdAt: '2026-10-07T00:00:00.000Z',
    updatedAt: '2026-10-07T00:00:00.000Z'
  }
  const first = compiler.compile(definition)
  expect(createRegistry).toHaveBeenCalledTimes(1)
  expect(compiler.compile(definition)).toEqual(first)
  expect(createRegistry).toHaveBeenCalledTimes(1)
  const eager = new WorkflowV2Compiler(registry.createBuiltinWorkflowNodeRegistry())
  expect(first).toEqual(eager.compile(definition))
})
