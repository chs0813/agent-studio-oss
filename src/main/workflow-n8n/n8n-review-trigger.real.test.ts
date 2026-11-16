import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { prepareApprovalRuntime, poll } from '../../../config/scripts/n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from '../../../config/scripts/n8n-public-api-test-owner.mjs'
import { N8nEngineClient } from './n8n-engine-client'
import { buildN8nReviewTaskWorkflow } from './n8n-review-task-workflow'
import { addN8nReviewTrigger } from './n8n-review-trigger'
import { reviewWorkflowOptions } from './n8n-review-workflow.fixture'
import { assertN8nReviewOrigin } from './n8n-review-origin'
import { N8nReviewLaunchSchema } from './n8n-review-launch-types'

/** Original HTTP/public API proof; the fixture bridge does not attest any provider turn. */
it.skipIf(process.env.ORCA_REAL_N8N_REVIEW_TRIGGER !== '1')(
  'publishes a pinned protected review and reads its origin at native admission',
  async () => {
    const cli = process.env.N8N_CLI_PATH
    if (!cli || !process.env.N8N_NODE_PATH) {
      throw new Error('pinned_n8n_runtime_required')
    }
    expect(
      JSON.parse(await readFile(join(dirname(cli), '..', 'package.json'), 'utf8')).version
    ).toBe('2.41.7')
    const directory = await mkdtemp(
      join(process.env.N8N_REVIEW_PROOF_PARENT ?? tmpdir(), 'studio-n8n-review-trigger-')
    )
    const engine = await prepareApprovalRuntime(directory)
    const credential = {
      id: 'ReviewFixture001',
      name: 'Review fixture',
      type: 'httpHeaderAuth' as const,
      data: { name: 'Authorization', value: `Bearer ${randomBytes(32).toString('hex')}` }
    }
    let key: Awaited<ReturnType<typeof createIsolatedN8nApiKey>> | undefined
    let client: N8nEngineClient | undefined
    let launch: ReturnType<typeof N8nReviewLaunchSchema.parse> | undefined
    const submissions: string[] = []
    const admissions: boolean[] = []
    const errors: string[] = []
    const triggerResponses: number[] = []
    const draft = { title: 'Original {{draft}} bytes', nested: { quote: '"value"' } }
    const bridge = createServer(async (request, response) => {
      try {
        if (request.headers.authorization !== credential.data.value) {
          response.writeHead(401).end()
          return
        }
        const chunks: Buffer[] = []
        for await (const chunk of request) {
          chunks.push(Buffer.from(chunk))
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (request.url === '/tasks') {
          if (!launch || !client) {
            throw new Error('fixture_not_ready')
          }
          assertN8nReviewOrigin(launch, await client.getExecutionSnapshot(body.executionId))
          admissions.push(true)
          submissions.push(body.nodeId)
        }
        response.setHeader('content-type', 'application/json')
        response.end(
          JSON.stringify(
            request.url === '/tasks/output'
              ? {
                  output: {
                    valueRefs: [
                      {
                        kind: 'inline_json',
                        value:
                          body.nodeId === 'draft-node'
                            ? draft
                            : { decision: 'accept', receivedDraft: draft }
                      }
                    ]
                  }
                }
              : { item: { id: `fixture-${body.nodeId}`, status: 'completed' } }
          )
        )
      } catch (error) {
        errors.push(
          error instanceof Error && /^[a-z0-9_]+$/.test(error.message)
            ? error.message
            : 'fixture_origin_failed'
        )
        response.writeHead(500).end()
      }
    })
    await new Promise<void>((resolve) => bridge.listen(0, '127.0.0.1', resolve))
    try {
      await engine.start()
      key = await createIsolatedN8nApiKey(engine.baseUrl, {
        nativeBridgeCredentials: true,
        workflowPublication: true
      })
      client = new N8nEngineClient(engine.baseUrl, key.apiKey, async (url, options) => {
        const response = await fetch(url, options)
        if (new URL(String(url)).pathname.startsWith('/webhook/')) {
          triggerResponses.push(response.status)
        }
        return response
      })
      const address = bridge.address()
      if (!address || typeof address === 'string') {
        throw new Error('fixture_listener_missing')
      }
      const origin = { intentId: 'review-intent', workflowRunId: 'review-run' }
      const url = `http://127.0.0.1:${address.port}`
      const reference = { kind: 'credential' as const, id: credential.id, name: credential.name }
      const flow = buildN8nReviewTaskWorkflow({
        ...reviewWorkflowOptions,
        url,
        credential: reference,
        reviewOrigin: origin
      })
      const path = 'studio-automation-review-original-proof'
      addN8nReviewTrigger(flow, reference, path)
      await client.installNativeBridgeCredential(credential)
      const { id: _id, active: _active, ...creation } = flow
      const created = await client.createWorkflow(creation)
      if (!created.versionId) {
        throw new Error('fixture_version_missing')
      }
      await client.publishWorkflowVersion(created.id, created.versionId)
      await client.waitForWebhookRegistration(path)
      launch = N8nReviewLaunchSchema.parse({
        ...origin,
        correlationId: 'review-correlation',
        definitionVersion: 1,
        executionPlanHash: `sha256:${'a'.repeat(64)}`,
        engineConnectionId: 'stable-engine',
        bridge: {
          connectionId: 'bridge',
          url,
          credential: { id: credential.id, name: credential.name }
        },
        webhookPath: path,
        definition: {
          schemaVersion: 1,
          workflowId: 'review-flow',
          title: 'Review',
          nodes: [
            {
              id: 'draft-node',
              kind: 'task',
              title: 'Draft',
              dependsOn: [],
              task: reviewWorkflowOptions.executor.task
            },
            {
              id: 'review-node',
              kind: 'task',
              title: 'Review',
              dependsOn: ['draft-node'],
              task: reviewWorkflowOptions.reviewer.task
            }
          ]
        },
        roundInput: reviewWorkflowOptions.roundInput,
        targets: ['executor', 'reviewer'].map((role, index) => ({
          nodeId: index === 0 ? 'draft-node' : 'review-node',
          role,
          binding: {
            agent: index === 0 ? 'codex' : 'grok',
            managedAgentId: index === 0 ? 'executor-agent' : 'reviewer-agent',
            sessionId: role,
            cwd: directory
          },
          authority: { executionHostId: 'local', approvedRoot: directory }
        })),
        createdAt: new Date().toISOString(),
        triggerRequestedAt: new Date().toISOString(),
        engineWorkflow: { workflowId: created.id, versionId: created.versionId }
      })
      const ack = await client.triggerAutomation(
        path,
        credential.data.value.slice('Bearer '.length),
        { studioReview: origin }
      )
      expect(ack).toMatchObject({ workflowId: created.id, intentId: origin.intentId })
      await poll(
        async () =>
          (await client!.getExecution(ack.executionId)).status === 'success' || errors.length > 0,
        60_000
      )
      expect(errors).toEqual([])
      expect(submissions).toEqual(['draft-node', 'review-node'])
      expect(admissions).toEqual([true, true])
      await writeFile(
        join(directory, 'receipt.json'),
        JSON.stringify(
          {
            passed: true,
            engine: 'original n8n 2.41.7',
            workflowId: created.id,
            versionId: created.versionId,
            executionId: ack.executionId,
            protectedOriginReadableAtAdmission: true,
            fixtureSubmissions: submissions.length,
            providerTurns: 0,
            nativeReviewCertification: false
          },
          null,
          2
        )
      )
    } catch (error) {
      await writeFile(
        join(directory, 'failure.json'),
        JSON.stringify({
          triggerResponses,
          errors,
          cause:
            error instanceof Error && /^[a-z0-9_]+$/.test(error.message)
              ? error.message
              : 'fixture_failed'
        })
      )
      if (triggerResponses[0] && triggerResponses[0] !== 200) {
        throw new Error(`original_review_trigger_http_${triggerResponses[0]}`)
      }
      throw error
    } finally {
      await key?.revoke()
      await engine.stop()
      bridge.closeAllConnections()
      await new Promise<void>((resolve) => bridge.close(() => resolve()))
    }
  },
  120_000
)
