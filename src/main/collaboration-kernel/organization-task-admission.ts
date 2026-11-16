import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { GrantEnvelopeSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import type { WorkflowReviewDispatchIntentCreate } from '../../shared/agent-studio/workflow-review-intent'
import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import type { CollaborationDatabase } from './collaboration-kernel-database'

/** Called inside the intent owner's immediate transaction, before replay or a new insertion. */
export function assertOrganizationTaskAdmission(
  db: CollaborationDatabase,
  intent: WorkflowReviewDispatchIntentCreate,
  replay: boolean
): void {
  const admission = intent.organizationTask
  if (!admission) {
    return
  }
  const row = db
    .prepare('SELECT envelope_json FROM collaboration_grants WHERE grant_id = ?')
    .get(admission.grantId)
  const parsed = z.object({ envelope_json: z.string() }).safeParse(row)
  const grant = parsed.success
    ? GrantEnvelopeSchema.parse(JSON.parse(parsed.data.envelope_json))
    : null
  const policy = grant?.constraints?.organizationTasks
  const at = Date.now()
  if (
    !grant ||
    !policy ||
    grant.status !== 'active' ||
    grant.issuedBy !== ROOM_LOCAL_OPERATOR_ID ||
    grant.versionHash !== admission.grantVersion ||
    grant.subjectAgentId !== intent.coordinator.roomBinding.agentId ||
    grant.scope.kind !== 'room' ||
    grant.scope.id !== intent.roomId ||
    !grant.actions.includes('task.dispatch') ||
    !grant.actions.includes('workflow.advance') ||
    (grant.notBefore && at < Date.parse(grant.notBefore)) ||
    (grant.expiresAt && at >= Date.parse(grant.expiresAt)) ||
    policy.projectId !== admission.projectId ||
    policy.coordinatorRoleId !== admission.coordinatorRoleId ||
    !policy.executorRoleIds.includes(admission.executorRoleId) ||
    !policy.reviewerRoleIds.includes(admission.reviewerRoleId) ||
    !isDeepStrictEqual(
      policy.feedbackRoutes ?? [],
      admission.feedbackRoutes?.map((route) => ({
        id: route.id,
        event: route.event,
        ...(route.includeSupervisor === undefined
          ? {}
          : { includeSupervisor: route.includeSupervisor }),
        ...(route.afterSeconds === undefined ? {} : { afterSeconds: route.afterSeconds }),
        targetRoleIds: route.targets.map((target) => target.roleId)
      })) ?? []
    ) ||
    intent.maxRework > policy.maxRework
  ) {
    throw new Error('organization_task_grant_denied')
  }
  if (replay || intent.round !== 0 || policy.maxTasks === undefined) {
    return
  }
  const count = z
    .object({ count: z.number() })
    .parse(
      db
        .prepare(
          'SELECT COUNT(*) AS count FROM workflow_review_intents WHERE organization_task_grant_id = ? AND round = 0'
        )
        .get(admission.grantId)
    ).count
  if (count >= policy.maxTasks) {
    throw new Error('organization_task_quota_exhausted')
  }
}

export function migrateOrganizationTaskAdmission(db: CollaborationDatabase): void {
  const columns = z
    .array(z.object({ name: z.string() }))
    .parse(db.pragma('table_info(workflow_review_intents)'))
  if (!columns.some((column) => column.name === 'organization_task_grant_id')) {
    db.exec('ALTER TABLE workflow_review_intents ADD COLUMN organization_task_grant_id TEXT')
  }
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_organization_task_grant ON workflow_review_intents(organization_task_grant_id, round)'
  )
}
