import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { runProcess } from '../../shared/child-process/run-process'
import { buildN8nReviewTaskWorkflow } from './n8n-review-task-workflow'
import { buildN8nReviewTaskDefinition } from './n8n-review-task-definition'
import { reviewWorkflowOptions } from './n8n-review-workflow.fixture'
import { addN8nReviewTrigger } from './n8n-review-trigger'
import { prepareApprovalRuntime, poll } from '../../../config/scripts/n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from '../../../config/scripts/n8n-public-api-test-owner.mjs'

/** Original n8n engine proof with a fixture bridge; this does not attest native provider execution. */
it.skipIf(process.env.ORCA_REAL_N8N_REVIEW_TEMPLATE !== '1').each(['legacy', 'product'] as const)(
  'executes both %s review task groups and preserves structured draft bytes in pinned n8n',
  async (kind) => {
    const node = process.env.N8N_NODE_PATH
    const cli = process.env.N8N_CLI_PATH
    if (!node || !cli) {
      throw new Error('pinned_n8n_runtime_required')
    }
    const engineVersion = JSON.parse(
      await readFile(join(dirname(cli), '..', 'package.json'), 'utf8')
    ).version
    expect(engineVersion).toBe('2.41.7')
    const directory = await mkdtemp(
      join(process.env.N8N_REVIEW_PROOF_PARENT ?? tmpdir(), 'studio-n8n-review-template-')
    )
    const definition = buildN8nReviewTaskDefinition({
      workflowId: 'product-review',
      title: 'Product review',
      prompt: 'Write a report',
      reviewCriteria: 'Check the report',
      executor: { id: 'executor-agent', workspaceId: 'workspace' },
      reviewer: { id: 'reviewer-agent', workspaceId: 'workspace' }
    })
    const taskOptions =
      kind === 'product'
        ? {
            ...reviewWorkflowOptions,
            executor: { nodeId: definition.nodes[0]!.id, task: definition.nodes[0]!.task! },
            reviewer: { nodeId: definition.nodes[1]!.id, task: definition.nodes[1]!.task! }
          }
        : reviewWorkflowOptions
    const token = randomBytes(32).toString('hex')
    const submitted: {
      nodeId: string
      managedAgentId: string
      text: string
      reviewOrigin: unknown
    }[] = []
    const reviewOrigin = { intentId: 'engine-intent-{{literal}}', workflowRunId: 'review-run' }
    const draft = { title: 'Actual {{draft}} and }} bytes', nested: { quoted: '"value"' } }
    const server = createServer(async (request, response) => {
      if (request.headers.authorization !== `Bearer ${token}`) {
        response.writeHead(401).end()
        return
      }
      const chunks: Buffer[] = []
      for await (const chunk of request) {
        chunks.push(Buffer.from(chunk))
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const item = { id: `fixture-${body.nodeId}`, status: 'completed' }
      if (request.url === '/tasks') {
        submitted.push(body)
      }
      const value =
        body.nodeId === taskOptions.executor.nodeId
          ? draft
          : { decision: 'accept', receivedDraft: draft }
      response.setHeader('Content-Type', 'application/json')
      response.end(
        JSON.stringify(
          request.url === '/tasks/output'
            ? { output: { valueRefs: [{ kind: 'inline_json', value }] } }
            : { item }
        )
      )
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('fixture_listener_missing')
    }
    const flow = buildN8nReviewTaskWorkflow({
      ...taskOptions,
      reviewOrigin,
      url: `http://127.0.0.1:${address.port}`
    })
    const triggerPath = `studio-automation-template-${kind}-restart-proof`
    addN8nReviewTrigger(flow, reviewWorkflowOptions.credential, triggerPath)
    const workflowPath = join(directory, 'workflow-private.json')
    const credentialPath = join(directory, 'credential-private.json')
    await writeFile(workflowPath, JSON.stringify(flow), { mode: 0o600 })
    await writeFile(
      credentialPath,
      JSON.stringify([
        {
          id: reviewWorkflowOptions.credential.id,
          name: reviewWorkflowOptions.credential.name,
          type: 'httpHeaderAuth',
          data: { name: 'Authorization', value: `Bearer ${token}` }
        }
      ]),
      { mode: 0o600 }
    )
    const engine = await prepareApprovalRuntime(directory)
    let key
    const env = {
      ...process.env,
      ...engine.env,
      NODE_ENV: 'production',
      N8N_USER_FOLDER: directory,
      N8N_DIAGNOSTICS_ENABLED: 'false',
      N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
      N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS: 'true',
      N8N_LOG_LEVEL: 'info'
    }
    try {
      for (const [index, args] of [['import:credentials', `--input=${credentialPath}`]].entries()) {
        const result = await runProcess({
          program: node,
          args: [cli, ...args],
          env,
          timeoutMs: 60_000,
          terminationBarrier: true
        })
        await writeFile(join(directory, `${index}-private.log`), result.stdout + result.stderr, {
          mode: 0o600
        })
        expect(result.code, `n8n step ${index}; private diagnostics ${directory}`).toBe(0)
      }
      // A persisted Wait requires the original running engine, not the one-shot execute CLI.
      await engine.start()
      key = await createIsolatedN8nApiKey(engine.baseUrl, { workflowPublication: true })
      const headers = { 'X-N8N-API-KEY': key.apiKey, 'content-type': 'application/json' }
      const created = await fetch(`${engine.baseUrl}/api/v1/workflows`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: flow.name,
          nodes: flow.nodes,
          connections: flow.connections,
          settings: flow.settings
        })
      })
      expect(created.status).toBe(200)
      const version = z
        .object({ id: z.string(), versionId: z.string() })
        .parse(await created.json())
      const published = await fetch(`${engine.baseUrl}/api/v1/workflows/${version.id}/publish`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ versionId: version.versionId })
      })
      expect(published.status).toBe(200)
      expect(z.object({ active: z.boolean() }).parse(await published.json()).active).toBe(true)
      let execution: { executionId: string } | undefined
      await poll(async () => {
        const triggered = await fetch(`${engine.baseUrl}/webhook/${triggerPath}`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ studioReview: reviewOrigin })
        })
        if (triggered.status === 404) {
          await triggered.arrayBuffer()
          return false
        }
        expect(triggered.status, await triggered.clone().text()).toBe(200)
        execution = z.object({ executionId: z.string() }).parse(await triggered.json())
        return true
      }, 10000)
      const executionId = execution?.executionId
      if (!executionId) {
        throw new Error('Original template acknowledgement missing')
      }
      await poll(() => {
        const status = engine.read(executionId).status
        if (['error', 'crashed', 'canceled'].includes(status)) {
          throw new Error(
            `Original template execution stopped: ${status}; private diagnostics ${directory}`
          )
        }
        return status === 'success'
      }, 240000)
      expect(submitted, `Original engine evidence: ${directory}`).toHaveLength(2)
      expect(submitted.map((item) => item.reviewOrigin)).toEqual([reviewOrigin, reviewOrigin])
      expect(submitted.map((item) => item.managedAgentId)).toEqual([
        'executor-agent',
        'reviewer-agent'
      ])
      expect(submitted[0].text).toBe(
        taskOptions.executor.task.prompt.replace(
          '{{roundInput}}',
          JSON.stringify(taskOptions.roundInput)
        )
      )
      const rendered = JSON.stringify(draft)
      expect(submitted[1].text).toBe(
        taskOptions.reviewer.task.prompt.split('{{draft}}').join(rendered)
      )
      await writeFile(
        join(directory, 'receipt.json'),
        JSON.stringify({
          passed: true,
          engine: 'original n8n',
          engineVersion,
          fixtureSubmissions: submitted.length,
          providerTurns: 0,
          nativeReviewCertification: false,
          draftBytesPreserved: true,
          reviewOriginForwarded: true
        }),
        { mode: 0o600 }
      )
      console.info(`n8n review template receipt: ${join(directory, 'receipt.json')}`)
    } finally {
      await key?.revoke().catch(() => {})
      await engine.stop()
      await writeFile(credentialPath, '[]', { mode: 0o600 })
      server.closeAllConnections()
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      )
    }
  },
  300_000
)
