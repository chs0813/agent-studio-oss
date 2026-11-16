import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { runProcess } from '../../shared/child-process/run-process'
import { N8nEngineClient } from './n8n-engine-client'
import { N8nTemplateMigration } from './n8n-template-migration'
import { addN8nHumanApproval, buildN8nNativeAgentWorkflow } from './n8n-native-task-workflow'
import { addN8nAutomationTrigger } from './n8n-automation-trigger'
import { prepareApprovalRuntime, poll } from '../../../config/scripts/n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from '../../../config/scripts/n8n-public-api-test-owner.mjs'

/** Original public API and engine proof. The fixture bridge does not attest native provider execution. */
it.skipIf(process.env.ORCA_REAL_N8N_TEMPLATE_MIGRATION !== '1')(
  'preserves the original published version and in-flight snapshot when migrating its draft',
  async () => {
    const cli = process.env.N8N_CLI_PATH
    const node = process.env.N8N_NODE_PATH
    if (!cli || !node) {
      throw new Error('pinned_n8n_runtime_required')
    }
    const version = JSON.parse(
      await readFile(join(dirname(cli), '..', 'package.json'), 'utf8')
    ).version
    expect(version).toBe('2.41.7')
    const directory = await mkdtemp(join(tmpdir(), 'studio-template-migration-'))
    const token = randomBytes(32).toString('hex')
    const submitted: string[] = []
    const server = createServer(async (request, response) => {
      if (request.headers.authorization !== `Bearer ${token}`) {
        response.writeHead(401).end()
        return
      }
      const chunks: Buffer[] = []
      for await (const chunk of request) {
        chunks.push(Buffer.from(chunk))
      }
      const identity = z
        .object({ executionId: z.string() })
        .parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      if (request.url === '/tasks') {
        submitted.push(identity.executionId)
      }
      response.setHeader('content-type', 'application/json')
      response.end(
        JSON.stringify(
          request.url === '/tasks/output'
            ? { output: { valueRefs: [{ kind: 'inline_json', value: 'fixture output' }] } }
            : { item: { id: 'fixture-task', status: 'completed' } }
        )
      )
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('fixture_listener_missing')
    }
    const bridgeUrl = `http://127.0.0.1:${address.port}`
    const credential = {
      kind: 'credential' as const,
      id: 'migration-bridge',
      name: 'Fixture bridge'
    }
    const draft = addN8nHumanApproval(
      buildN8nNativeAgentWorkflow({
        url: bridgeUrl,
        auth: credential,
        workflowId: 'pending',
        title: 'Historical template',
        prompt: 'Fixture prompt',
        managedAgentId: 'existing-fixture-agent',
        sourceNodeId: 'studio-native-agent',
        engineConnectionId: 'fixture-engine'
      })
    )
    const nativeWait = draft.nodes.find((value) => value.name === 'Await native receipt')
    if (!nativeWait) {
      throw new Error('native_wait_missing')
    }
    nativeWait.parameters = { amount: 1, unit: 'seconds' }
    delete draft.settings.saveExecutionProgress
    addN8nAutomationTrigger(draft, credential, 'studio-automation-migration-fixture')
    const engine = await prepareApprovalRuntime(directory)
    let key
    try {
      // Let the original service create its owner/project before the CLI imports a shared credential.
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
      await writeFile(
        join(directory, 'credential-import-private.log'),
        imported.stdout + imported.stderr,
        { mode: 0o600 }
      )
      expect(imported.code).toBe(0)
      expect(imported.stdout, `original import diagnostics: ${directory}`).toContain(
        'Successfully imported 1 credential'
      )
      await engine.start()
      const client = new N8nEngineClient(engine.baseUrl, key.apiKey)
      const created = await client.createWorkflow({
        name: draft.name,
        nodes: draft.nodes,
        connections: draft.connections,
        settings: draft.settings
      })
      if (!created.versionId) {
        throw new Error('original_version_missing')
      }
      await client.publishWorkflowVersion(created.id, created.versionId)
      const original = await client.getWorkflow(created.id)
      const trigger = async (intentId: string) => {
        let accepted: { executionId: string } | undefined
        await poll(async () => {
          const triggered = await fetch(
            `${engine.baseUrl}/webhook/studio-automation-migration-fixture`,
            {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
              body: JSON.stringify({ studioAutomation: { intentId } })
            }
          )
          // The original publication registers webhooks asynchronously. A 404 has no accepted run.
          if (triggered.status === 404) {
            return false
          }
          if (!triggered.ok) {
            throw new Error(`fixture_trigger_http_${triggered.status}`)
          }
          accepted = z.object({ executionId: z.string() }).parse(await triggered.json())
          return true
        }, 10_000)
        if (!accepted) {
          throw new Error('fixture_execution_missing')
        }
        return accepted.executionId
      }
      const executionId = await trigger('fixture-original')
      await poll(async () => (await client.getExecution(executionId)).status === 'waiting', 30_000)
      const before = await client.getExecutionSnapshot(executionId)
      expect(
        before.workflowData.nodes.find((value) => value.name === 'Await native receipt')?.parameters
          .amount
      ).toBe(1)
      const connectionId = '00000000-0000-4000-8000-000000000001'
      const migration = new N8nTemplateMigration(client, {
        connectionId,
        engineConnectionId: 'fixture-engine',
        credentialId: credential.id,
        bridgeUrl
      })
      const preview = await migration.preview({ connectionId, workflowId: created.id })
      const result = await migration.saveDraft({
        connectionId,
        workflowId: created.id,
        sourceVersionId: preview.sourceVersionId,
        sourceHash: preview.sourceHash
      })
      expect(result.workflow.activeVersionId).toBe(created.versionId)
      expect(result.workflow.versionId).not.toBe(created.versionId)
      const current = await client.getWorkflow(created.id)
      const published = await client.getWorkflowVersion(created.id, created.versionId)
      expect(
        current.nodes.find((value) => value.name === 'Await native receipt')?.parameters.amount
      ).toBe(65)
      expect(current.settings.saveExecutionProgress).toBe(true)
      expect(
        published.nodes.find((value) => value.name === 'Await native receipt')?.parameters.amount
      ).toBe(1)
      expect(current.nodes.find((value) => value.name === 'Human approval')).toEqual(
        original.nodes.find((value) => value.name === 'Human approval')
      )
      const after = await client.getExecutionSnapshot(executionId)
      expect(after.workflowData).toEqual(before.workflowData)
      expect(after.status).toBe('waiting')
      expect(submitted).toEqual([executionId])
      const publishPreview = await migration.preview({ connectionId, workflowId: created.id })
      const publication = await migration.publishDraft({
        connectionId,
        workflowId: created.id,
        sourceVersionId: publishPreview.sourceVersionId,
        sourceHash: publishPreview.sourceHash
      })
      expect(publication.workflow.activeVersionId).toBe(current.versionId)
      const originalAfterPublication = await client.getExecutionSnapshot(executionId)
      expect(originalAfterPublication.workflowData).toEqual(before.workflowData)
      expect(originalAfterPublication.status).toBe('waiting')
      // The public publish response only records intent. Observe original engine application
      // with the isolated owner's existing lawful editor session before triggering new work.
      const publicationStatus = z.object({
        status: z.string(),
        liveVersionId: z.string().nullable(),
        pendingVersionId: z.string().nullable()
      })
      await poll(async () => {
        const status = publicationStatus.parse(await key.publicationStatus(created.id))
        if (status.status === 'failed' || status.status === 'partial') {
          throw new Error(`original_publication_${status.status}`)
        }
        return (
          status.status === 'published' &&
          status.liveVersionId === current.versionId &&
          status.pendingVersionId === null
        )
      }, 30_000)
      const futureExecutionId = await trigger('fixture-future')
      expect(futureExecutionId).not.toBe(executionId)
      await poll(
        async () => (await client.getExecution(futureExecutionId)).status === 'waiting',
        30_000
      )
      const future = await client.getExecutionSnapshot(futureExecutionId)
      expect(future.workflowVersionId).toBe(current.versionId)
      expect(
        future.workflowData.nodes.find((value) => value.name === 'Await native receipt')?.parameters
          .amount
      ).toBe(65)
      expect(submitted).toEqual([executionId, futureExecutionId])
      await writeFile(
        join(directory, 'receipt.json'),
        JSON.stringify(
          {
            engineVersion: version,
            workflowId: created.id,
            originalVersionId: created.versionId,
            draftVersionId: current.versionId,
            activeVersionIdAfterDraftSave: current.activeVersionId,
            activeVersionIdAfterPublication: publication.workflow.activeVersionId,
            executionId,
            nativeWaitBefore: 1,
            nativeWaitDraft: 65,
            originalSnapshotPreserved: true,
            humanApprovalPreserved: true,
            originalSubmitCount: submitted.filter((id) => id === executionId).length,
            originalAppliedVersionConfirmed: true,
            futureExecutionId,
            futureVersionId: future.workflowVersionId,
            futureSubmitCount: submitted.filter((id) => id === futureExecutionId).length,
            originalSnapshotPreservedAfterPublication: true
          },
          null,
          2
        ),
        { mode: 0o600 }
      )
      const evidence = process.env.ORCA_TEMPLATE_MIGRATION_EVIDENCE_DIR
      if (evidence) {
        await mkdir(evidence, { recursive: true })
        await copyFile(join(directory, 'receipt.json'), join(evidence, 'original-service.json'))
      }
      await client.stopExecution(executionId)
      await client.stopExecution(futureExecutionId)
    } finally {
      try {
        await key?.revoke()
      } finally {
        await engine.stop()
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        )
      }
    }
  },
  120_000
)
