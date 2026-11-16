import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { prepareApprovalRuntime, poll } from '../../../config/scripts/n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from '../../../config/scripts/n8n-public-api-test-owner.mjs'
import { N8nEngineClient } from './n8n-engine-client'
import { N8nExecutionControlOwner } from './n8n-execution-controls'
import { businessApprovalResumeUrl } from './n8n-execution-snapshot'
import { workflowLaunchSource } from './n8n-workflow-launch.fixture'
import { convertStudioNativeLinearFlow } from './n8n-studio-flow-conversion'
import { buildEaselSourceVideoDefinition } from '../../shared/media/easel-source-video-definition'
import { sourceVideoPipelineFixture } from '../../shared/media/easel-source-video-pipeline.fixture'
import { WorkflowDefinitionV2Schema } from '../../shared/agent-studio/workflow-v2-types'
import {
  N8nNativeOutputReceiptSchema,
  type N8nNativeOutputReceipt
} from '../../shared/workflow-n8n-execution-outputs'

it.skipIf(process.env.ORCA_REAL_N8N_SEQUENCE !== '1').each([
  { stage: 'design-table', stale: false },
  { stage: 'preview', stale: false },
  { stage: 'preview', stale: true }
] as const)(
  'source $stage retains cold review notes; stale=$stale never dispatches another task',
  async ({ stage, stale }) => {
    const home = await mkdtemp(join(tmpdir(), 'n8n-source-reask-'))
    const engine = await prepareApprovalRuntime(home)
    let key: Awaited<ReturnType<typeof createIsolatedN8nApiKey>> | undefined
    let receipt: N8nNativeOutputReceipt | undefined
    const reads: { expectedReceipt?: N8nNativeOutputReceipt }[] = []
    const routes: string[] = []
    // Original nodes call a controlled output fixture; no Agent/model/media is claimed here.
    const bridge = createServer(async (request, response) => {
      try {
        routes.push(request.url ?? '')
        if (request.url !== '/tasks/output') {
          throw new Error('unexpected fixture task dispatch')
        }
        const chunks: Buffer[] = []
        for await (const chunk of request) {
          chunks.push(Buffer.from(chunk))
        }
        const body = z
          .object({
            executionId: z.string(),
            nodeId: z.string(),
            expectedReceipt: N8nNativeOutputReceiptSchema.optional()
          })
          .parse(JSON.parse(Buffer.concat(chunks).toString()))
        reads.push(body)
        receipt ??= N8nNativeOutputReceiptSchema.parse({
          executionId: body.executionId,
          nodeId: body.nodeId,
          queueItemId: 'fixture-item',
          nativeTurnId: 'fixture-turn',
          resultRef: {
            schemaVersion: 1,
            refId: 'fixture-result',
            scope: { kind: 'workflow', id: 'source' },
            kind: 'provider_message',
            provider: 'codex',
            sessionId: 'fixture-session',
            messageId: 'fixture-message',
            ownerAgentId: 'existing'
          },
          valueRefs: [],
          artifactRefs: []
        })
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ output: receipt }))
      } catch {
        response.writeHead(500).end('output fixture refused')
      }
    })
    try {
      await new Promise<void>((resolve) => bridge.listen(0, '127.0.0.1', resolve))
      const address = bridge.address()
      if (!address || typeof address === 'string') {
        throw new Error('fixture bridge address missing')
      }
      const source = buildEaselSourceVideoDefinition(
        WorkflowDefinitionV2Schema.parse(workflowLaunchSource()),
        sourceVideoPipelineFixture()
      )
      const flow = convertStudioNativeLinearFlow(source, {
        url: `http://127.0.0.1:${address.port}`,
        credential: { kind: 'credential', id: 'unused-fixture-credential', name: 'Fixture' }
      }).draft
      const name = (value: string) => `${stage}: ${value}`
      const retained = [
        'Native task identity',
        'Read native output',
        'Human approval',
        'Approved?',
        'Review again?',
        'Read delivery receipt',
        'Native result',
        'Approval rejected'
      ].map(name)
      flow.nodes = flow.nodes.filter((node) => retained.includes(node.name))
      flow.connections = Object.fromEntries(
        Object.entries(flow.connections).filter(([node]) => retained.includes(node))
      )
      // Remove only the original queue submission path; retain the converted source approval graph.
      const edge = (node: string) => ({ node, type: 'main' as const, index: 0 })
      flow.connections[name('Native task identity')] = {
        main: [[edge(name('Read native output'))]]
      }
      delete flow.connections[name('Native result')]
      for (const node of flow.nodes) {
        delete node.credentials
        if (node.type === 'n8n-nodes-base.httpRequest') {
          delete node.parameters.authentication
          delete node.parameters.genericAuthType
        }
      }
      const path = `studio-automation-reask-${randomUUID()}`
      flow.nodes.push({
        id: 'start',
        name: 'Start',
        type: 'n8n-nodes-base.webhook',
        typeVersion: 2.1,
        position: [0, 0],
        parameters: { path, httpMethod: 'POST', responseMode: 'onReceived', options: {} }
      })
      flow.connections.Start = { main: [[edge(name('Native task identity'))]] }
      await engine.start()
      key = await createIsolatedN8nApiKey(engine.baseUrl, { workflowPublication: true })
      const client = new N8nEngineClient(engine.baseUrl, key.apiKey)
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
      expect(
        (
          await fetch(`${engine.baseUrl}/webhook/${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}'
          })
        ).ok
      ).toBe(true)
      let id: string | undefined
      await poll(async () => {
        id = (await client.listExecutions({ workflowId: created.id })).data[0]?.id
        return !!id && (await client.getExecutionSnapshot(id)).status === 'waiting'
      }, 60_000)
      if (!id) {
        throw new Error('fixture execution missing')
      }
      const executionId = id
      const controls = new N8nExecutionControlOwner(client)
      const notes = 'Original human notes\n{{ literal, not an expression }}'
      const first = await controls.read(executionId)
      expect(first.businessApprovalDecisions).toEqual(
        stage === 'design-table' ? ['approved', 'revise', 'rejected'] : ['approved', 'revise']
      )
      if (stage === 'preview') {
        await expect(
          controls.decide(executionId, 'rejected', first.businessApprovalRef)
        ).rejects.toThrow('decision_unsupported')
        expect((await controls.read(executionId)).businessApprovalRef).toBe(
          first.businessApprovalRef
        )
      }
      await controls.decide(
        executionId,
        stage === 'design-table' ? 'rejected' : 'revise',
        first.businessApprovalRef,
        notes
      )
      const waitForRound = async (round: number) =>
        poll(async () => {
          const snapshot = await client.getExecutionSnapshot(executionId)
          return (
            snapshot.status === 'waiting' &&
            snapshot.data?.resultData.runData?.[name('Human approval')]?.length === round
          )
        }, 60_000)
      await waitForRound(2)
      await engine.stop()
      await engine.start()
      const second = await controls.read(executionId)
      expect(second.businessApprovalPreviousNotes).toBe(notes)
      expect(second.businessApprovalRef).not.toBe(first.businessApprovalRef)
      await expect(
        controls.decide(executionId, 'approved', first.businessApprovalRef)
      ).rejects.toThrow('ref_mismatch')
      let current = second
      if (stage === 'design-table') {
        await controls.decide(
          executionId,
          'revise',
          second.businessApprovalRef,
          'Second original notes'
        )
        await waitForRound(3)
        current = await controls.read(executionId)
        expect(current.businessApprovalPreviousNotes).toBe('Second original notes')
      }
      if (stale) {
        const link = businessApprovalResumeUrl(await client.getExecutionSnapshot(executionId))
        if (!link || !first.businessApprovalRef) {
          throw new Error('fixture stale reference missing')
        }
        await client.resumeBusinessApproval(executionId, link, 'revise', {
          approvalRef: first.businessApprovalRef,
          notes: 'Stale direct request'
        })
      } else {
        await controls.decide(executionId, 'approved', current.businessApprovalRef)
      }
      await poll(
        async () =>
          ['success', 'error'].includes((await client.getExecutionSnapshot(executionId)).status),
        60_000
      )
      const final = await client.getExecutionSnapshot(executionId)
      expect(final.status).toBe(stale ? 'error' : 'success')
      expect(final.data?.resultData.runData?.[name('Native task identity')]).toHaveLength(1)
      expect(final.data?.resultData.runData?.[name('Native result')]?.length ?? 0).toBe(
        stale ? 0 : 1
      )
      expect(final.data?.resultData.runData?.[name('Human approval')]).toHaveLength(
        stage === 'design-table' ? 3 : 2
      )
      expect(reads).toHaveLength(stale ? 2 : stage === 'design-table' ? 4 : 3)
      expect(reads[0].expectedReceipt).toBeUndefined()
      for (const read of reads.slice(1)) {
        expect(read.expectedReceipt).toEqual(receipt)
      }
      expect(routes.every((route) => route === '/tasks/output')).toBe(true)
    } finally {
      await key?.revoke()
      await engine.stop()
      bridge.closeAllConnections()
      await new Promise<void>((resolve) => bridge.close(() => resolve()))
      await rm(home, { recursive: true, force: true })
    }
  },
  240_000
)
