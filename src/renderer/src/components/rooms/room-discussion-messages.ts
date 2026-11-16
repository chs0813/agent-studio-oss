import { translate } from '@/i18n/i18n'
import type { RoomV2Event } from '../../../../shared/room-v2-types'
import { parseDiscussionAgenda, parseDiscussionReview } from '../../../../shared/studio-discussion'

/** Render validated host output as readable decisions; retain the original response in the event store. */
export function roomDiscussionMessages(
  events: readonly RoomV2Event[]
): ReadonlyMap<string, string> {
  const byId = new Map(events.map((event) => [event.id, event]))
  const bodies = new Map<string, string>()
  for (const event of events) {
    const request = event.causationId ? byId.get(event.causationId) : null
    if (event.actor.kind !== 'agent' || !request?.targetAgentIds?.includes(event.actor.id)) {
      continue
    }
    const prose = (event.body ?? '')
      .replace(/```studio-(?:agenda|discussion-review)\s*\n[\s\S]*?\n```/, '')
      .trim()
    if (request.sourceRef?.kind === 'discussion_agenda') {
      const issues = parseDiscussionAgenda(event.body)
      if (issues) {
        bodies.set(
          event.id,
          [
            prose,
            ...issues.map((item) =>
              [
                `${item.id}. ${item.question}`,
                `${translate('agentStudio.roomV2.discussionCandidates', '候选方案')}：${item.options.join('；')}`,
                `${translate('agentStudio.roomV2.discussionRecommendation', '主持人推荐')}：${item.recommendation}`
              ].join('\n\n')
            )
          ]
            .filter(Boolean)
            .join('\n\n')
        )
      }
    }
    if (request.sourceRef?.kind === 'discussion_review') {
      const ids = [
        ...new Set([...(request.body ?? '').matchAll(/事项(\d+)/g)].map((match) => match[1]))
      ]
      const decisions = parseDiscussionReview(event.body, ids)
      if (decisions) {
        bodies.set(
          event.id,
          [
            prose,
            ...decisions.map(
              (item) =>
                `${item.issueId}. ${item.continue ? translate('agentStudio.roomV2.discussionContinue', '继续讨论') : translate('agentStudio.roomV2.discussionKeepObjection', '作为普通异议汇报')}\n\n${item.reason}`
            )
          ]
            .filter(Boolean)
            .join('\n\n')
        )
      }
    }
  }
  return bodies
}
