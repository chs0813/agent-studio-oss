import type { Page } from '@stablyai/playwright-test'
import { expect } from './orca-app'

export async function verifyPrivateCompact({
  page,
  cwd,
  sessionId,
  transcriptPath,
  capture
}: {
  page: Page
  cwd: string
  sessionId: string
  transcriptPath: string
  capture: (name: string) => Promise<void>
}): Promise<void> {
  const options = { cwd, managedAgentId: 'e2e-studio-quota-claude', transcriptPath }
  await page.evaluate(
    async ({ sessionId, options }) => {
      window.__store?.getState().openProjectExtension('agent-chats')
      for (const [id, text] of [
        ['compact', '/compact'],
        ['after-compact', 'STUDIO_QUOTA_AFTER_COMPACT']
      ]) {
        const result = await window.api.nativeChat.send('claude', sessionId, text, {
          ...options,
          clientRequestId: id
        })
        if (!result.ok) {
          throw new Error(result.error)
        }
      }
    },
    { sessionId, options }
  )
  await expect
    .poll(
      () =>
        page.evaluate(
          async ({ sessionId, options }) =>
            (await window.api.nativeChat.getQueue('claude', sessionId, options)).items
              .filter(
                (item) => item.text === '/compact' || item.text === 'STUDIO_QUOTA_AFTER_COMPACT'
              )
              .map((item) => item.status),
          { sessionId, options }
        ),
      { timeout: 30_000 }
    )
    .toEqual(['completed', 'completed'])
  await expect(page.locator('[data-native-chat-queue-block]')).toHaveCount(0)
  await expect(page.getByText('STUDIO_QUOTA_AFTER_COMPACT_REPLY', { exact: true })).toHaveCount(1)
  await capture('compact-completed')
}
