import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { prepareApprovalRuntime, poll } from '../../../config/scripts/n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from '../../../config/scripts/n8n-public-api-test-owner.mjs'
import { buildN8nNativeAgentWorkflow, addN8nHumanApproval } from './n8n-native-task-workflow'
import { N8nEngineClient } from './n8n-engine-client'
import { N8nExecutionControlOwner } from './n8n-execution-controls'
import { businessApprovalResumeUrl } from './n8n-execution-snapshot'

it.skipIf(process.env.ORCA_REAL_N8N_SEQUENCE !== '1').each(['current', 'stale'] as const)(
  'native repeated Wait only accepts the %s reference from its executing epoch',
  async (kind) => {
    const home = await mkdtemp(join(tmpdir(), 'n8n-reference-reentry-'))
    const engine = await prepareApprovalRuntime(home)
    let key: Awaited<ReturnType<typeof createIsolatedN8nApiKey>> | undefined
    try {
      await engine.start()
      key = await createIsolatedN8nApiKey(engine.baseUrl, { workflowPublication: true })
      const client = new N8nEngineClient(engine.baseUrl, key.apiKey)
      const flow = buildN8nNativeAgentWorkflow({
        url: 'http://127.0.0.1:1234',
        managedAgentId: 'unused',
        auth: { kind: 'test_token', token: 'fixture-only' },
        workflowId: `reference-${randomUUID()}`,
        title: 'Reference reentry protocol',
        prompt: 'Unused; no Agent task is dispatched in this fixture.',
        sourceNodeId: 'unused'
      })
      addN8nHumanApproval(flow)
      // Keep the actual production approval nodes; substitute a controlled graph around them.
      flow.nodes = flow.nodes.filter((node) =>
        ['Human approval', 'Approved?', 'Approval rejected'].includes(node.name)
      )
      const path = `studio-automation-reference-${randomUUID()}`
      flow.nodes.push(
        {
          id: 'start',
          name: 'Start',
          type: 'n8n-nodes-base.webhook',
          typeVersion: 2.1,
          position: [0, 0],
          parameters: { path, httpMethod: 'POST', responseMode: 'onReceived', options: {} }
        },
        {
          id: 'repeat',
          name: 'Repeat once?',
          type: 'n8n-nodes-base.if',
          typeVersion: 2.3,
          position: [1800, 0],
          parameters: {
            conditions: {
              options: { typeValidation: 'strict', version: 2 },
              conditions: [
                {
                  id: 'repeat',
                  leftValue: '={{ $runIndex }}',
                  rightValue: 0,
                  operator: { type: 'number', operation: 'equals' }
                }
              ],
              combinator: 'and'
            },
            options: {}
          }
        },
        {
          id: 'end',
          name: 'End',
          type: 'n8n-nodes-base.noOp',
          typeVersion: 1,
          position: [2100, 0],
          parameters: {}
        }
      )
      const edge = (node: string) => ({ node, type: 'main' as const, index: 0 })
      flow.connections = {
        Start: { main: [[edge('Human approval')]] },
        'Human approval': { main: [[edge('Approved?')]] },
        'Approved?': { main: [[edge('Repeat once?')], [edge('Approval rejected')]] },
        'Repeat once?': { main: [[edge('Human approval')], [edge('End')]] }
      }
      const created = await client.createWorkflow({
        name: flow.name,
        nodes: flow.nodes,
        connections: flow.connections,
        settings: flow.settings
      })
      if (!created.versionId) {
        throw new Error('fixture workflow version missing')
      }
      await client.publishWorkflowVersion(created.id, created.versionId)
      await client.waitForWebhookRegistration(path)
      const trigger = await fetch(`${engine.baseUrl}/webhook/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}'
      })
      expect(trigger.ok).toBe(true)
      let id: string | undefined
      await poll(async () => {
        const list = await client.listExecutions({ workflowId: created.id })
        id = list.data[0]?.id
        return !!id && (await client.getExecutionSnapshot(id)).status === 'waiting'
      }, 60_000)
      if (!id) {
        throw new Error('fixture execution missing')
      }
      const executionId = id
      const controls = new N8nExecutionControlOwner(client)
      const first = await controls.read(executionId)
      await controls.decide(executionId, 'approved', first.businessApprovalRef)
      await poll(async () => {
        const data = await client.getExecutionSnapshot(executionId)
        return (
          data.status === 'waiting' &&
          (data.data?.resultData.runData?.['Human approval']?.length ?? 0) === 2
        )
      }, 60_000)
      const second = await controls.read(executionId)
      expect(second.businessApprovalRef).not.toBe(first.businessApprovalRef)
      const link = businessApprovalResumeUrl(await client.getExecutionSnapshot(executionId))
      const approvalRef = kind === 'stale' ? first.businessApprovalRef : second.businessApprovalRef
      if (!link || !approvalRef) {
        throw new Error('fixture approval missing')
      }
      // Deliberately bypass main's view guard to test the original native approval node itself.
      await client.resumeBusinessApproval(executionId, link, 'approved', { approvalRef })
      await poll(
        async () =>
          ['success', 'error'].includes((await client.getExecutionSnapshot(executionId)).status),
        60_000
      )
      const final = await client.getExecutionSnapshot(executionId)
      expect(final.status).toBe(kind === 'stale' ? 'error' : 'success')
      expect(final.data?.resultData.runData?.End?.length ?? 0).toBe(kind === 'stale' ? 0 : 1)
    } finally {
      await key?.revoke()
      await engine.stop()
      await rm(home, { recursive: true, force: true })
    }
  },
  180_000
)
