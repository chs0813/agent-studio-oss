import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { runProcess } from '../../shared/child-process/run-process'
import { N8nEngineClient } from './n8n-engine-client'
import { buildN8nNativeAgentWorkflow } from './n8n-native-task-workflow'
import { addN8nAutomationTrigger } from './n8n-automation-trigger'
import { prepareN8nNativeFailureRetry, sameN8nNativeRetryGraph } from './n8n-native-failure-retry'
import { prepareApprovalRuntime, poll } from '../../../config/scripts/n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from '../../../config/scripts/n8n-public-api-test-owner.mjs'

/** Real pinned engine, disposable owner/bridge; this does not attest native provider execution. */
it.skipIf(process.env.ORCA_REAL_N8N_NATIVE_FAILURE_RETRY !== '1')(
  'reproduces a cached stop retry then resumes the same original task through the checked migration',
  async () => {
    const cli = process.env.N8N_CLI_PATH
    const node = process.env.N8N_NODE_PATH
    if (!cli || !node) {
      throw new Error('pinned_n8n_runtime_required')
    }
    expect(
      JSON.parse(await readFile(join(dirname(cli), '..', 'package.json'), 'utf8')).version
    ).toBe('2.41.7')
    const directory = await mkdtemp(join(tmpdir(), 'studio-native-failure-retry-'))
    const token = randomBytes(32).toString('hex')
    let taskStatus = 'failed'
    let submissions = 0
    const reads: unknown[] = []
    const server = createServer(async (request, response) => {
      if (request.headers.authorization !== `Bearer ${token}`) {
        response.writeHead(401).end()
        return
      }
      const chunks: Buffer[] = []
      for await (const chunk of request) {
        chunks.push(Buffer.from(chunk))
      }
      const identity = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (request.url === '/tasks') {
        submissions++
      }
      if (request.url === '/tasks/poll') {
        reads.push(identity)
      }
      response.setHeader('content-type', 'application/json')
      response.end(
        JSON.stringify(
          request.url === '/tasks/output'
            ? {
                output: { valueRefs: [{ kind: 'inline_json', value: 'original completed output' }] }
              }
            : { item: { id: 'original-fixture-task', status: taskStatus } }
        )
      )
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('fixture_listener_missing')
    }
    const credential = {
      kind: 'credential' as const,
      id: 'native-retry-fixture',
      name: 'Original fixture bridge'
    }
    const draft = buildN8nNativeAgentWorkflow({
      url: `http://127.0.0.1:${address.port}`,
      auth: credential,
      workflowId: 'pending',
      title: 'Original cached failure fixture',
      prompt: 'Fixture task',
      managedAgentId: 'original-fixture-agent',
      sourceNodeId: 'studio-native-agent',
      engineConnectionId: 'fixture-engine'
    })
    const failure = draft.nodes.find((entry) => entry.name === 'Native failure')
    const wait = draft.nodes.find((entry) => entry.name === 'Await native receipt')
    if (!failure || !wait) {
      throw new Error('fixture_nodes_missing')
    }
    Object.assign(failure, {
      type: 'n8n-nodes-base.stopAndError',
      typeVersion: 1,
      parameters: { errorMessage: '={{ "native_task_" + $json.item.status }}' }
    })
    delete failure.credentials
    delete draft.connections['Native failure']
    wait.parameters = { amount: 1, unit: 'seconds' }
    addN8nAutomationTrigger(draft, credential, 'studio-automation-native-retry-fixture')
    const engine = await prepareApprovalRuntime(directory)
    let key
    try {
      await engine.start()
      key = await createIsolatedN8nApiKey(engine.baseUrl, { workflowPublication: true })
      await engine.stop()
      const credentialPath = join(directory, 'fixture-private-credentials.json')
      await writeFile(
        credentialPath,
        JSON.stringify([
          {
            id: credential.id,
            name: credential.name,
            type: 'httpHeaderAuth',
            data: { name: 'Authorization', value: `Bearer ${token}` }
          }
        ]),
        { mode: 0o600 }
      )
      const imported = await runProcess({
        program: node,
        args: [cli, 'import:credentials', `--input=${credentialPath}`],
        env: { ...process.env, ...engine.env, NODE_ENV: 'production', N8N_LOG_LEVEL: 'info' },
        timeoutMs: 60_000,
        terminationBarrier: true
      })
      expect(imported.code).toBe(0)
      expect(imported.stdout).toContain('Successfully imported 1 credential')
      await engine.start()
      const client = new N8nEngineClient(engine.baseUrl, key.apiKey)
      const created = await client.createWorkflow({
        name: draft.name,
        nodes: draft.nodes,
        connections: draft.connections,
        settings: draft.settings
      })
      if (!created.versionId) {
        throw new Error('fixture_version_missing')
      }
      await client.publishWorkflowVersion(created.id, created.versionId)
      let executionId: string | undefined
      await poll(async () => {
        const response = await fetch(
          `${engine.baseUrl}/webhook/studio-automation-native-retry-fixture`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ studioAutomation: { intentId: 'original-fixture' } })
          }
        )
        if (response.status === 404) {
          return false
        }
        expect(response.ok).toBe(true)
        executionId = z.object({ executionId: z.string() }).parse(await response.json()).executionId
        return true
      }, 10_000)
      if (!executionId) {
        throw new Error('fixture_execution_missing')
      }
      const originalId = executionId
      await poll(async () => (await client.getExecution(originalId)).status === 'error', 30_000)
      const original = await client.getExecutionSnapshot(originalId)
      expect(original.data?.resultData.lastNodeExecuted).toBe('Native failure')
      taskStatus = 'completed'
      const cached = await client.retryExecution(originalId, false)
      expect(cached.status).toBe('error')
      expect(submissions).toBe(1)
      expect(reads).toEqual([])
      const cachedSnapshot = await client.getExecutionSnapshot(cached.id)
      expect(cachedSnapshot.data?.resultData.lastNodeExecuted).toBe('Native failure')
      try {
        expect(await prepareN8nNativeFailureRetry(client, cachedSnapshot)).toBe(true)
      } catch (error) {
        if (process.env.N8N_NATIVE_RETRY_REPORT) {
          const relevant = cachedSnapshot.workflowData.nodes.filter((entry) =>
            ['Native failure', 'Read native receipt'].includes(entry.name)
          )
          await writeFile(
            `${process.env.N8N_NATIVE_RETRY_REPORT}.diagnostic.json`,
            JSON.stringify(
              {
                nodes: relevant,
                currentWorkflow: await client.getWorkflow(created.id),
                connections: cachedSnapshot.workflowData.connections,
                cachedFailureReproduced: true,
                submissions,
                pollReads: reads.length
              },
              null,
              2
            )
          )
        }
        throw error
      }
      const recovered = await client.retryExecution(cached.id, true)
      expect(recovered.status).toBe('success')
      const result = await client.getExecutionSnapshot(recovered.id)
      expect(sameN8nNativeRetryGraph(result.workflowData, cachedSnapshot.workflowData)).toBe(true)
      expect(submissions).toBe(1)
      expect(reads).toEqual([
        expect.objectContaining({
          executionId: originalId,
          managedAgentId: 'original-fixture-agent',
          requestId: 'first'
        })
      ])
      const receipt = {
        status: 'passed',
        engineVersion: '2.41.7',
        directory,
        originalId,
        cachedRetryId: cached.id,
        recoveredRetryId: recovered.id,
        submissions,
        cachedFailureReproduced: true,
        sameOriginalTaskRead: true,
        recoveredStatus: result.status,
        parentWorkflowKeys: Object.keys(cachedSnapshot.workflowData),
        migratedWorkflowKeys: Object.keys(result.workflowData)
      }
      if (process.env.N8N_NATIVE_RETRY_REPORT) {
        await writeFile(process.env.N8N_NATIVE_RETRY_REPORT, JSON.stringify(receipt, null, 2))
      }
    } finally {
      await key?.revoke()
      await engine.stop()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  },
  180_000
)
