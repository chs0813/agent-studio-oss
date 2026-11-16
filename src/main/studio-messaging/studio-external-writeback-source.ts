import { ROOM_LOCAL_OPERATOR_ID, type RoomV2Event } from '../../shared/room-v2-types'
import {
  StudioExternalWritebackActionSchema,
  type StudioExternalWritebackAction
} from '../../shared/studio-external-task-writeback'
import type { StudioApprovalDependencies } from './studio-approval-dependencies'
import { studioApprovalRequestId } from './studio-approval-attention'

export function readExternalWritebackSource(
  input: StudioExternalWritebackAction,
  deps: StudioApprovalDependencies
) {
  const action = StudioExternalWritebackActionSchema.parse(input)
  const source = deps.externalWritebackSource?.(action)
  if (!source || JSON.stringify(source.action) !== JSON.stringify(action)) {
    throw new Error('studio_external_writeback_owner_unavailable')
  }
  return source
}
export function isOperatorExternalWritebackRequest(event: RoomV2Event) {
  return (
    !!event.externalWritebackAction &&
    event.actor.kind === 'operator' &&
    event.actor.id === ROOM_LOCAL_OPERATOR_ID &&
    event.id === studioApprovalRequestId(event.externalWritebackAction.attemptId) &&
    event.roomId === event.externalWritebackAction.roomId &&
    !event.targetAgentIds?.length
  )
}

export function guardExternalWritebackDecision(
  request: RoomV2Event,
  deps: StudioApprovalDependencies,
  options: { byAgentId?: string; automatic: boolean; decision: string }
) {
  if (!request.externalWritebackAction) {
    return
  }
  if (!isOperatorExternalWritebackRequest(request)) {
    throw new Error('studio_external_writeback_origin_invalid')
  }
  if (options.byAgentId || options.automatic) {
    throw new Error('studio_external_writeback_operator_required')
  }
  if (options.decision === 'approve') {
    readExternalWritebackSource(request.externalWritebackAction, deps)
    if (!deps.externalWritebackDecided) {
      throw new Error('studio_external_writeback_owner_unavailable')
    }
  }
}

export function externalWritebackRequest(
  action: StudioExternalWritebackAction,
  deps: StudioApprovalDependencies
): [
  string,
  string,
  { category: 'publish'; title: string; detail: string },
  string,
  { externalWriteback: ReturnType<typeof readExternalWritebackSource> }
] {
  const source = readExternalWritebackSource(action, deps)
  return [
    ROOM_LOCAL_OPERATOR_ID,
    action.roomId,
    {
      category: 'publish',
      title: `回写外部任务：${source.attempt.source.context.provider} ${source.attempt.source.item.id}`,
      detail:
        source.attempt.intent.kind === 'comment'
          ? source.attempt.body.slice(0, 4000)
          : `修改外部状态：${source.attempt.intent.stateId}`
    },
    action.attemptId,
    { externalWriteback: source }
  ]
}
