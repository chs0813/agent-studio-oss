import { join } from 'node:path'

export async function verifyRoomMentionUi(page, directory, roomId) {
  const input = page.locator('textarea')
  await input.fill('@')
  const picker = page.getByRole('listbox', { name: '提及群成员' })
  await picker.waitFor({ state: 'visible' })
  const option = picker.getByRole('option', { name: /@UI acceptance grok/ })
  const agentId = await option.getAttribute('data-value')
  if (agentId !== 'installed-grok-ui-seed') {
    throw new Error('Mention option is not bound to the expected stable Agent ID')
  }
  await page.screenshot({ path: join(directory, 'room-member-mention-picker.png') })
  await option.click()
  await picker.waitFor({ state: 'hidden' })
  if ((await input.inputValue()) !== '@UI acceptance grok ') {
    throw new Error('Selected member mention was not inserted')
  }
  if (await page.getByRole('combobox', { name: /^(Send to Agent|发送给智能体)$/ }).count()) {
    throw new Error('Duplicate recipient control is still visible')
  }
  await input.fill(`${await input.inputValue()}@UI`)
  await picker.getByRole('option', { name: /@UI acceptance codex/ }).click()
  if (!(await input.inputValue()).includes('@UI acceptance codex')) {
    throw new Error('Second member mention was not inserted')
  }
  await page.screenshot({ path: join(directory, 'room-multiple-members-selected.png') })
  await input.fill('@所有')
  await picker.getByRole('option', { name: /@所有人/ }).click()
  if (!(await input.inputValue()).includes('@所有人')) {
    throw new Error('Everyone mention was not inserted')
  }
  await page.screenshot({ path: join(directory, 'room-member-mention-selected.png') })

  await input.fill('> @UI')
  if (await picker.isVisible()) {
    throw new Error('Quoted names unexpectedly opened the member picker')
  }
  const note = `Unaddressed mention removal note ${Date.now()}`
  await input.fill(note)
  await page.getByRole('button', { name: /^(Send|发送)$/ }).click()
  await page
    .locator('[data-room-v2-timeline]')
    .getByText(note, { exact: true })
    .waitFor({ state: 'visible' })
  const events = await page.evaluate(
    async (id) =>
      (await window.api.roomV2.listEvents({ roomId: id, afterSequence: 0, limit: 100 })).events,
    roomId
  )
  const saved = events.filter((event) => event.body === note)
  if (saved.length !== 1 || saved[0].subjectAgentId || saved[0].targetAgentIds) {
    throw new Error('Mention removal did not persist exactly one unaddressed Room note')
  }
  return {
    fixtureParticipants: true,
    selectedAgentId: agentId,
    pickerTransient: true,
    multipleAndEveryoneSelected: true,
    duplicateRecipientControlRemoved: true,
    quotedContentNotSuggested: true,
    removedMentionTargetCleared: true,
    unaddressedNotePersisted: true,
    actualMentionDispatchTested: false,
    providerTurnsRun: 0
  }
}
