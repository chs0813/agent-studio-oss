import { translate } from '@/i18n/i18n'
import type { RoomV2Event } from '../../../../shared/room-v2-types'

export function roomDiscussionLabel(event: RoomV2Event, moderatorName = ''): string | null {
  const kind = event.sourceRef?.kind
  if (kind === 'discussion_agenda') {
    return translate('agentStudio.roomV2.discussionAgenda', '主持人整理待决事项')
  }
  if (kind === 'discussion_review') {
    return translate('agentStudio.roomV2.discussionReview', '主持人审核继续讨论的事项')
  }
  if (kind === 'discussion_report') {
    return translate('agentStudio.roomV2.discussionReport', '提交上一级的讨论报告')
  }
  if (kind === 'discussion_round' && event.discussionContinuation) {
    return translate(
      'agentStudio.roomV2.discussionExtensionRound',
      '讨论第 {{round}} 轮（已批准加轮）',
      { round: /讨论第 (\d+)/.exec(event.body ?? '')?.[1] ?? '' }
    )
  }
  if (event.sourceRef?.kind === 'discussion_round') {
    const [round, max] = /(\d+)\/(\d+)/.exec(event.body ?? '')?.slice(1) ?? []
    return translate('agentStudio.roomV2.discussionRound', '讨论第 {{round}}/{{max}} 轮', {
      round: round ?? '',
      max: max ?? ''
    })
  }
  if (event.sourceRef?.kind === 'discussion_summary') {
    return translate('agentStudio.roomV2.memoRequested', '请 {{agentId}} 整理决策纪要', {
      agentId: moderatorName
    })
  }
  if (event.body?.startsWith('room.discussion.ended:')) {
    const reason = event.body.slice('room.discussion.ended:'.length)
    return reason === 'positions_collected'
      ? translate(
          'agentStudio.roomV2.discussionPositionsCollected',
          '表态已收集，普通异议随报告提交上一级'
        )
      : reason === 'all_passed'
        ? translate(
            'agentStudio.roomV2.discussionEndedAllPassed',
            '讨论结束：本轮所有成员都没有新内容'
          )
        : reason === 'max_messages'
          ? translate('agentStudio.roomV2.discussionEndedMaxMessages', '讨论结束：已达发言条数上限')
          : translate('agentStudio.roomV2.discussionEndedMaxRounds', '讨论结束：已达轮数上限')
  }
  return null
}
