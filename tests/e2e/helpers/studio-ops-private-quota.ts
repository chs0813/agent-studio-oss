import { rmSync, writeFileSync } from 'node:fs'
import type { ElectronApplication, Page } from '@stablyai/playwright-test'
import { expect } from './orca-app'

export async function verifyPrivateQuotaRecovery({
  page,
  electronApp,
  cwd,
  sessionId,
  transcriptPath,
  releaseFile,
  capture
}: {
  page: Page
  electronApp: ElectronApplication
  cwd: string
  sessionId: string
  transcriptPath: string
  releaseFile: string
  capture: (name: string) => Promise<void>
}): Promise<void> {
  rmSync(releaseFile)
  await electronApp.evaluate(() => {
    process.env.STUDIO_QUOTA_USED = '100'
  })
  const options = { cwd, managedAgentId: 'e2e-studio-quota-claude', transcriptPath }
  await page.evaluate(
    async ({ sessionId, options }) => {
      await window.__store?.getState().updateSettingsOrThrow({
        studioRuntimeParameters: { quotaRecoveryMode: 'manual', quotaProbeSeconds: 15 }
      })
      const result = await window.api.nativeChat.send(
        'claude',
        sessionId,
        'STUDIO_QUOTA_PRIVATE_FIRST',
        { ...options, clientRequestId: 'private-first' }
      )
      if (!result.ok) {
        throw new Error(result.error)
      }
    },
    { sessionId, options }
  )
  const snapshot = () =>
    page.evaluate(
      ({ sessionId, options }) => window.api.nativeChat.getQueue('claude', sessionId, options),
      { sessionId, options }
    )
  await expect
    .poll(
      async () =>
        (await snapshot()).items.find((item) => item.text === 'STUDIO_QUOTA_PRIVATE_FIRST')?.status
    )
    .toBe('failed')
  const first = (await snapshot()).items.find((item) => item.text === 'STUDIO_QUOTA_PRIVATE_FIRST')
  expect(first?.failureKind).toBe('not_sent')
  expect((await snapshot()).blockedReason).toBe('quota_exhausted')
  await page.evaluate(
    async ({ sessionId, options }) => {
      const result = await window.api.nativeChat.send(
        'claude',
        sessionId,
        'STUDIO_QUOTA_PRIVATE_NEXT',
        { ...options, clientRequestId: 'private-next' }
      )
      if (!result.ok) {
        throw new Error(result.error)
      }
      const store = window.__store?.getState()
      if (!store) {
        throw new Error('fixture_store_missing')
      }
      store.setAgentChatSession({
        id: `agent-chat:claude:${sessionId}`,
        ptyId: null,
        worktreeId: 'global-floating-terminal',
        title: 'Quota Test Claude',
        customTitle: 'Quota Test Claude',
        color: null,
        viewMode: 'chat',
        sortOrder: 0,
        createdAt: 0,
        launchAgent: 'claude',
        initialProviderSession: {
          key: 'session_id',
          id: sessionId,
          transcriptPath: options.transcriptPath
        },
        managedAgentId: options.managedAgentId,
        startupCwd: options.cwd
      })
      store.openProjectExtension('agent-chats')
    },
    { sessionId, options }
  )
  const block = page.locator('[data-native-chat-queue-block="quota_exhausted"]')
  await expect(block).toBeVisible()
  await expect(page.getByText(/Not sent · it did not reach the agent/)).toHaveCount(0)
  await block.getByRole('button', { name: /^(Review paused messages|查看待恢复消息)$/ }).click()
  await expect(block.getByText(/STUDIO_QUOTA_PRIVATE_FIRST/)).toBeVisible()
  await expect(block.getByText(/STUDIO_QUOTA_PRIVATE_NEXT/)).toBeVisible()
  await capture('quota-private-preview')
  writeFileSync(releaseFile, 'recover')
  await electronApp.evaluate(() => {
    process.env.STUDIO_QUOTA_USED = '25'
  })
  await block.getByRole('button', { name: /^(Check quota and continue|检查额度并继续)$/ }).click()
  await expect
    .poll(
      async () => (await snapshot()).items.find((item) => item.retryOfItemId === first?.id)?.status,
      { timeout: 30_000 }
    )
    .toBe('completed')
  await expect
    .poll(
      async () =>
        (await snapshot()).items.find((item) => item.text === 'STUDIO_QUOTA_PRIVATE_NEXT')?.status,
      { timeout: 30_000 }
    )
    .toBe('completed')
  expect((await snapshot()).items.filter((item) => item.retryOfItemId === first?.id)).toHaveLength(
    1
  )
  await expect(block).toHaveCount(0)
  await capture('quota-private-recovered')
  await page.evaluate(() => {
    const store = window.__store?.getState()
    store?.openSettingsPage()
    store?.openSettingsTarget({
      pane: 'agents',
      repoId: null,
      sectionId: 'studio-runtime-parameters'
    })
  })
  await expect(page.locator('#studio-unknown-minutes')).toBeVisible()
  await page.locator('#studio-unknown-minutes').fill('5')
  await page.locator('#studio-quota-mode').click()
  await page.getByRole('option', { name: /automatic|自动继续/i }).click()
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await window.api.settings.get()).studioRuntimeParameters?.quotaRecoveryMode
      )
    )
    .toBe('automatic')
  await capture('runtime-parameters')
  await page.locator('#studio-quota-frequency').fill('30')
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await window.api.settings.get()).studioRuntimeParameters?.quotaProbeSeconds
      )
    )
    .toBe(30)
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await window.api.settings.get()).studioRuntimeParameters?.unknownMinutes
      )
    )
    .toBe(5)
  await capture('quota-frequency')
}
