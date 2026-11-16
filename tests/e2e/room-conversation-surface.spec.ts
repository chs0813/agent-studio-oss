/**
 * Visual acceptance for the Room conversation surface.
 *
 * Why the timeline page is a fixture rather than grown through the UI: the main
 * process exposes no operator-facing API that authors a message *as an Agent*, so
 * the Agent half of a conversation is only reachable by running a real Agent
 * session. This spec patches the `roomV2:listEvents` handler to return a fixture
 * page — the same technique `helpers/git-status-retry-barrier.ts` uses for
 * `git:status` — so the real renderer, the real stylesheet and the real fonts are
 * exercised against events the surface has to lay out.
 *
 * `roomV2:markRead` is patched alongside it because the fixture moves the room's
 * highest sequence past what the database holds, and the real handler refuses a
 * marker that runs ahead of it. Leaving it unpatched would paint an error banner
 * into the screenshot and hide the thing this spec exists to look at.
 *
 * The member states are seeded through the public store action
 * `setAgentStatus`, which is what a real agent hook drives, so the status path
 * under test is the production one.
 */
import {
  structuredAgentSessionPaneKey,
  structuredAgentSessionTabId
} from '../../src/shared/structured-agent-session-projection'
import { expect, test } from './helpers/orca-app'

const HERMES = {
  id: 'e2e-room-hermes',
  displayName: 'Hermes 助手',
  sessionId: 'e2e-room-hermes-session'
}
const GROK = { id: 'e2e-room-grok', displayName: 'Grok Auto', sessionId: 'e2e-room-grok-session' }

function isoAt(dayOffset: number, hour: number, minute: number): string {
  const at = new Date()
  at.setDate(at.getDate() + dayOffset)
  at.setHours(hour, minute, 0, 0)
  return at.toISOString()
}

/** A conversation with a two-message operator turn, a two-message Agent turn, a
 *  membership notice, and an Agent reply on the following day. */
function fixtureEvents(roomId: string) {
  const base = {
    schemaVersion: 2 as const,
    roomId,
    correlationId: 'e2e-room-surface',
    idempotencyKey: 'e2e-room-surface'
  }
  const operator = { kind: 'operator' as const, id: 'studio:local-user' }
  return [
    {
      ...base,
      id: 'e2e-surface-1',
      type: 'message' as const,
      actor: operator,
      body: '拆分一下：Hermes 负责 API，Grok 负责界面。',
      sequence: 1,
      createdAt: isoAt(-1, 11, 0)
    },
    {
      ...base,
      id: 'e2e-surface-2',
      type: 'message' as const,
      actor: operator,
      body: '做完各自回这里报到。',
      sequence: 2,
      createdAt: isoAt(-1, 11, 1)
    },
    {
      ...base,
      id: 'e2e-surface-3',
      type: 'message' as const,
      actor: { kind: 'agent' as const, id: HERMES.id },
      body: '收到，先定接口契约。',
      sequence: 3,
      createdAt: isoAt(-1, 11, 4)
    },
    {
      ...base,
      id: 'e2e-surface-4',
      type: 'message' as const,
      actor: { kind: 'agent' as const, id: HERMES.id },
      body: '两个端点的返回结构有变化，稍后附 diff。',
      sequence: 4,
      createdAt: isoAt(-1, 11, 5)
    },
    {
      ...base,
      id: 'e2e-surface-5',
      type: 'member_added' as const,
      actor: operator,
      subjectAgentId: GROK.id,
      sequence: 5,
      createdAt: isoAt(-1, 11, 6)
    },
    {
      ...base,
      id: 'e2e-surface-6',
      type: 'message' as const,
      actor: { kind: 'agent' as const, id: GROK.id },
      body: '界面部分做完了，等你那边的字段确认。',
      sequence: 6,
      createdAt: isoAt(0, 9, 12)
    }
  ]
}

test('lays out the Room conversation as a chat and shows member state @studio', async ({
  sharedPage: page,
  electronApp
}, testInfo) => {
  test.setTimeout(180_000)

  await page.evaluate(
    async (agents) => {
      for (const agent of agents) {
        await window.api.managedAgents.upsert({
          id: agent.id,
          system: 'codex',
          displayName: agent.displayName,
          workspaceId: 'e2e-room-surface-workspace',
          workspacePath: null,
          providerSession: { key: 'session_id', id: agent.sessionId },
          createdAt: '2026-08-29T12:00:00.000+08:00',
          lastOpenedAt: '2026-08-29T12:00:00.000+08:00',
          tabId: 'e2e-room-surface-tab'
        })
      }
    },
    [HERMES, GROK]
  )

  // Why `openProjectExtension` rather than `setActiveView`: Room is a project
  // extension, and only this action sets both the extension route and the view
  // that hosts it. Setting the view alone leaves the workspace mounted.
  await page.evaluate(() => window.__store?.getState().openProjectExtension('rooms'))

  // The collection names itself and carries its own create action. The extension used to render a
  // band above both columns, with a second title stacked under it inside the collection column; the
  // band is gone, and this is where its two jobs live now.
  const listHeader = page.locator('[data-room-list-pane] header')
  await expect(listHeader).toBeVisible()
  await expect(listHeader.locator('[data-room-create-entry]')).toBeVisible()
  await listHeader.locator('[data-room-create-entry]').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(/^(Room name|Room 名称)$/).fill('Room UI Check')
  await dialog.getByRole('checkbox').first().check()
  await dialog.getByRole('button', { name: /^(Create Room|创建 Room)$/ }).click()

  // The desktop shell portals the room's details into the right sidebar, so the
  // room title is on screen twice. Scope to the pane that owns the conversation.
  const detail = page.locator('[data-room-detail-pane]')
  await expect(detail.getByRole('heading', { name: 'Room UI Check' })).toBeVisible()

  const roomId = await page.evaluate(async () => {
    const rooms = await window.api.roomV2.listRooms({})
    return rooms.find(({ room }) => room.title === 'Room UI Check')!.room.id
  })

  // The second member joins through the public API so the timeline carries two
  // distinct Agent identities without driving the member picker. This runs before
  // the handler is patched so the membership notice it emits is a real event that
  // the fixture then overwrites, rather than a stray write into the fixture page.
  await page.evaluate(
    async ({ roomId, agentId }) => {
      await window.api.roomV2.setMember({
        roomId,
        agentId,
        present: true,
        idempotencyKey: 'e2e-room-surface-member'
      })
    },
    { roomId, agentId: GROK.id }
  )

  // Hermes is working, Grok needs attention. Both are seeded exactly as an agent
  // hook would file them, under the host's own pane-key pairing.
  await page.evaluate(
    (agents) => {
      const store = window.__store
      if (!store) {
        throw new Error('window.__store is unavailable')
      }
      for (const agent of agents) {
        store
          .getState()
          .setAgentStatus(
            agent.paneKey,
            { state: agent.state, prompt: 'e2e room surface probe', agentType: 'codex' },
            'Codex',
            undefined,
            undefined,
            { providerSession: { key: 'session_id', id: agent.sessionId } }
          )
      }
    },
    [
      {
        ...HERMES,
        state: 'working' as const,
        paneKey: structuredAgentSessionPaneKey(
          structuredAgentSessionTabId(HERMES.sessionId),
          HERMES.sessionId
        )
      },
      {
        ...GROK,
        state: 'blocked' as const,
        paneKey: structuredAgentSessionPaneKey(
          structuredAgentSessionTabId(GROK.sessionId),
          GROK.sessionId
        )
      }
    ]
  )

  await electronApp.evaluate(({ ipcMain }, events) => {
    // Why remove-then-handle rather than writing into `ipcMain._invokeHandlers`: this replaces the
    // handler outright, so it needs no access to the original and no private field to reach it.
    const roomIdOf = (input: unknown): string | undefined =>
      typeof input === 'object' &&
      input !== null &&
      'roomId' in input &&
      typeof input.roomId === 'string'
        ? input.roomId
        : undefined
    ipcMain.removeHandler('roomV2:listEvents')
    ipcMain.handle('roomV2:listEvents', (_event, input: unknown) => {
      const roomId = roomIdOf(input)
      // The cache rejects an event filed under another room, so the fixture page is re-addressed to
      // whichever room the renderer is reading.
      return {
        events: events.map((event) => ({ ...event, roomId: roomId ?? event.roomId })),
        nextAfterSequence: null
      }
    })
    ipcMain.removeHandler('roomV2:markRead')
    ipcMain.handle('roomV2:markRead', () => undefined)
  }, fixtureEvents(roomId))

  // Reload the timeline so the renderer reads the patched page. The room is
  // already selected, so refreshing is the only navigation this needs.
  await page.getByRole('button', { name: /^(Refresh Room|刷新 Room)$/ }).click()

  // Two days, one operator turn of two messages, one Agent turn of two messages,
  // one membership notice, one Agent reply.
  await expect(page.locator('[data-room-date-separator]')).toHaveCount(2)
  await expect(page.locator('[data-room-message-group]')).toHaveCount(3)
  await expect(page.locator('[data-room-system-event]')).toHaveCount(1)
  await expect(page.getByText('收到，先定接口契约。')).toBeVisible()

  // Member state: Hermes is working, Grok needs attention, and nobody else carries one. It lives in
  // the details pane, which the desktop shell portals into the right sidebar, so this opens that
  // sidebar rather than looking for the state inside the conversation pane.
  await page.evaluate(() => window.__store?.getState().setRightSidebarOpen(true))
  const memberStatus = page.locator('[data-room-member-status-section]')
  await expect(memberStatus).toBeVisible()
  await expect(memberStatus.locator(`[data-room-member-status="${HERMES.id}"]`)).toContainText(
    /Working|正在工作/
  )
  await expect(memberStatus.locator(`[data-room-member-status="${GROK.id}"]`)).toContainText(
    /Needs attention|需要处理/
  )
  // The counts the header used to carry are still one glance away, on the section's summary.
  await expect(memberStatus.locator('summary')).toContainText(/1 (working|位正在工作)/)
  await expect(memberStatus.locator('summary')).toContainText(/1 (need attention|位需要处理)/)

  await page.screenshot({ path: testInfo.outputPath('room-conversation-timeline.png') })

  // The composer states how many members a send would wake.
  await page.getByLabel(/^(Room message|Room 消息)$/).fill('@Her')
  await page.getByRole('option', { name: /@Hermes/ }).click()
  await expect(page.locator('[data-room-send]')).toHaveText('1')

  await page.screenshot({ path: testInfo.outputPath('room-composer-addresses-one-member.png') })

  // The attachment slot is placed before its behaviour exists, so the two things that make that
  // honest are asserted rather than left to the screenshot: that it is announced as unavailable,
  // and that it stays reachable so the reason on it can actually be read. A native `disabled`
  // would satisfy the first and break the second.
  //
  // Why the attribute rather than `not.toBeDisabled()`: Playwright counts `aria-disabled` as
  // disabled too, so that matcher would contradict the line above it.
  const attachEntry = page.locator('[data-room-attach]')
  await expect(attachEntry).toBeVisible()
  await expect(attachEntry).toHaveAttribute('aria-disabled', 'true')
  await expect(attachEntry).not.toHaveAttribute('disabled', '')
  await attachEntry.focus()
  await expect(attachEntry).toBeFocused()
  // The reason has to be readable and not only announced: the tooltip is the one place the
  // unconnected state is written out for a sighted reader, and it is why the control is shown
  // rather than hidden. It is matched by name because the sidebar keeps a tooltip of its own
  // mounted at all times, so the bare role query is ambiguous.
  await expect(page.getByRole('tooltip', { name: /尚未接入|not connected/ })).toBeVisible()
  // `animations: 'disabled'` fast-forwards the label's fade-in, so the shot shows the label rather
  // than a frame of it. A half-faded tooltip reads as a rendering fault to anyone reviewing it.
  await page.screenshot({
    path: testInfo.outputPath('room-composer-attachment-slot.png'),
    animations: 'disabled'
  })
  // Hand focus back before the layout step, so the tooltip this opened does not travel into it.
  await page.evaluate(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement) {
      active.blur()
    }
  })

  // Why this width: it is just past the breakpoint where the Room list and the conversation sit
  // side by side, which is the narrowest window in which the two column headers still share a row
  // with each other. If the way back, the details entry and the Room's actions do not fit anywhere,
  // they do not fit here.
  //
  // The details pane is closed first because it is not part of this measurement: the conversation
  // pane is `min-w-0 flex-1`, so a reader who leaves three columns open on a 1100px window has
  // already asked for the conversation to be squeezed, and what this step is checking is whether
  // the header survives the width it is actually given.
  await page.evaluate(() => window.__store?.getState().setRightSidebarOpen(false))
  await electronApp.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.setSize(1100, 700)
  })
  await expect(detail.getByRole('heading', { name: 'Room UI Check' })).toBeVisible()
  await expect(detail.locator('header')).toBeVisible()
  await expect(page.locator('[data-room-list-pane] header')).toBeVisible()

  // Each column owns its header and nothing spans them, which is what makes the rule between the
  // columns read as one line across the surface: the two headers start at the same y and are the
  // same height. A band above both columns is exactly what breaks this.
  const columnHeaders = await page.evaluate(() => {
    const box = (selector: string): { top: number; height: number } | null => {
      const node = document.querySelector(selector)
      if (!node) {
        return null
      }
      const rect = node.getBoundingClientRect()
      return { top: Math.round(rect.top), height: Math.round(rect.height) }
    }
    return {
      list: box('[data-room-list-pane] header'),
      detail: box('[data-room-detail-pane] header')
    }
  })
  expect(columnHeaders.list).not.toBeNull()
  expect(columnHeaders.detail).toEqual(columnHeaders.list)

  // The way back to the project merged into this row rather than keeping a band of its own.
  await expect(detail.getByRole('button', { name: /^(Back to project|返回项目)$/ })).toBeVisible()

  // The header must fit inside the pane it owns. A control that pushes the title to zero width or
  // clips the actions is worse than no control, which is why the way back drops its caption below
  // `lg` and the Room's own name is the thing allowed to truncate.
  await expect
    .poll(async () =>
      detail.locator('header').evaluate((node) => node.scrollWidth - node.clientWidth)
    )
    .toBeLessThanOrEqual(1)
  await page.screenshot({ path: testInfo.outputPath('room-header-narrow.png') })
})
