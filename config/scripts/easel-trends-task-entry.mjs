import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { poll } from './easel-image-workflow-helpers.mjs'

export async function prepareTrendsTaskFromWorkshop(
  app,
  page,
  agentId,
  directory,
  repoId,
  workspace
) {
  const selection = JSON.parse(readFileSync(join(workspace, 'trends-selection.json'), 'utf8'))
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
    async () => (await frame.locator('#migration-detail').innerText()).includes('新增 New 4'),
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
  await frame.locator('[data-tab="trends"]').click()
  await poll(
    async () => (await frame.locator('#trends-status').innerText()).includes('Done'),
    30_000
  )
  const article = frame
    .locator(`#trends-groups [data-platform="${selection.platform}"] article`)
    .filter({ hasText: selection.title })
    .first()
  await article.getByRole('button', { name: '保存选题 · Save idea', exact: true }).click()
  await poll(async () => (await article.innerText()).includes('已保存'), 30_000)
  await page.screenshot({ path: join(directory, 'native-trends-workshop.png') })
  await article.getByRole('button', { name: '做内容 · Make content', exact: true }).click()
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
  for (const value of [selection.title, selection.sourceUrl, String(selection.fetchedAt)]) {
    assert(draft.text.includes(value))
  }
  const composer = page.locator('[data-composer-scope-key] [contenteditable="true"]')
  await composer.waitFor({ timeout: 30_000 })
  assert((await composer.innerText()).includes(selection.title))
  await page.screenshot({ path: join(directory, 'native-trends-draft.png') })
  return {
    agentId,
    taskPrepared: true,
    nativeComposerAdopted: true,
    actualPublicSource: selection.sourceUrl,
    fetchedAt: selection.fetchedAt
  }
}
