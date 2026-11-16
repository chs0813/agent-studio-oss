import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { poll } from './easel-image-workflow-helpers.mjs'
import { polishInput } from './easel-polish-workflow-scenario.mjs'
import { prepareCreatorProfile } from './easel-creator-profile-entry.mjs'

/** Reuse the registered Agent and exercise preparation into the actual native composer. */
export async function prepareSkillTaskFromWorkshop(page, agentId, directory, repoId, options = {}) {
  const name = options.name ?? 'text-polisher'
  const input = options.input ?? polishInput
  const reference = options.reference ?? 'references/zh-ai-markers.md'
  // Opening the independent Agent switches to its global chat; reselect the task workspace.
  await page.evaluate(async (id) => {
    const state = window.__store.getState()
    const workspace = state.allWorktrees().find((entry) => entry.repoId === id)
    if (!workspace) {
      throw new Error('Task workspace missing')
    }
    state.setActiveWorktree(workspace.id)
    await window.api.session.patch({ activeWorktreeId: workspace.id })
  }, repoId)
  await page.evaluate(() => window.__store.getState().openProjectExtension('super-factory'))
  await page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: 'Easel', exact: true }) })
    .getByRole('button', { name: 'Open workshop' })
    .click()
  await page.locator('[data-workshop-agent-selection]').selectOption(agentId)
  const frame = page.frameLocator('iframe[title="Easel"]')
  if (options.profile) {
    await prepareCreatorProfile(frame, options.profile)
  }
  await frame.locator('[data-tab="skills"]').click()
  await poll(
    async () => (await frame.locator('#skill-status').innerText()).includes('Done'),
    30_000
  )
  await frame.locator('#skill-query').fill(name)
  await frame.locator('#skill-refresh').click()
  await poll(
    async () => (await frame.locator('#skill-status').innerText()).includes('Done'),
    30_000
  )
  await frame.locator('#skill-list').selectOption(name)
  await poll(
    async () =>
      (await frame.locator('#skill-list').inputValue()) === name &&
      (await frame.locator('#skill-task').isVisible()),
    30_000
  )
  await frame.locator('#skill-input').fill(input)
  await page.screenshot({ path: join(directory, 'workshop-skill-input.png') })
  await frame.locator('#skill-prepare').click()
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
  assert(draft.text.includes(input))
  assert(draft.text.includes(reference))
  if (options.savePreparedTask) {
    writeFileSync(join(directory, 'workspace/prepared-skill-task.md'), draft.text)
  }
  const composer = page.locator('[data-composer-scope-key] [contenteditable="true"]')
  await composer.waitFor({ timeout: 30_000 })
  // Tiptap paragraphs add blank lines in innerText; the actual draft preserves its text.
  const normalizedBreaks = (text) => text.replace(/\r\n?/g, '\n').replace(/\n{2,}/g, '\n')
  const composerText = await poll(async () => {
    const text = await composer.innerText()
    return normalizedBreaks(text).includes(normalizedBreaks(input)) ? text : null
  }, 30_000)
  await page.screenshot({ path: join(directory, 'native-skill-draft.png') })
  return {
    agentId,
    taskPrepared: true,
    originalInput: input,
    nativeComposerAdopted: true,
    nativeComposerExactInputMatch: composerText.includes(input),
    name
  }
}
