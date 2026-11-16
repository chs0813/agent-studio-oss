import { join } from 'node:path'
export async function verifyHistoryChatSurface({
  page,
  fail,
  selectedAgentId,
  chatRoot,
  shots,
  centralStatus,
  selectedTitle
}) {
  if (process.env.EXPECT_CHAT_SURFACE === '1') {
    const header = page.locator('[data-agent-chat-header]:visible')
    await header.waitFor({ state: 'visible', timeout: 20_000 })
    const headerTitle = (await header.locator('h1').textContent())?.trim()
    if (!headerTitle) {
      fail('Central chat header did not expose the selected conversation title')
    }
    const selectedBindingCount = await page
      .locator('[data-agent-instance]')
      .evaluateAll(
        (nodes, agentId) =>
          nodes.filter(
            (node) =>
              node.getAttribute('data-agent-instance') === agentId &&
              node.getAttribute('data-selected') === 'true' &&
              node.getAttribute('aria-current') === 'true'
          ).length,
        selectedAgentId
      )
    if (selectedBindingCount !== 1) {
      fail('Central conversation lost its selected long-lived Agent binding')
    }
    const headerBox = await header.boundingBox()
    const chatBox = await chatRoot.boundingBox()
    if (!headerBox || !chatBox || headerBox.y + headerBox.height > chatBox.y + 1) {
      fail('Central chat header did not remain above the conversation body')
    }
    if (await page.locator('.pane-title-bar:visible').count()) {
      fail('Chat mode still exposes a terminal pane title toolbar')
    }
    if (await page.locator('[data-tab-group-strip-id]:visible').count()) {
      fail('Chat mode still exposes the workspace tab strip')
    }
    const detailToggles = chatRoot.locator(
      '[data-native-chat-turn-details], [data-native-chat-turn-status="settled"][aria-expanded]'
    )
    const detailToggleCount = await detailToggles.count()
    for (let index = 0; index < detailToggleCount; index += 1) {
      if ((await detailToggles.nth(index).getAttribute('aria-expanded')) !== 'false') {
        fail('Historical execution details were expanded by default')
      }
    }
    if (process.env.EXPECT_COLLAPSED_TURN_DETAILS === '1' && detailToggleCount === 0) {
      fail('Expected historical execution details were not available')
    }
    if (detailToggleCount > 0) {
      const transcriptBeforeToggle = await chatRoot.locator('[data-native-chat-window]').innerText()
      const toggle = detailToggles.first()
      await toggle.click()
      await toggle.waitFor({ state: 'visible' })
      if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
        fail('Historical execution details did not expand')
      }
      await page.screenshot({ path: join(shots, 'session-history-details-expanded.png') })
      await toggle.click()
      await page.waitForFunction(
        (element) => element.getAttribute('aria-expanded') === 'false',
        await toggle.elementHandle(),
        { timeout: 5_000 }
      )
      const transcriptAfterToggle = await chatRoot.locator('[data-native-chat-window]').innerText()
      if (transcriptAfterToggle.replace(/\s/g, '') !== transcriptBeforeToggle.replace(/\s/g, '')) {
        fail('Collapsing execution details changed the final conversation transcript')
      }
      centralStatus.turnDetailsToggleRoundTrip = true
      centralStatus.finalTranscriptRetained = true
    }
    centralStatus.chatHeaderTitle = headerTitle
    centralStatus.selectedAgentId = selectedAgentId
    centralStatus.selectedAgentName = selectedTitle
    centralStatus.agentSelectionBound = true
    centralStatus.conversationTitleNonempty = true
    centralStatus.chatHeaderAboveTranscript = true
    centralStatus.terminalToolbarHidden = true
    centralStatus.workspaceTabStripHidden = true
    centralStatus.collapsedTurnDetailCount = detailToggleCount
  }
}
