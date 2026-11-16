import { join } from 'node:path'

export async function verifyManagedAgentNameUi(page, directory) {
  await page
    .getByText(/^(Agent chats|智能体会话|会话)$/)
    .first()
    .click()
  await page.locator('[data-create-managed-agent]').click()
  const dialog = page.locator('[data-create-managed-agent-dialog]')
  await dialog.locator('[data-create-agent-name]').fill(' UI acceptance grok ')
  await dialog.locator('[data-create-agent-submit]').click()
  await page
    .getByText('通讯录中已存在同名智能体，请换一个名称（不同系统和项目也不能重名）', {
      exact: true
    })
    .waitFor({ state: 'visible' })
  if ((await dialog.locator('[data-create-agent-name]').inputValue()) !== ' UI acceptance grok ') {
    throw new Error('Rejected name input was lost')
  }
  await page.screenshot({ path: join(directory, 'managed-agent-name-conflict.png') })
  await dialog.getByRole('button', { name: /^(Cancel|取消)$/ }).click()
  await page
    .getByText('通讯录中已存在同名智能体，请换一个名称（不同系统和项目也不能重名）', {
      exact: true
    })
    .waitFor({ state: 'hidden' })
  const navigationOrder = await page
    .locator('[data-project-extension]')
    .evaluateAll((entries) => entries.map((entry) => entry.getAttribute('data-project-extension')))
  if (
    JSON.stringify(navigationOrder) !==
    JSON.stringify(['agent-chats', 'rooms', 'agent-directory', 'super-factory'])
  ) {
    throw new Error('Conversation, Room and directory navigation order differs')
  }
  await page.locator('[data-project-extension="agent-directory"]').click()
  await page.getByRole('heading', { name: '组织架构', exact: true }).waitFor({ state: 'visible' })
  await page.getByRole('heading', { name: '通讯录', exact: true }).waitFor({ state: 'visible' })
  await page.locator('[data-directory-agent="installed-codex-ui-seed"]').click()
  if (
    (await page.locator('[data-room-v2-timeline]').isVisible()) ||
    (await page.locator('[data-agent-session-pane]').isVisible())
  ) {
    throw new Error('Directory contains Room or private conversation UI')
  }
  const nameInput = page.getByRole('textbox', { name: '智能体名称', exact: true })
  await nameInput.fill('UI acceptance grok')
  await page.getByRole('button', { name: '保存名称', exact: true }).click()
  await page
    .locator('[data-agent-directory]')
    .getByRole('alert')
    .filter({ hasText: '同名' })
    .waitFor({ state: 'visible' })
  if ((await nameInput.inputValue()) !== 'UI acceptance grok') {
    throw new Error('Rejected rename lost user input')
  }
  await nameInput.fill('UI renamed Codex')
  await page.getByRole('button', { name: '保存名称', exact: true }).click()
  await page
    .locator('[data-agent-directory-identity]')
    .getByRole('heading', { name: 'UI renamed Codex' })
    .waitFor({ state: 'visible' })
  await page.screenshot({ path: join(directory, 'directory-name-saved.png') })
  await page.setViewportSize({ width: 900, height: 700 })
  const bounds = await page.locator('#directory-agent-name').boundingBox()
  if (!bounds || bounds.x + bounds.width > 900 || bounds.y + bounds.height > 700) {
    throw new Error('Directory rename action is outside the narrow viewport')
  }
  await page.screenshot({ path: join(directory, 'organization-narrow.png') })
  const result = await page.evaluate(async () => {
    const api = window.api.managedAgents
    const original = (await api.list()).find((agent) => agent.id === 'installed-codex-ui-seed')
    if (!original) {
      throw new Error('Missing isolated fixture identity')
    }
    if (
      original.displayName !== 'UI renamed Codex' ||
      original.providerSession.id !== 'ui-fixture-codex-session'
    ) {
      throw new Error('UI rename did not preserve native identity')
    }
    const outcomes = await Promise.allSettled(
      ['a', 'b'].map((suffix) =>
        api.upsert({
          ...original,
          id: `name-race-${suffix}`,
          displayName: 'UI 唯一名称',
          providerSession: undefined
        })
      )
    )
    if (outcomes.filter((entry) => entry.status === 'fulfilled').length !== 1) {
      throw new Error('Concurrent main IPC writes did not have exactly one winner')
    }
    if (
      !outcomes
        .find((entry) => entry.status === 'rejected')
        ?.reason.message.includes('managed_agent_name_conflict')
    ) {
      throw new Error('Concurrent duplicate rejection is not explicit')
    }
    return {
      originalId: original.id,
      providerSession: original.providerSession,
      renamed: original.displayName
    }
  })
  return {
    ...result,
    navigationOrder,
    directoryIsolated: true,
    renameViaUi: true,
    duplicateUiRejected: true,
    inputPreserved: true,
    ipcSingleWinner: true
  }
}

export async function verifyManagedAgentNameRestart(page, expected) {
  const entries = await page.evaluate(() => window.api.managedAgents.list())
  const restored = entries.find((entry) => entry.id === expected.originalId)
  if (
    restored?.displayName !== expected.renamed ||
    JSON.stringify(restored.providerSession) !== JSON.stringify(expected.providerSession)
  ) {
    throw new Error('Rename or stable provider identity did not survive app restart')
  }
  if (entries.filter((entry) => entry.displayName === 'UI 唯一名称').length !== 1) {
    throw new Error('Concurrent uniqueness did not survive app restart')
  }
  return { ...expected, restartPersisted: true, providerTurnsRun: 0 }
}
