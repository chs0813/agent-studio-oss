import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { buildN8nNativeAgentWorkflow } from '../../src/main/workflow-n8n/n8n-native-task-workflow'

/** Exercise the installed official Wait node, not a copy of its persistence decision. */
it.skipIf(process.env.ORCA_REAL_N8N_RECEIPT_PERSISTENCE !== '1')(
  'persists the native receipt interval in the pinned engine without changing its input',
  async () => {
    const cli = process.env.N8N_CLI_PATH
    if (!cli) {
      throw new Error('pinned_n8n_runtime_required')
    }
    const require = createRequire(cli)
    const { Wait } = require(
      join(dirname(require.resolve('n8n-nodes-base')), 'dist/nodes/Wait/Wait.node.js')
    )
    const flow = buildN8nNativeAgentWorkflow({
      url: 'http://127.0.0.1:1234',
      managedAgentId: 'existing-agent',
      auth: { kind: 'test_token', token: 'isolated-test-token' },
      workflowId: 'receipt-wait-proof',
      title: 'Receipt wait proof',
      prompt: 'Read only',
      sourceNodeId: 'native'
    })
    const node = flow.nodes.find((node) => node.name === 'Await native receipt')
    if (!node) {
      throw new Error('native_receipt_wait_missing')
    }
    const input = [{ json: { item: { id: 'original-accepted-item', status: 'working' } } }]
    const persist = vi.fn(async (_deadline: Date) => {})
    const result = await new Wait().execute({
      getNodeParameter: (name: string, _index: number, fallback: unknown) =>
        node.parameters[name] ?? (name === 'resume' ? 'timeInterval' : fallback),
      getNode: () => node,
      getInputData: () => input,
      putExecutionToWait: persist,
      onExecutionCancellation: () => {},
      evaluateExpression: () => 'http://127.0.0.1:1234/waiting/original',
      setMetadata: () => {}
    })
    expect(result).toEqual([input])
    expect(persist).toHaveBeenCalledTimes(1)
    const deadline = persist.mock.calls[0]?.[0]
    expect(deadline?.getTime()).toBeGreaterThan(Date.now() + 63000)
    expect(deadline?.getTime()).toBeLessThanOrEqual(Date.now() + 65000)
  }
)
