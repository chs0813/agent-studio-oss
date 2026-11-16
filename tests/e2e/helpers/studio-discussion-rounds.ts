import type { Page } from '@stablyai/playwright-test'
import type { RoomV2Repository } from '../../../src/main/room-v2/room-v2-repository'
import { parseDecisionMemo } from '../../../src/shared/studio-decision-memo'
import { expect } from './orca-app'

export async function verifyStudioDiscussions({
  page,
  repository,
  capture
}: {
  page: Page
  repository: RoomV2Repository
  capture: (name: string) => Promise<void>
}) {
  const counts: Record<string, number> = {}
  for (const scenario of ['ORDINARY', 'CONTINUE', 'EXTEND'] as const) {
    const roomId = await page.evaluate(async (scenario) => {
      const members = ['e2e-room-codex', 'e2e-room-grok']
      const room = await window.api.roomV2.createRoom({
        title: `Discussion ${scenario}`,
        mode: 'discussion',
        defaultPolicy: 'bounded_discussion',
        memberAgentIds: members,
        idempotencyKey: `discussion-${scenario}`
      })
      await window.api.roomV2.updateRoom({
        roomId: room.room.id,
        discussionMaxMessages: 20,
        idempotencyKey: `discussion-limits-${scenario}`
      })
      await window.api.roomV2.setModerator(room.room.id, members[0])
      const event = await window.api.roomV2.appendMessage({
        roomId: room.room.id,
        body: `STUDIO_DISCUSSION_${scenario} 请独立评估实施路径和上线时间。`,
        idempotencyKey: `discussion-start-${scenario}`
      })
      await Promise.all(members.map((id) => window.api.roomV2.deliverMessage(event, id)))
      window.__store?.getState().openProjectExtension('rooms')
      return room.room.id
    }, scenario)
    await page.locator(`[data-room-list-item="${roomId}"]`).click()
    const events = () => repository.listEvents(roomId, { limit: 500 }).events
    if (scenario === 'EXTEND') {
      await expect
        .poll(
          async () =>
            (await page.evaluate(() => window.api.roomV2.listApprovals())).some(
              (item) => item.roomId === roomId
            ),
          { timeout: 20_000 }
        )
        .toBe(true)
      await capture('discussion-extension-request')
      await page.evaluate(async (roomId) => {
        const entry = (await window.api.roomV2.listApprovals()).find(
          (item) => item.roomId === roomId
        )
        if (!entry) {
          throw new Error('discussion_approval_missing')
        }
        await window.api.roomV2.decideApproval({
          roomId,
          attentionId: entry.attentionId,
          decision: 'approve'
        })
      }, roomId)
    }
    await expect
      .poll(
        () =>
          events().some((event) => event.actor.kind === 'agent' && parseDecisionMemo(event.body)),
        { timeout: 20_000 }
      )
      .toBe(true)
      .catch((error) => {
        console.log(
          'discussion-fixture-diagnostic',
          JSON.stringify(
            events().map((event) => ({
              id: event.id,
              actor: event.actor.kind,
              kind: event.sourceRef?.kind,
              body: event.body?.slice(0, 150),
              deliveries: repository
                .listDeliveries(event.id)
                .map((delivery) => ({ status: delivery.status, reason: delivery.reason }))
            }))
          )
        )
        throw error
      })
    const timeline = events()
    const rounds = timeline.filter((event) => event.sourceRef?.kind === 'discussion_round')
    expect(rounds).toHaveLength(scenario === 'ORDINARY' ? 1 : scenario === 'CONTINUE' ? 2 : 3)
    if (scenario !== 'ORDINARY') {
      for (const round of rounds.slice(1)) {
        expect(round.discussionIssues).toEqual(['2'])
        expect(round.body).not.toContain('事项1')
      }
    }
    const requestIds = new Set(
      timeline
        .filter((event) => event.actor.kind === 'operator' && event.targetAgentIds?.length)
        .map((event) => event.id)
    )
    counts[scenario] = timeline.filter(
      (event) =>
        event.type === 'message' &&
        event.actor.kind === 'agent' &&
        event.causationId &&
        requestIds.has(event.causationId)
    ).length
    expect(counts[scenario]).toBe(scenario === 'ORDINARY' ? 6 : scenario === 'CONTINUE' ? 9 : 12)
    await expect(
      page.locator('[data-room-member-status-section]').getByText('Done', { exact: true })
    ).toHaveCount(2)
    await page.locator('[data-room-v2-timeline]').evaluate((element) => {
      element.scrollTop = element.scrollHeight
    })
    await expect(page.locator('[data-room-memo-approve]').last()).toBeVisible()
    await page.locator('[data-room-memo-approve]').last().scrollIntoViewIfNeeded()
    await capture(`discussion-${scenario.toLowerCase()}-report`)
  }
  return counts
}
