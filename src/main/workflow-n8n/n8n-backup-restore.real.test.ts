import { randomBytes, randomUUID } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { prepareApprovalRuntime, poll } from '../../../config/scripts/n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from '../../../config/scripts/n8n-public-api-test-owner.mjs'
import { runProcess } from '../../shared/child-process/run-process'
import { N8nEngineClient } from './n8n-engine-client'

const PINNED_VERSION = '2.41.7'
const CredentialExportSchema = z.array(
  z.object({
    id: z.string(),
    type: z.string(),
    data: z.object({ name: z.string(), value: z.string() })
  })
)

/** Offline whole-folder recovery against the original engine; never a production backup writer. */
it.skipIf(process.env.ORCA_REAL_N8N_BACKUP_RESTORE !== '1')(
  'restores workflows, executions and encrypted credentials from an isolated offline backup',
  async () => {
    const cli = process.env.N8N_CLI_PATH
    const node = process.env.N8N_NODE_PATH
    if (!cli || !node) {
      throw new Error('pinned_n8n_runtime_required')
    }
    const packageInfo = z
      .object({ version: z.literal(PINNED_VERSION) })
      .parse(JSON.parse(readFileSync(join(dirname(cli), '..', 'package.json'), 'utf8')))
    const directory = mkdtempSync(
      join(process.env.N8N_BACKUP_RESTORE_PROOF_PARENT ?? tmpdir(), 'studio-n8n-backup-restore-')
    )
    const sourceDirectory = join(directory, 'source')
    const backupDirectory = join(directory, 'backup')
    const restoredDirectory = join(directory, 'restored')
    mkdirSync(sourceDirectory, { mode: 0o700 })
    mkdirSync(backupDirectory, { mode: 0o700 })
    mkdirSync(restoredDirectory, { mode: 0o700 })
    const source = await prepareApprovalRuntime(sourceDirectory)
    const restored = await prepareApprovalRuntime(restoredDirectory)
    const executionIds: string[] = []
    const receipt = {
      status: 'running',
      version: packageInfo.version,
      platform: process.platform,
      scope: 'isolated offline backup; no Studio build or provider calls',
      workflowId: '',
      executionIds,
      sameWorkflowVersion: false,
      historySurvived: false,
      credentialDecrypted: false,
      wrongKeyRefused: false,
      resumedServiceExecuted: false,
      sourceDataUnchanged: false,
      serviceStopVerified: false,
      privateDataRemoved: false
    }
    try {
      await source.start()
      const key = await createIsolatedN8nApiKey(source.baseUrl, {
        nativeBridgeCredentials: true,
        workflowPublication: true
      })
      const client = new N8nEngineClient(source.baseUrl, key.apiKey)
      const marker = randomUUID()
      const webhookPath = `studio-automation-recovery-${marker}`
      const workflow = await client.createWorkflow({
        name: 'Studio isolated backup restore acceptance',
        nodes: [
          {
            id: randomUUID(),
            name: 'Recovery trigger',
            type: 'n8n-nodes-base.webhook',
            typeVersion: 2.1,
            position: [0, 0],
            webhookId: randomUUID(),
            parameters: {
              httpMethod: 'POST',
              path: webhookPath,
              responseMode: 'lastNode',
              options: {}
            }
          },
          {
            id: randomUUID(),
            name: 'Recovery receipt',
            type: 'n8n-nodes-base.set',
            typeVersion: 3.4,
            position: [240, 0],
            parameters: { mode: 'raw', jsonOutput: JSON.stringify({ marker }), options: {} }
          }
        ],
        connections: {
          'Recovery trigger': { main: [[{ node: 'Recovery receipt', type: 'main', index: 0 }]] }
        },
        settings: { executionOrder: 'v1' }
      })
      if (!workflow.versionId) {
        throw new Error('workflow_version_required')
      }
      await client.publishWorkflowVersion(workflow.id, workflow.versionId)
      await client.waitForWebhookRegistration(webhookPath)
      receipt.workflowId = workflow.id
      const credentialData = { name: 'X-Studio-Recovery', value: 'isolated-test-only-no-service' }
      const credentialResponse = await fetch(`${source.baseUrl}/api/v1/credentials`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-N8N-API-KEY': key.apiKey },
        body: JSON.stringify({
          name: 'Isolated recovery credential',
          type: 'httpHeaderAuth',
          data: credentialData
        })
      })
      expect(credentialResponse.ok).toBe(true)
      const credential = z.object({ id: z.string() }).parse(await credentialResponse.json())
      await trigger(source.baseUrl, webhookPath, marker)
      await poll(
        async () => (await client.listExecutions({ workflowId: workflow.id })).data.length === 1,
        15_000
      )
      const before = (await client.listExecutions({ workflowId: workflow.id })).data[0]
      expect(before.status).toBe('success')
      executionIds.push(before.id)
      const beforeSnapshot = await client.getExecutionSnapshot(before.id)
      await source.stop()

      // n8n is stopped before copying SQLite, its generated encryption key and binary data together.
      const originalDatabase = readFileSync(join(sourceDirectory, '.n8n', 'database.sqlite'))
      const originalConfig = readFileSync(join(sourceDirectory, '.n8n', 'config'))
      cpSync(join(sourceDirectory, '.n8n'), join(backupDirectory, '.n8n'), { recursive: true })
      cpSync(join(backupDirectory, '.n8n'), join(restoredDirectory, '.n8n'), { recursive: true })
      expect(readFileSync(join(restoredDirectory, '.n8n', 'config'))).toEqual(originalConfig)
      await restored.start()
      const recoveredClient = new N8nEngineClient(restored.baseUrl, key.apiKey)
      const recoveredWorkflow = await recoveredClient.getWorkflow(workflow.id)
      expect(recoveredWorkflow.activeVersionId).toBe(workflow.versionId)
      expect(recoveredWorkflow.active).toBe(true)
      receipt.sameWorkflowVersion = true
      expect(await recoveredClient.getExecutionSnapshot(before.id)).toEqual(beforeSnapshot)
      receipt.historySurvived = true
      await recoveredClient.waitForWebhookRegistration(webhookPath)
      await trigger(restored.baseUrl, webhookPath, marker)
      await poll(
        async () =>
          (await recoveredClient.listExecutions({ workflowId: workflow.id })).data.length === 2,
        15_000
      )
      const after = (await recoveredClient.listExecutions({ workflowId: workflow.id })).data
      expect(after.every((execution) => execution.status === 'success')).toBe(true)
      expect(new Set(after.map((execution) => execution.id)).size).toBe(2)
      executionIds.splice(0, executionIds.length, ...after.map((execution) => execution.id))
      receipt.resumedServiceExecuted = true
      await restored.stop()

      const exported = join(restoredDirectory, 'credentials-private.json')
      const decrypted = await runProcess({
        program: node,
        args: [cli, 'export:credentials', '--all', '--decrypted', `--output=${exported}`],
        env: restored.env,
        timeoutMs: 60_000
      })
      expect(decrypted.code).toBe(0)
      const credentials = CredentialExportSchema.parse(JSON.parse(readFileSync(exported, 'utf8')))
      expect(credentials.find((entry) => entry.id === credential.id)?.data).toEqual(credentialData)
      receipt.credentialDecrypted = true
      const wrongKey = await runProcess({
        program: node,
        args: [
          cli,
          'export:credentials',
          '--all',
          '--decrypted',
          `--output=${join(restoredDirectory, 'wrong-key-private.json')}`
        ],
        env: { ...restored.env, N8N_ENCRYPTION_KEY: randomBytes(32).toString('hex') },
        timeoutMs: 60_000
      })
      expect(wrongKey.code).not.toBe(0)
      expect(`${wrongKey.stdout}\n${wrongKey.stderr}`.includes('Mismatching encryption keys')).toBe(
        true
      )
      receipt.wrongKeyRefused = true
      expect(readFileSync(join(sourceDirectory, '.n8n', 'database.sqlite'))).toEqual(
        originalDatabase
      )
      expect(readFileSync(join(sourceDirectory, '.n8n', 'config'))).toEqual(originalConfig)
      receipt.sourceDataUnchanged = true
      receipt.status = 'passed'
    } finally {
      const stopped = await Promise.allSettled([source.stop(), restored.stop()])
      receipt.serviceStopVerified = stopped.every((result) => result.status === 'fulfilled')
      for (const path of [sourceDirectory, backupDirectory, restoredDirectory]) {
        rmSync(path, { recursive: true, force: true })
      }
      receipt.privateDataRemoved = true
      if (receipt.status !== 'passed' || !receipt.serviceStopVerified) {
        receipt.status = 'failed'
      }
      writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2), {
        mode: 0o600
      })
      expect(receipt.serviceStopVerified).toBe(true)
    }
  },
  240_000
)

async function trigger(baseUrl: string, path: string, marker: string): Promise<void> {
  const response = await fetch(`${baseUrl}/webhook/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
    signal: AbortSignal.timeout(15_000)
  })
  const body = await response.text()
  if (!response.ok) {
    throw new Error(`isolated_webhook_http_${response.status}:${body.slice(0, 500)}`)
  }
  expect(JSON.parse(body)).toEqual({ marker })
}
