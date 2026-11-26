import { assertApprovalPlanUse } from './studio-approval-plan'
import type {
  StudioApprovalDependencies,
  StudioApprovalSource
} from './studio-approval-dependencies'
import type { StudioApprovalRequestSchema } from '../../shared/studio-approval'
import type { z } from 'zod'
import * as nativeAction from './studio-native-action-approval'
import {
  StudioApprovalAmountSchema,
  type StudioApprovalRecord,
  type StudioApprovalKind
} from '../../shared/studio-approval-policy'
import { resolveApprovalRoute } from './studio-approval-policy'
import { staffingFallbackApprover } from './studio-approval-chief'
import type { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
export type StudioApprovalPreparation = {
  category: StudioApprovalKind
  agentId: string
  roomId: string
  requestId: string
  reviewerAgentId?: string | null
  resourceProjectId?: string | null
  /** Only an original resource owner's verified amount, never a model declaration. */
  amount?: StudioApprovalRecord['amount']
  legacy?: Parameters<typeof resolveApprovalRoute>[0]['legacy']
  operatorOnly?: boolean
  recoverySuperseded?: boolean
  communicationParticipants?: readonly string[]
}
type Dependencies = Pick<
  ConstructorParameters<typeof StudioApprovalPolicyOwner>[0],
  'repository' | 'organization' | 'now'
>
/** Policy preparation stays with WP16; action owners still supply their original evidence. */
export function prepareStudioApprovalRecord(
  deps: Dependencies,
  input: StudioApprovalPreparation
): StudioApprovalRecord {
  const snapshot = deps.organization()
  const projects = new Set(
    snapshot.organizationUnits
      .filter((unit) => unit.roomId === input.roomId && unit.projectId)
      .flatMap((unit) => (unit.projectId ? [unit.projectId] : []))
  )
  const projectId =
    input.resourceProjectId !== undefined
      ? input.resourceProjectId
      : projects.size === 1
        ? ([...projects][0] ?? null)
        : null
  const at = (deps.now?.() ?? new Date()).toISOString()
  const chiefRoles = new Set(
    snapshot.organizationUnits
      .filter((unit) => unit.kind === 'group' && unit.parentId === null)
      .flatMap((unit) => (unit.leadRoleId ? [unit.leadRoleId] : []))
  )
  const chiefRequester = snapshot.agents
    .find((agent) => agent.agentId === input.agentId)
    ?.assignments.some(
      (assignment) =>
        (assignment.projectId === null || assignment.projectId === projectId) &&
        assignment.roleIds.some((role) => chiefRoles.has(role))
    )
  const record: StudioApprovalRecord = {
    kind: input.category,
    requestId: input.requestId,
    requesterId: input.agentId,
    ...(input.communicationParticipants
      ? { communicationParticipants: [...input.communicationParticipants] }
      : {}),
    projectId,
    ...(input.amount ? { amount: StudioApprovalAmountSchema.parse(input.amount) } : {}),
    route: resolveApprovalRoute({
      kind: input.category,
      requesterId: input.agentId,
      projectId,
      at,
      amount: input.amount,
      recoverySuperseded: input.recoverySuperseded,
      communicationParticipants: input.communicationParticipants,
      organization: snapshot,
      policy: snapshot.approvalPolicy,
      legacy:
        input.legacy ??
        (input.reviewerAgentId
          ? { mode: 'superior', approverId: input.reviewerAgentId }
          : {
              mode:
                input.category === 'human_required' ||
                input.category === 'unknown_result' ||
                input.communicationParticipants
                  ? 'auto'
                  : 'superior'
            }),
      operatorOnly:
        projects.size > 1 ||
        input.operatorOnly ||
        (input.category === 'hiring' && !!chiefRequester),
      fallbackApproverId: staffingFallbackApprover(snapshot, input.category, projectId),
      usage: deps.repository.approvalUsage(input.category, input.agentId, at),
      superiorUsage: (id) => deps.repository.superiorApprovalUsage(id, at)
    })
  }

  return record.route.source === 'legacy' && !input.legacy && !input.reviewerAgentId
    ? { ...record, route: { ...record.route, source: 'reporting_line' } }
    : record
}

/** Native source facts are retained here; model-declared input never selects an action owner. */
export function prepareRequestApprovalRecord(
  deps: StudioApprovalDependencies,
  input: {
    request: z.infer<typeof StudioApprovalRequestSchema>
    source: StudioApprovalSource
    extension: ReturnType<NonNullable<StudioApprovalDependencies['prepareDiscussion']>> | undefined
    agentId: string
    roomId: string
    id: string
  }
) {
  const { request, source, extension, agentId, roomId, id } = input
  const {
    permission: action,
    roomMention,
    memo,
    ticket,
    executionReview,
    workflow,
    externalWriteback
  } = source
  if (roomMention?.legacyAttentionId) {
    return undefined
  }
  const record = deps.policy?.prepare({
    category: executionReview
      ? 'unknown_result'
      : ticket
        ? 'hiring'
        : memo
          ? 'decision_memo'
          : action
            ? (nativeAction.nativeActionApprovalKind(action.permissionId) ?? 'permission')
            : roomMention
              ? roomMention.kind === 'grant'
                ? 'mention_grant'
                : 'permission'
              : request.category,
    ...(request.knowledge || externalWriteback || request.plan ? { operatorOnly: true } : {}),
    ...(request.plan ? { resourceProjectId: request.plan.projectId } : {}),
    ...(externalWriteback
      ? { resourceProjectId: externalWriteback.projectId }
      : workflow
        ? { resourceProjectId: workflow.projectId }
        : {}),
    communicationParticipants: source.communicationParticipants,
    ...(extension ? { legacy: { mode: 'auto' as const } } : {}),
    // Without a configured hiring rule, a hire nobody else reviews goes to the user.
    ...(ticket && !ticket.legacyApproverId ? { legacy: { mode: 'operator' as const } } : {}),
    agentId,
    roomId,
    requestId: id,
    reviewerAgentId:
      ticket?.legacyApproverId ?? memo?.reviewerAgentId ?? extension?.reviewerAgentId,
    ...(memo
      ? {
          operatorOnly: memo.operatorOnly,
          ...(memo.legacyAuto ? { legacy: { mode: 'auto' as const } } : {})
        }
      : {}),
    ...(action
      ? {
          legacy: { mode: action.approvalLegacyMode ?? 'operator' },
          operatorOnly: action.approvalOperatorOnly
        }
      : {}),
    ...(executionReview
      ? {
          operatorOnly:
            executionReview.review.outcome === 'unsupported' || !!executionReview.reviewReadError
        }
      : {}),
    ...(executionReview?.kind === 'native_queue'
      ? { resourceProjectId: executionReview.projectId }
      : ticket
        ? { resourceProjectId: ticket.projectId, operatorOnly: ticket.operatorOnly }
        : action
          ? { resourceProjectId: action.projectId }
          : {})
  })
  if (record && source.permissionPlanUse && action && record.route.mode !== 'forbidden') {
    assertApprovalPlanUse(deps, source.permissionPlanUse, action)
    return {
      ...record,
      route: {
        ...record.route,
        mode: 'auto' as const,
        approverId: null,
        source: 'approval_plan' as const,
        conditionsHit: [...record.route.conditionsHit, `plan:${source.permissionPlanUse.requestId}`]
      }
    }
  }
  return record
}
