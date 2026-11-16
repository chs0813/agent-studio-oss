import {
  easelBusinessRetryDraft,
  easelRetryFailure,
  credential,
  reportPath,
  output,
  prompt
} from './n8n-easel-business-retry.fixture'
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { fixture, cleanups, connectionId, request } from './n8n-native-host.fixture'
import { N8nEngineClient } from './n8n-engine-client'
import { N8nNativeTaskOutput } from './n8n-native-task-output'
import { n8nNativeTaskPromptText } from './n8n-native-task-workflow'
import { prepareN8nNativeFailureRetry, sameN8nNativeRetryGraph } from './n8n-native-failure-retry'
import { N8nExecutionControlOwner } from './n8n-execution-controls'
import { outputsFromN8nExecution } from './n8n-execution-outputs'
import { prepareApprovalRuntime, poll } from '../../../config/scripts/n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from '../../../config/scripts/n8n-public-api-test-owner.mjs'

/** Real pinned engine and real native queue/files; provider turn events are isolated fixtures. */
it.skipIf(process.env.ORCA_REAL_N8N_EASEL_BUSINESS_RETRY !== '1')(
  'retries an output failure through working receipt polling and binds re-question/approval to the new report',
  async () => {
    const cli = process.env.N8N_CLI_PATH
    const node = process.env.N8N_NODE_PATH
    if (!cli || !node) {
      throw new Error('pinned_n8n_runtime_required')
    }
    expect(
      JSON.parse(await readFile(join(dirname(cli), '..', 'package.json'), 'utf8')).version
    ).toBe('2.41.7')
    const directory = await mkdtemp(join(tmpdir(), 'studio-easel-business-retry-'))
    await mkdir(join(directory, 'native'))
    const f = fixture(join(directory, 'native'), true)
    const engine = await prepareApprovalRuntime(join(directory, 'engine'))
    const sha = (bytes: string | Buffer) =>
      `sha256:${createHash('sha256').update(bytes).digest('hex')}`
    let key
    let originalBytes = ''
    try {
      await mkdir(f.directory, { recursive: true })
      await f.host.apply({ connectionId, enabled: true, port: 0 })
      f.host.setWorkflowOriginVerifier(async () => ({
        binding: await f.host.workflowBinding(request.managedAgentId)
      }))
      const bridge = f.host.status().bridgeUrl
      if (!bridge) {
        throw new Error('fixture_bridge_missing')
      }
      const draft = easelBusinessRetryDraft(bridge, request.managedAgentId)
      await engine.start()
      key = await createIsolatedN8nApiKey(engine.baseUrl, { workflowPublication: true })
      await engine.stop()
      const credentialsPath = join(directory, 'fixture-private-credentials.json')
      await writeFile(
        credentialsPath,
        JSON.stringify([
          {
            id: credential.id,
            name: credential.name,
            type: 'httpHeaderAuth',
            data: { name: 'Authorization', value: f.host.credentialForN8n().data.value }
          }
        ]),
        { mode: 0o600 }
      )
      const imported = await runProcess({
        program: node,
        args: [cli, 'import:credentials', `--input=${credentialsPath}`],
        env: { ...process.env, ...engine.env, NODE_ENV: 'production', N8N_LOG_LEVEL: 'info' },
        timeoutMs: 60_000,
        terminationBarrier: true
      })
      expect(imported.code).toBe(0)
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
      await client.waitForWebhookRegistration('studio-automation-easel-retry-fixture')
      const acknowledgement = await client.triggerAutomation(
        'studio-automation-easel-retry-fixture',
        f.host.credentialForN8n().data.value.replace(/^Bearer /, ''),
        {
          studioWorkflow: { workflowRunId: 'isolated-run', intentId: 'isolated-run' }
        }
      )
      const originalId = acknowledgement.executionId
      const identity = {
        executionId: originalId,
        nodeId: 'preview',
        requestId: 'first',
        managedAgentId: request.managedAgentId,
        engineConnectionId: 'fixture-engine'
      }
      await poll(async () => f.send.mock.calls.length === 1, 10_000)
      const admitted = await f.host.readTask(identity)
      if (!admitted) {
        throw new Error('fixture_task_missing')
      }
      const parent = admitted
      async function report(path: string, status: string, turnId: string) {
        const bytes = JSON.stringify({
          stage: 'preview',
          status,
          title: 'Stage',
          body: status,
          artifactPath: path,
          artifactPaths: [path]
        })
        await mkdir(dirname(join(f.directory, path)), { recursive: true })
        await writeFile(join(f.directory, path), bytes)
        f.history.mockResolvedValue([
          {
            id: `final-${turnId}`,
            role: 'assistant',
            turnId,
            source: 'transcript',
            timestamp: Date.now(),
            phase: 'final_answer',
            blocks: [
              {
                type: 'text',
                text: JSON.stringify({ schemaVersion: 1, artifactPath: path, sha256: sha(bytes) })
              }
            ]
          }
        ])
        f.emit({
          binding: parent.binding,
          lifecycle: { state: 'completed', turnId, timestamp: Date.now() }
        })
        return bytes
      }
      originalBytes = await report(reportPath, 'blocked', 'turn')
      await poll(async () => (await client.getExecution(originalId)).status === 'error', 20_000)
      const original = await client.getExecutionSnapshot(originalId)
      expect(original.data?.resultData.lastNodeExecuted).toBe('preview: Read native output')
      expect((await f.host.readTask(identity))?.status).toBe('completed')
      f.send.mockResolvedValue({ turnId: 'turn-2' })
      const attempt = await f.host.retryEaselStage(
        identity,
        n8nNativeTaskPromptText(prompt, output),
        output,
        parent.binding
      )
      if (!attempt?.easelRetry) {
        throw new Error('fixture_attempt_missing')
      }
      await poll(async () => (await f.host.readTask(identity))?.status === 'submitted', 10_000)
      f.emit({
        binding: parent.binding,
        lifecycle: { state: 'working', turnId: 'turn-2', timestamp: Date.now() }
      })
      expect((await f.host.readTask(identity))?.status).toBe('working')
      expect(
        await prepareN8nNativeFailureRetry(client, original, created.versionId, 'preview')
      ).toBe(true)
      const reads = vi.spyOn(N8nNativeTaskOutput.prototype, 'materializeEaselAttempt')
      const retrying = client.retryExecution(originalId, true)
      await poll(async () => {
        const outputs = await Promise.all(
          reads.mock.results.flatMap((result) => (result.type === 'return' ? [result.value] : []))
        )
        return outputs.some((value) => value === null)
      }, 10_000)
      expect((await f.host.readTask(identity))?.status).toBe('working')
      await report(attempt.easelRetry.attemptReportPath, 'completed', 'turn-2')
      const retried = await retrying
      reads.mockRestore()
      expect(retried.id).not.toBe(originalId)
      const pending = await client.getExecutionSnapshot(retried.id)
      expect(
        pending.data?.resultData.runData?.['preview: Read native output']?.[0]?.data?.main[0]?.[0]
          ?.json
      ).toEqual({ output: null })
      expect(
        pending.data?.resultData.runData?.['preview: Await native receipt']?.length
      ).toBeGreaterThan(0)
      await poll(async () => {
        const observed = await client.getExecutionSnapshot(retried.id)
        if (observed.status === 'error') {
          const error = easelRetryFailure(engine.read(retried.id).data)
          throw new Error(
            `isolated_retry_failed: ${JSON.stringify({ lastNode: observed.data?.resultData.lastNodeExecuted, message: error?.message, description: error?.description })}`
          )
        }
        return observed.data?.resultData.lastNodeExecuted === 'preview: Human approval'
      }, 20_000)
      const controls = new N8nExecutionControlOwner(client, f.host, 'fixture-engine')
      const review = await controls.read(retried.id)
      expect(review.businessApprovalPrompt).toBe(`Review ${attempt.easelRetry.attemptReportPath}`)
      expect(review.businessApprovalRef).toBeTruthy()
      await controls.decide(
        retried.id,
        'revise',
        review.businessApprovalRef,
        'Inspect the same new report again'
      )
      await poll(async () => {
        const next = await controls.read(retried.id)
        if (next.execution.status === 'error') {
          const error = easelRetryFailure(engine.read(retried.id).data)
          throw new Error(
            `isolated_reask_failed: ${JSON.stringify({ message: error?.message, description: error?.description })}`
          )
        }
        return next.businessApproval && next.businessApprovalRef !== review.businessApprovalRef
      }, 20_000)
      const questioned = await controls.read(retried.id)
      expect(questioned.businessApproval).toBe(true)
      await controls.decide(retried.id, 'approved', questioned.businessApprovalRef)
      await poll(async () => {
        const observed = await client.getExecutionSnapshot(retried.id)
        if (observed.status === 'error') {
          const error = easelRetryFailure(engine.read(retried.id).data)
          throw new Error(
            `isolated_delivery_failed: ${JSON.stringify({ lastNode: observed.data?.resultData.lastNodeExecuted, message: error?.message, description: error?.description })}`
          )
        }
        return observed.status === 'success'
      }, 20_000)
      const finished = await client.getExecutionSnapshot(retried.id)
      if (!sameN8nNativeRetryGraph(finished.workflowData, original.workflowData)) {
        await writeFile(
          join(directory, 'retry-graphs.json'),
          JSON.stringify(
            { original: original.workflowData, finished: finished.workflowData },
            null,
            2
          )
        )
      }
      expect(sameN8nNativeRetryGraph(finished.workflowData, original.workflowData)).toBe(true)
      expect(
        outputsFromN8nExecution(finished).some(
          (entry) =>
            entry.receipt.queueItemId === attempt.id &&
            JSON.stringify(entry.receipt).includes(attempt.easelRetry!.attemptReportPath)
        )
      ).toBe(true)
      expect(f.send).toHaveBeenCalledTimes(2)
      expect(await readFile(join(f.directory, reportPath), 'utf8')).toBe(originalBytes)
      if (process.env.N8N_EASEL_RETRY_REPORT) {
        await writeFile(
          process.env.N8N_EASEL_RETRY_REPORT,
          JSON.stringify(
            {
              status: 'passed',
              engineVersion: '2.41.7',
              directory,
              originalId,
              retriedId: retried.id,
              originalQueueItemId: parent.id,
              attemptQueueItemId: attempt.id,
              submissions: f.send.mock.calls.length,
              originalReportPath: reportPath,
              newReportPath: attempt.easelRetry.attemptReportPath,
              workingAttemptEnteredOriginalReceiptPoll: true,
              strictOutputFailureReproduced: true,
              sameOriginalReportBytes: true,
              reQuestionAndApprovalReadNewReport: true,
              providerEvents: 'isolated fixtures; not a real provider acceptance run'
            },
            null,
            2
          )
        )
      }
    } finally {
      vi.restoreAllMocks()
      await key?.revoke()
      await engine.stop()
      while (cleanups.length) {
        await cleanups.pop()?.()
      }
    }
  },
  180_000
)
