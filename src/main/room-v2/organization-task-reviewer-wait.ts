import { createHash } from 'node:crypto'
import {
  resolveStudioOrganizationRole,
  type StudioOrganizationReader
} from '../../shared/studio-organization-read'
import { recordStudioTicketFeedback } from '../studio-tickets/studio-ticket-feedback-notifications'
import type { RoomV2Repository } from './room-v2-repository'
import type { ReviewerChoice } from './organization-task-reviewer'

const WHY: Record<string, string> = {
  not_a_room_member: '不是本群成员',
  disabled: '已停用',
  system_cannot_review: '所在系统不能承担审核',
  executor_system_unknown: '读不到执行方的系统',
  same_system_as_executor: '与执行方同一系统',
  is_executor: '就是执行方',
  role_not_found: '岗位不存在',
  role_vacant: '岗位空缺',
  role_primary_unavailable: '岗位负责人不可用',
  role_ambiguous: '岗位有多名持有人'
}

/**
 * No allowed reviewer is on a different system from the executor. The task is not created and
 * the rule is not relaxed: the coordinator gets an explicit waiting result and the 总管 is told
 * in their own group Room, once per task request.
 */
export function reportMissingReviewer(input: {
  rooms: RoomV2Repository
  organization: StudioOrganizationReader
  projectId: string | null
  coordinatorRoomId: string
  key: string
  title: string
  choice: Extract<ReviewerChoice, { ok: false }>
}): { success: true; text: string } {
  const snapshot = input.organization()
  const root = snapshot.organizationUnits.find(
    (unit) => unit.kind === 'group' && unit.parentId === null
  )
  const chief = root?.leadRoleId
    ? resolveStudioOrganizationRole(snapshot, {
        roleId: root.leadRoleId,
        projectId: input.projectId
      })
    : null
  const chiefAgentId = chief?.ok ? chief.agentId : null
  const considered = input.choice.considered
    .map(
      (entry) => `${entry.roleId}（${entry.system ?? '系统未知'}）：${WHY[entry.why] ?? entry.why}`
    )
    .join('；')
  const body = [
    `审核任务「${input.title}」在等待审核人：没有与执行方（${input.choice.executorSystem ?? '系统未知'}）不同系统、且有权限的审核人。`,
    `已排除：${considered || '授权里没有可选的审核岗位'}`,
    '规则不放宽。请任命一名其他系统的审核人，或在授权里加入其他系统的审核岗位，然后由负责人重新派发。'
  ].join('\n')
  let notified = false
  if (root?.roomId && input.rooms.getRoom(root.roomId)?.status === 'active') {
    const member =
      !!chiefAgentId &&
      input.rooms
        .listMembers(root.roomId)
        .some((entry) => entry.agentId === chiefAgentId && entry.status === 'active')
    recordStudioTicketFeedback({
      repository: input.rooms,
      roomId: root.roomId,
      correlationId: input.key,
      source: { kind: 'task', id: input.key },
      notice: {
        key: `review-reviewer-missing:${createHash('sha256').update(input.key).digest('hex')}`,
        recipient: member ? chiefAgentId : null,
        body,
        dueAt: null
      },
      at: new Date().toISOString()
    })
    notified = member
  }
  return {
    success: true,
    text: JSON.stringify({
      status: 'waiting_for_reviewer',
      reason: input.choice.reason,
      executorSystem: input.choice.executorSystem,
      considered: input.choice.considered,
      chiefNotified: notified,
      message: body
    })
  }
}
