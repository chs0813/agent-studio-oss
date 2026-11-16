import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { z } from 'zod'
import type { Page } from 'playwright'
import { launchBackgroundBusinessApp } from './studio-organization-business-lifecycle'
import { dismissAcceptanceOnboarding } from './agent-studio-hidden-cdp-acceptance.mjs'
import { prepareApprovalRuntime, poll } from './n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from './n8n-public-api-test-owner.mjs'
import { buildN8nNativeAgentWorkflow } from '../../src/main/workflow-n8n/n8n-native-task-workflow'
import { n8nNativeBridgeCredentialId } from '../../src/main/workflow-n8n/n8n-native-bridge-credential'
import { N8nEngineClient } from '../../src/main/workflow-n8n/n8n-engine-client'
import { addN8nAutomationTrigger } from '../../src/main/workflow-n8n/n8n-automation-trigger'
import { N8nAutomationWorkflowRefSchema } from '../../src/shared/automation-workflow-ref'

const consumerResult = z.object({
  automation: z
    .object({ id: z.string(), workflowRef: N8nAutomationWorkflowRefSchema })
    .passthrough(),
  owner: z.unknown().optional()
})

async function rpc(page: Page, method: string, params: unknown) {
  return page.evaluate(
    async (input) => {
      const response = await window.api.runtime.call(input)
      if (!response.ok) {
        throw new Error(JSON.stringify(response.error))
      }
      return response.result
    },
    { method, params }
  )
}

async function publishApplied(page: Page, input: { connectionId: string; workflowId: string }) {
  const version = await page.evaluate(async (input) => {
    const migrations = window.api.n8nEngine.templateMigrations
    if (!migrations?.publishDraft) {
      throw new Error('original_publication_missing')
    }
    let preview = await migrations.preview(input)
    if (preview.waits.length || preview.enableProgress) {
      await migrations.saveDraft({
        ...input,
        sourceVersionId: preview.sourceVersionId,
        sourceHash: preview.sourceHash
      })
      preview = await migrations.preview(input)
    }
    await migrations.publishDraft({
      ...input,
      sourceVersionId: preview.sourceVersionId,
      sourceHash: preview.sourceHash
    })
    return preview.sourceVersionId
  }, input)
  await poll(async () => {
    const preview = await page.evaluate(
      (input) => window.api.n8nEngine.templateMigrations?.preview(input),
      input
    )
    return (
      preview?.publication?.status === 'published' &&
      preview.publication.liveVersionId === version &&
      preview.publication.pendingVersionId === null
    )
  }, 10_000)
  return page.evaluate((input) => {
    const reference = window.api.n8nEngine.getAutomationWorkflowRef
    if (!reference) {
      throw new Error('original_reference_missing')
    }
    return reference(input)
  }, input)
}

// Original owners only: isolated real n8n → compiled desktop IPC/RPC → original Store.
// A disabled definition is updated; no business execution or managed Agent is created.
it.skipIf(process.env.ORCA_REAL_CONSUMER_CUTOVER !== '1')(
  'updates a genuine published consumer UUID through its original owner',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'studio-consumer-cutover-'))
    const engine = await prepareApprovalRuntime(join(directory, 'n8n'))
    let app
    let key
    try {
      await engine.start()
      key = await createIsolatedN8nApiKey(engine.baseUrl, {
        workflowPublication: true,
        nativeBridgeCredentials: true
      })
      app = await launchBackgroundBusinessApp(join(directory, 'app'))
      const page = await app.firstWindow()
      await page.waitForFunction(() => Boolean(window.api?.n8nEngine?.templateMigrations))
      await dismissAcceptanceOnboarding({
        page,
        fail: (message: string) => {
          throw new Error(message)
        }
      })
      const connected = await page.evaluate((input) => window.api.n8nEngine.connect(input), {
        baseUrl: engine.baseUrl,
        apiKey: key.apiKey
      })
      const host = await page.evaluate(() =>
        window.api.n8nNativeHost.configure({ enabled: true, port: 0 })
      )
      if (!connected.settings?.engineNamespace || !host.bridgeUrl || !host.connectionId) {
        throw new Error('original_scope_missing')
      }
      const partition = await page.evaluate(() =>
        window.api.browser.sessionResolvePartition({ profileId: null })
      )
      if (!partition) {
        throw new Error('original_partition_missing')
      }
      expect(
        await app.evaluate(
          async ({ session }, input) => {
            const response = await session
              .fromPartition(input.partition)
              .fetch(`${input.baseUrl}/rest/login`, {
                method: 'POST',
                credentials: 'include',
                redirect: 'error',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  emailOrLdapLoginId: input.owner.email,
                  password: input.owner.password
                })
              })
            return response.status
          },
          { partition, baseUrl: engine.baseUrl, owner: key.ownerLogin }
        )
      ).toBe(200)
      const auth = {
        kind: 'credential' as const,
        id: n8nNativeBridgeCredentialId(host.connectionId),
        name: 'Agent Studio native bridge'
      }
      const draft = buildN8nNativeAgentWorkflow({
        workflowId: 'pending',
        title: 'Consumer version fixture',
        prompt: 'Never execute',
        managedAgentId: 'fixture-not-executed',
        sourceNodeId: 'studio-native-agent',
        engineConnectionId: connected.settings.engineNamespace,
        url: host.bridgeUrl,
        auth
      })
      addN8nAutomationTrigger(draft, auth, 'studio-automation-consumer-cutover-fixture')
      const workflow = await page.evaluate((input) => window.api.n8nEngine.createWorkflow(input), {
        name: draft.name,
        nodes: draft.nodes,
        connections: draft.connections,
        settings: draft.settings
      })
      const input = { connectionId: connected.settings.connectionId, workflowId: workflow.id }
      const oldRef = await publishApplied(page, input)
      const target = join(directory, 'consumer-project')
      await mkdir(target)
      const repo = z
        .object({ repo: z.object({ id: z.string() }) })
        .parse(await rpc(page, 'repo.add', { path: target, kind: 'folder' }))
      const created = consumerResult.parse(
        await rpc(page, 'automation.create', {
          name: 'Existing consumer fixture',
          prompt: 'Retain schedule, target and prompt',
          agentId: 'codex',
          repo: `id:${repo.repo.id}`,
          workspaceMode: 'new_per_run',
          workflowRef: oldRef,
          timezone: 'UTC',
          rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
          dtstart: Date.now() + 86_400_000,
          enabled: false
        })
      )
      const before = consumerResult.parse(
        await rpc(page, 'automation.show', { id: created.automation.id })
      )
      if (!before.owner) {
        throw new Error('original_consumer_owner_missing')
      }
      const beforeRuns = await rpc(page, 'automation.runs', {
        automationId: created.automation.id,
        expectedOwner: before.owner
      })
      const client = new N8nEngineClient(engine.baseUrl, key.apiKey)
      const source = await client.getWorkflow(workflow.id)
      const wait = source.nodes.find((node) => node.name === 'Await native receipt')
      if (!wait) {
        throw new Error('original_wait_missing')
      }
      wait.parameters = { amount: 1, unit: 'seconds' }
      delete source.settings.saveExecutionProgress
      const historical = await client.saveWorkflowDraft(workflow.id, {
        name: source.name,
        nodes: source.nodes,
        connections: source.connections,
        settings: source.settings
      })
      expect(historical.activeVersionId).toBe(oldRef.version)
      const nextRef = await publishApplied(page, input)
      expect(nextRef.version).not.toBe(oldRef.version)
      const updated = consumerResult.parse(
        await rpc(page, 'automation.update', {
          id: before.automation.id,
          expectedOwner: before.owner,
          updates: { workflowRef: nextRef }
        })
      )
      expect(updated.automation).toEqual({
        ...before.automation,
        workflowRef: nextRef,
        updatedAt: updated.automation.updatedAt
      })
      const after = consumerResult.parse(
        await rpc(page, 'automation.show', { id: before.automation.id })
      )
      expect(after.automation).toEqual(updated.automation)
      expect(after.owner).toEqual(before.owner)
      expect(
        await rpc(page, 'automation.runs', {
          automationId: before.automation.id,
          expectedOwner: before.owner
        })
      ).toEqual(beforeRuns)
      expect((await client.listExecutions({ workflowId: workflow.id })).data).toHaveLength(0)
      expect(
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().every((window) => !window.isVisible())
        )
      ).toBe(true)
      await page.screenshot({ path: join(directory, 'consumer-cutover.png') })
      await writeFile(
        join(directory, 'receipt.json'),
        JSON.stringify(
          {
            workflowId: workflow.id,
            consumerId: before.automation.id,
            originalOwnerPreserved: true,
            oldVersion: oldRef.version,
            newAppliedVersion: nextRef.version,
            definitionPreserved: true,
            historicalSourceVersion: historical.versionId,
            disabled: true,
            allWindowsHidden: true,
            originalExecutionCount: 0,
            nativeAgentTurns: 0
          },
          null,
          2
        ),
        { mode: 0o600 }
      )
      const evidence = process.env.ORCA_CONSUMER_CUTOVER_EVIDENCE_DIR
      if (evidence) {
        await mkdir(evidence, { recursive: true })
        for (const name of ['receipt.json', 'consumer-cutover.png']) {
          await copyFile(join(directory, name), join(evidence, name))
        }
      }
    } finally {
      try {
        await app?.close()
      } finally {
        try {
          await key?.revoke()
        } finally {
          await engine.stop()
        }
      }
    }
  },
  120_000
)
