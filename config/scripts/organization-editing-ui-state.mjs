import { profileDirectoryDefinition } from './managed-agent-profile-ui-acceptance.mjs'

export const org3ProjectId = 'org1-business-project'
export const org3CodexId = 'installed-codex-ui-seed'
export const org3GrokId = 'installed-grok-ui-seed'
export async function readOrganizationState(page) {
  const state = await page.evaluate(async () => ({
    snapshot: await window.api.managedAgents.getDirectory(),
    agents: await window.api.managedAgents.list()
  }))
  return { ...state, snapshot: profileDirectoryDefinition(state.snapshot) }
}
export async function waitForOrganizationView(page, assertion, value) {
  await page.waitForFunction(assertion, value)
}
export async function moveOrganizationAgent(page, agentId, dx, dy) {
  const card = page.locator(`[data-organization-agent="${agentId}"]`)
  const handle = card.locator('[data-organization-drag-handle]')
  await handle.waitFor({ state: 'visible' })
  const before = await card.locator('..').getAttribute('style')
  const box = await handle.boundingBox()
  if (!box) {
    throw new Error('Layout drag handle not visible')
  }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 12 })
  await page.mouse.up()
  await page.waitForFunction(
    ({ agentId, before }) => {
      const card = document.querySelector(`[data-organization-agent="${agentId}"]`)
      return card?.parentElement?.getAttribute('style') !== before
    },
    { agentId, before }
  )
  return { before, after: await card.locator('..').getAttribute('style') }
}
export async function addOrganizationRelation(page, source, target, kind) {
  const dialog = page.locator('[data-organization-relations-dialog]')
  await dialog.waitFor({ state: 'visible' })
  await dialog.locator('[data-organization-relation-source]').selectOption(source)
  await dialog.locator('[data-organization-relation-target]').selectOption(target)
  await dialog.locator('[data-organization-relation-kind]').selectOption(kind)
  await dialog.locator('[data-organization-relation-add]').click()
}
