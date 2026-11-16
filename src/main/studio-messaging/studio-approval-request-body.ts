import type { z } from 'zod'
import type { StudioApprovalRequestSchema } from '../../shared/studio-approval'
import { STUDIO_APPROVAL_CATEGORY_LABELS as CATEGORY_LABELS } from '../../shared/studio-approval'
import type { StudioApprovalSource } from './studio-approval-dependencies'
import { nativeActionApprovalLabel } from './studio-native-action-approval'
import { knowledgeApprovalBody } from './studio-knowledge-approval'
import type { StudioApprovalRecord } from '../../shared/studio-approval-policy'

/** Keep immutable request text; projections address the current approver after escalation. */
export function studioApprovalAddressedBody(
  body: string,
  record?: StudioApprovalRecord,
  describe: (id: string) => string | null = (id) => id
): string {
  if (!record || !['operator', 'superior'].includes(record.route.mode)) {
    return body
  }
  const approver =
    record.route.mode === 'superior' && record.route.approverId
      ? (describe(record.route.approverId) ?? record.route.approverId)
      : '用户'
  return body.replace(/^【待(?:你| [^\n]*? )批准/u, () => `【待 ${approver} 批准`)
}

export function studioApprovalRequestBody(
  request: z.infer<typeof StudioApprovalRequestSchema>,
  source: StudioApprovalSource,
  approver = '用户'
): string {
  const { permission: action, roomMention, memo, ticket } = source
  return request.knowledge
    ? knowledgeApprovalBody(request.knowledge, approver)
    : [
        `【待 ${approver} 批准 · ${action ? nativeActionApprovalLabel(action.permissionId) : roomMention ? (roomMention.kind === 'grant' ? '协作授权' : '@所有人') : memo ? '决策备忘录' : ticket ? (ticket.action.kind === 'hire' ? '招聘' : ticket.action.kind === 'proposal' ? '提案例外' : '编制调整') : CATEGORY_LABELS[request.category]}】${request.title}`,
        request.detail,
        ...(request.amount ? [`金额：${request.amount}`] : []),
        ...(request.amountValue
          ? [
              `申报金额（最小货币单位，未经核验）：${request.amountValue.currency} ${request.amountValue.minor}`
            ]
          : [])
      ].join('\n')
}
