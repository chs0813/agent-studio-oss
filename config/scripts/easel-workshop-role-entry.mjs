import assert from 'node:assert/strict'
import { join } from 'node:path'
import { poll } from './easel-image-workflow-helpers.mjs'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../src/shared/constants.ts'

export async function openRoleAgentFromWorkshop(page, agentId, directory) {
  const scope = await page.evaluate(
    async (id) => ({
      agent: (await window.api.managedAgents.list()).find((entry) => entry.id === id),
      workspaceId: window.__store.getState().activeWorktreeId
    }),
    agentId
  )
  assert(scope.agent, 'Existing test Agent is not registered')
  assert(
    scope.agent.workspaceId === scope.workspaceId ||
      scope.agent.workspaceId === FLOATING_TERMINAL_WORKTREE_ID,
    'Test Agent belongs to another project'
  )
  await page.evaluate(async () => {
    const settings = await window.api.settings.set({ uiLanguage: 'en', pluginSystemEnabled: true })
    window.__store.setState({ settings })
  })
  const plugin = await poll(async () => {
    const entry = await page.evaluate(async () =>
      (await window.api.plugins.list()).find((item) => item.pluginKey === 'agent-studio.easel')
    )
    return entry?.consentFingerprint ? entry : null
  }, 30_000)
  if (plugin.status === 'pending' || plugin.needsReconsent) {
    await page.evaluate(async ({ pluginKey, consentFingerprint }) => {
      await window.api.plugins.consent({
        pluginKey,
        reviewedFingerprint: consentFingerprint,
        decision: 'approve'
      })
    }, plugin)
  }
  await page.evaluate(() => window.__store.getState().openProjectExtension('super-factory'))
  await page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: 'Easel', exact: true }) })
    .getByRole('button', { name: 'Open workshop' })
    .click()
  const selection = page.locator('[data-workshop-agent-selection]')
  await selection.selectOption(agentId)
  assert.equal(await selection.inputValue(), agentId)
  await page.screenshot({ path: join(directory, 'workshop-role-agent.png') })
  await page.locator('[data-workshop-open-agent]').click()
}
