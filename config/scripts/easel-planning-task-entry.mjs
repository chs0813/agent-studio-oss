import assert from 'node:assert/strict'
import { join } from 'node:path'
import { poll } from './easel-image-workflow-helpers.mjs'

/** Import original planning data in the workshop and stage it in the stable role's composer. */
export async function preparePlanningTaskFromWorkshop(
  app,
  page,
  agentId,
  directory,
  repoId,
  workspace
) {
  await page.evaluate(async (id) => {
    const state = window.__store.getState()
    const worktree = state.allWorktrees().find((entry) => entry.repoId === id)
    if (!worktree) {
      throw new Error('Task workspace missing')
    }
    state.setActiveWorktree(worktree.id)
    await window.api.session.patch({ activeWorktreeId: worktree.id })
    state.openProjectExtension('super-factory')
  }, repoId)
  await page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: 'Easel', exact: true }) })
    .getByRole('button', { name: 'Open workshop' })
    .click()
  await page.locator('[data-workshop-agent-selection]').selectOption(agentId)
  const frame = page.frameLocator('iframe[title="Easel"]')
  await frame.locator('body').evaluate(
    () =>
      new Promise((resolve) => {
        if (document.readyState === 'complete') {
          resolve()
        } else {
          window.addEventListener('load', resolve, { once: true })
        }
      })
  )
  await app.evaluate(
    ({ dialog }, source) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] })
    },
    join(workspace, 'legacy-source')
  )
  await frame.locator('[data-tab="migrations"]').click()
  await poll(
    async () => (await frame.locator('#migration-status').innerText()).includes('Done'),
    30_000
  )
  await frame.locator('#migration-choose').click()
  await poll(
    async () => (await frame.locator('#migration-detail').innerText()).includes('新增 New 7'),
    30_000
  )
  await frame.locator('#migration-apply').click()
  await poll(
    async () => (await frame.locator('#migration-detail').innerText()).includes('applied'),
    30_000
  )
  await frame.locator('[data-tab="profiles"]').click()
  await poll(
    async () => (await frame.locator('#profile-status').innerText()).includes('Done'),
    30_000
  )
  await frame.locator('#profile-list').selectOption('migration-brand')
  await frame.locator('#profile-select').click()
  await poll(
    async () => (await frame.locator('#profile-status').innerText()).includes('Done'),
    30_000
  )
  await frame.locator('[data-tab="planning"]').click()
  await poll(
    async () => (await frame.locator('#planning-status').innerText()).includes('Done'),
    30_000
  )
  await frame
    .locator('.planning-row')
    .filter({ hasText: '课程介绍' })
    .getByRole('button', { name: '交给岗位制作 · Prepare role draft', exact: true })
    .click()
  const draft = await poll(
    () =>
      page.evaluate(async (id) => {
        const agent = (await window.api.managedAgents.list()).find((entry) => entry.id === id)
        return agent?.tabId
          ? (window.__store.getState().nativeChatLaunchDraftByTabId[agent.tabId] ?? null)
          : null
      }, agentId),
    30_000
  )
  assert.equal(draft.agent, 'codex')
  for (const value of ['299', '20:00', 'original-planning-idea', '课程活动']) {
    assert(draft.text.includes(value))
  }
  const composer = page.locator('[data-composer-scope-key] [contenteditable="true"]')
  await composer.waitFor({ timeout: 30_000 })
  assert((await composer.innerText()).includes('original-planning-idea'))
  await page.screenshot({ path: join(directory, 'native-planning-draft.png') })
  return {
    agentId,
    originalIdeaId: 'original-planning-idea',
    taskPrepared: true,
    nativeComposerAdopted: true,
    originalImportCount: 7
  }
}
