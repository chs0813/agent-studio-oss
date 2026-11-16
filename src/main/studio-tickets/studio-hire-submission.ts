import {
  classifyHireEscalation,
  HIRE_ESCALATION_LABELS,
  HireSubmissionSchema,
  type HireSubmission,
  type HireRequest
} from '../../shared/studio-hire-request'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'

/** Whether the agent holds the 总管 post: the lead of the top-level group. */
export function holdsChiefPost(snapshot: StudioOrganizationSnapshot, agentId: string): boolean {
  const chiefRoles = new Set(
    snapshot.organizationUnits
      .filter((unit) => unit.kind === 'group' && unit.parentId === null)
      .flatMap((unit) => (unit.leadRoleId ? [unit.leadRoleId] : []))
  )
  return !!snapshot.agents
    .find((agent) => agent.agentId === agentId)
    ?.assignments.some((assignment) => assignment.roleIds.some((role) => chiefRoles.has(role)))
}

/**
 * Why: a hire used to add a post in the requester's own department even when the post it was for
 * stood vacant elsewhere, which left the same post twice with the Agent in the wrong department.
 */
function assertHireFillsVacantPost(
  snapshot: StudioOrganizationSnapshot,
  submission: { postName: string; vacantPostId?: string }
): void {
  // Holders come from Agent assignments: the snapshot's own `holders` is not filled by every reader.
  const held = new Set(
    snapshot.agents
      .filter((agent) => !agent.disabled)
      .flatMap((agent) => agent.assignments.flatMap((assignment) => assignment.roleIds))
  )
  const vacant = snapshot.roles.filter((role) => !held.has(role.id))
  if (submission.vacantPostId) {
    const post = vacant.find((role) => role.id === submission.vacantPostId)
    if (!post || post.name !== submission.postName) {
      throw new Error('studio_hire_vacant_post_invalid')
    }
    return
  }
  const sameName = vacant.find((role) => role.name === submission.postName)
  if (sameName) {
    throw new Error(`studio_hire_vacant_post_exists: set vacantPostId to ${sameName.id}`)
  }
}

/**
 * Why: the user's default rule for the organization is that every department lead is a Claude Agent that
 * only plans, dispatches, reviews and reports, and every Agent that executes runs on another
 * system. A hire is the one place an Agent's system is chosen, so the rule is held here.
 */
function assertHireSystemFitsPost(
  snapshot: StudioOrganizationSnapshot,
  submission: Pick<HireSubmission, 'system' | 'vacantPostId' | 'ruleException'>
): void {
  if (submission.ruleException) {
    return
  }
  const leadPosts = new Set(snapshot.organizationUnits.flatMap((unit) => unit.leadRoleId ?? []))
  const lead = submission.vacantPostId ? leadPosts.has(submission.vacantPostId) : false
  if (lead && submission.system !== 'claude') {
    throw new Error(
      'studio_hire_lead_must_be_claude: 默认经理岗使用 Claude；可带 ruleException { reason, userSpecified } 向用户申请例外'
    )
  }
  if (!lead && submission.system === 'claude') {
    throw new Error(
      'studio_hire_executor_must_not_be_claude: 默认执行岗使用 Claude 以外的系统；可带 ruleException { reason, userSpecified } 向用户申请例外'
    )
  }
}

/**
 * Validate a new hire request (every field is required) and record, from the current
 * organization, whether the 总管 decides it or it goes on to the user.
 */
export function hireRequestFromSubmission(
  snapshot: StudioOrganizationSnapshot,
  requesterId: string,
  input: unknown
): HireRequest {
  const submission = HireSubmissionSchema.parse(input)
  assertHireFillsVacantPost(snapshot, submission)
  assertHireSystemFitsPost(snapshot, submission)
  const systemsInUse = [
    ...new Set(snapshot.agents.filter((agent) => !agent.disabled).map((agent) => agent.system))
  ]
  return {
    ...submission,
    escalation: classifyHireEscalation({
      request: submission,
      systemsInUse,
      requesterIsChief: holdsChiefPost(snapshot, requesterId)
    })
  }
}

export function hireRouteLine(request: HireRequest): string {
  const escalation = request.escalation
  if (!escalation) {
    return '审批：按原路径'
  }
  return escalation.toUser
    ? `审批：总管评估后上报用户（${escalation.reasons.map((reason) => HIRE_ESCALATION_LABELS[reason]).join('、')}）`
    : '审批：不上报用户，按审批策略由审批人处理（默认其上级）'
}
