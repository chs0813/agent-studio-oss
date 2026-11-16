import { copyFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { launchBackgroundBusinessApp } from './studio-organization-business-lifecycle'
import { dismissAcceptanceOnboarding } from './agent-studio-hidden-cdp-acceptance.mjs'
import { prepareApprovalRuntime, poll } from './n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from './n8n-public-api-test-owner.mjs'
import { buildN8nNativeAgentWorkflow } from '../../src/main/workflow-n8n/n8n-native-task-workflow'
import { n8nNativeBridgeCredentialId } from '../../src/main/workflow-n8n/n8n-native-bridge-credential'
import { N8nEngineClient } from '../../src/main/workflow-n8n/n8n-engine-client'
import { addN8nAutomationTrigger } from '../../src/main/workflow-n8n/n8n-automation-trigger'

/** Hidden compiled app → real preload/IPC → original n8n API. No model or native Agent turn. */
it.skipIf(process.env.ORCA_REAL_TEMPLATE_MIGRATION_UI !== '1')(
  'checks and saves a selected historical template from the hidden desktop UI',
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'studio-template-migration-ui-'))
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
      const engineConnectionId = connected.settings?.engineNamespace
      if (!connected.settings || !engineConnectionId || !host.bridgeUrl || !host.connectionId) {
        throw new Error('original_scope_missing')
      }
      const draft = buildN8nNativeAgentWorkflow({
        workflowId: 'pending',
        title: 'Historical template UI fixture',
        prompt: 'Layout and draft save fixture; never execute',
        managedAgentId: 'fixture-not-executed',
        sourceNodeId: 'studio-native-agent',
        engineConnectionId,
        url: host.bridgeUrl,
        auth: {
          kind: 'credential',
          id: n8nNativeBridgeCredentialId(host.connectionId),
          name: 'Agent Studio native bridge'
        }
      })
      const wait = draft.nodes.find((node) => node.name === 'Await native receipt')
      if (!wait) {
        throw new Error('native_wait_missing')
      }
      wait.parameters = { amount: 1, unit: 'seconds' }
      delete draft.settings.saveExecutionProgress
      addN8nAutomationTrigger(
        draft,
        {
          kind: 'credential',
          id: n8nNativeBridgeCredentialId(host.connectionId),
          name: 'Agent Studio native bridge'
        },
        'studio-automation-migration-ui-fixture'
      )
      const workflow = await page.evaluate((input) => window.api.n8nEngine.createWorkflow(input), {
        name: draft.name,
        nodes: draft.nodes,
        connections: draft.connections,
        settings: draft.settings
      })
      await page.locator('[data-workflow-nav-entry]').click()
      await page.locator('[data-left-submenu-entry="n8n"]').click()
      const card = page.locator(`[data-n8n-workflow-id="${workflow.id}"]`)
      await card.getByRole('button', { name: /Template persistence|模板持久等待/ }).click()
      const dialog = page.locator('[data-n8n-template-migration]')
      await dialog.getByRole('button', { name: /Check template|检查模板/ }).click()
      await dialog.getByText('Await native receipt: 1 s → 65 s', { exact: true }).waitFor()
      const hidden = () =>
        app?.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().every((window) => !window.isVisible())
        )
      expect(await hidden()).toBe(true)
      await page.screenshot({ path: join(directory, 'preview.png') })
      await dialog.getByRole('button', { name: /Save migration draft|保存迁移草稿/ }).click()
      await dialog.getByRole('status').waitFor()
      await page.screenshot({ path: join(directory, 'saved.png') })
      await dialog.getByRole('button', { name: /Check template|检查模板/ }).click()
      await dialog.getByRole('button', { name: /Publish checked version|发布已检查版本/ }).click()
      await dialog.getByRole('status').waitFor()
      await dialog
        .getByText(/accepted this version for publication|已接受该版本的发布请求/)
        .waitFor()
      await page.screenshot({ path: join(directory, 'publication-requested.png') })
      expect(await hidden()).toBe(true)
      const client = new N8nEngineClient(engine.baseUrl, key.apiKey)
      const original = await client.getWorkflow(workflow.id)
      const bindingInput = {
        connectionId: connected.settings.connectionId,
        workflowId: workflow.id
      }
      await expect(
        page.evaluate((input) => {
          const reference = window.api.n8nEngine.getAutomationWorkflowRef
          if (!reference) {
            throw new Error('original_automation_reference_missing')
          }
          return reference(input)
        }, bindingInput)
      ).rejects.toThrow('n8n_automation_publication_unverified')
      const partition = await page.evaluate(() =>
        window.api.browser.sessionResolvePartition({ profileId: null })
      )
      if (!partition) {
        throw new Error('original_editor_partition_missing')
      }
      // Sign in only the existing isolated Owner through the existing browser partition.
      // Production code never reads, exports, or supplies these fixture credentials.
      const login = await app.evaluate(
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
      expect(login).toBe(200)
      await poll(async () => {
        const observed = await page.evaluate(
          (input) => window.api.n8nEngine.templateMigrations?.preview(input),
          bindingInput
        )
        return (
          observed?.publication?.status === 'published' &&
          observed.publication.liveVersionId === original.versionId &&
          observed.publication.pendingVersionId === null
        )
      }, 10_000)
      await dialog.getByRole('button', { name: /Check template|检查模板/ }).click()
      await dialog
        .getByText(/confirms this exact version is applied|已确认该确切版本实际应用/)
        .waitFor()
      const reference = await page.evaluate((input) => {
        const reference = window.api.n8nEngine.getAutomationWorkflowRef
        if (!reference) {
          throw new Error('original_automation_reference_missing')
        }
        return reference(input)
      }, bindingInput)
      expect(reference.version).toBe(original.versionId)
      expect(reference.engineConnectionId).toBe(engineConnectionId)
      await page.screenshot({ path: join(directory, 'publication-applied.png') })
      expect(await hidden()).toBe(true)
      expect(original.active).toBe(true)
      expect(original.activeVersionId).toBe(original.versionId)
      expect(
        original.nodes.find((node) => node.name === 'Await native receipt')?.parameters.amount
      ).toBe(65)
      expect(original.settings.saveExecutionProgress).toBe(true)
      expect((await client.listExecutions({ workflowId: workflow.id })).data).toEqual([])
      await writeFile(
        join(directory, 'receipt.json'),
        JSON.stringify(
          {
            workflowId: workflow.id,
            originalDraftVersionId: workflow.versionId,
            savedDraftVersionId: original.versionId,
            active: original.active,
            activeVersionId: original.activeVersionId,
            originalApiDraftWaitSeconds: 65,
            originalExecutionCount: 0,
            allWindowsHidden: true,
            nativeAgentTurns: 0,
            publicationStatusVerifiedByExistingEditorSession: true,
            pendingBindingRejected: true,
            automationRefVersion: reference.version
          },
          null,
          2
        ),
        { mode: 0o600 }
      )
      const evidence = process.env.ORCA_TEMPLATE_MIGRATION_EVIDENCE_DIR
      if (evidence) {
        await mkdir(evidence, { recursive: true })
        for (const name of [
          'receipt.json',
          'preview.png',
          'saved.png',
          'publication-requested.png',
          'publication-applied.png'
        ]) {
          await copyFile(join(directory, name), join(evidence, `ui-${name}`))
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
