import { describe, expect, it } from 'vitest'
import { dispatcherFixture } from '../workflow/workflow-review-intent-dispatcher.fixture'
import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { CollaborationKernelRepository } from './collaboration-kernel-repository'
import type { OrganizationTaskFeedbackRoute } from '../../shared/studio-organization-task'

const policy = {
  projectId: 'project',
  coordinatorRoleId: 'lead',
  executorRoleIds: ['development'],
  reviewerRoleIds: ['review'],
  maxTasks: 1,
  maxRework: 2
}

function fixture(
  maxRework = 2,
  ongoing = false,
  path = ':memory:',
  feedbackRoutes?: OrganizationTaskFeedbackRoute[]
) {
  const f = dispatcherFixture(undefined, path)
  const grant = f.kernel.putGrant({
    schemaVersion: 1,
    grantId: 'organization-grant',
    subjectAgentId: 'coordinator',
    scope: { kind: 'room', id: f.intent.roomId },
    actions: ['room.post', 'room.wake', 'task.dispatch', 'workflow.advance'],
    issuedBy: ROOM_LOCAL_OPERATOR_ID,
    issuedAt: f.now,
    status: 'active',
    versionHash: 'organization-grant-v1',
    constraints: {
      maxRoundTrips: 20,
      organizationTasks: {
        ...policy,
        maxRework,
        ...(ongoing ? { maxTasks: undefined } : {}),
        ...(feedbackRoutes ? { feedbackRoutes } : {})
      }
    }
  }).value
  const input = {
    ...f.intent,
    organizationTask: {
      grantId: grant.grantId,
      grantVersion: grant.versionHash,
      projectId: 'project',
      directoryRevision: 4,
      coordinatorRoleId: 'lead',
      executorRoleId: 'development',
      reviewerRoleId: 'review',
      requestHash: `sha256:${'d'.repeat(64)}`
    }
  }
  return { ...f, grant, input }
}

describe('durable organization task quota on the existing intent owner', () => {
  it('reuses supervisor-only rules and preserves their selected delay at admission', () => {
    const rule = {
      id: 'progress',
      event: 'execution_unresponsive' as const,
      includeSupervisor: true,
      afterSeconds: 120,
      targetRoleIds: []
    }
    const f = fixture(2, true, ':memory:', [rule])
    const admission = {
      ...f.input.organizationTask,
      feedbackRoutes: [
        { id: rule.id, event: rule.event, includeSupervisor: true, afterSeconds: 120, targets: [] }
      ]
    }
    expect(
      f.kernel.createWorkflowReviewIntent({ ...f.input, organizationTask: admission }).replayed
    ).toBe(false)
    expect(() =>
      f.kernel.createWorkflowReviewIntent({
        ...f.input,
        organizationTask: {
          ...admission,
          feedbackRoutes: [{ ...admission.feedbackRoutes[0]!, afterSeconds: 1 }]
        }
      })
    ).toThrow('organization_task_grant_denied')
  })
  it('restores the same task and budget after reopening the existing Kernel database', () => {
    const path = join(tmpdir(), `studio-organization-task-${randomUUID()}.sqlite`)
    const f = fixture(2, false, path)
    f.kernel.createWorkflowReviewIntent(f.input)
    f.closeKernel()
    const reopened = new CollaborationKernelRepository(path)
    try {
      expect(reopened.countOrganizationTasks(f.grant.grantId)).toBe(1)
      expect(reopened.createWorkflowReviewIntent(f.input).replayed).toBe(true)
      expect(() =>
        reopened.createWorkflowReviewIntent({
          ...f.input,
          intentId: 'fresh',
          contractId: 'fresh-contract',
          idempotencyKey: 'fresh-key'
        })
      ).toThrow('organization_task_quota_exhausted')
    } finally {
      reopened.close()
    }
  })
  it('allows ongoing tasks when the operator has not configured a task budget', () => {
    const f = fixture(2, true)
    f.kernel.createWorkflowReviewIntent(f.input)
    f.kernel.createWorkflowReviewIntent({
      ...f.input,
      intentId: 'next',
      contractId: 'next-contract',
      idempotencyKey: 'next-key'
    })
    expect(f.kernel.countOrganizationTasks(f.grant.grantId)).toBe(2)
  })
  it('counts distinct tasks, replays without resetting quota, and rejects fresh identifiers', () => {
    const f = fixture()
    const saved = f.kernel.createWorkflowReviewIntent(f.input)
    expect(saved.replayed).toBe(false)
    expect(f.kernel.createWorkflowReviewIntent(f.input).replayed).toBe(true)
    expect(() =>
      f.kernel.createWorkflowReviewIntent({
        ...f.input,
        intentId: 'fresh',
        contractId: 'fresh-contract',
        idempotencyKey: 'fresh-key'
      })
    ).toThrow('organization_task_quota_exhausted')
    expect(f.kernel.listWorkflowReviewIntents()).toHaveLength(1)
  })

  it('rejects revoked or changed authority even for an existing request', () => {
    const f = fixture()
    f.kernel.createWorkflowReviewIntent(f.input)
    f.kernel.putGrant({ ...f.grant, status: 'revoked' })
    expect(() => f.kernel.createWorkflowReviewIntent(f.input)).toThrow(
      'organization_task_grant_denied'
    )
    const other = fixture()
    expect(() =>
      other.kernel.createWorkflowReviewIntent({
        ...other.input,
        organizationTask: { ...other.input.organizationTask, grantVersion: 'new-version' }
      })
    ).toThrow('organization_task_grant_denied')
  })

  it('rejects another project, role, coordinator, and insufficient rework authority', () => {
    const f = fixture()
    for (const change of [
      { projectId: 'other' },
      { coordinatorRoleId: 'other' },
      { executorRoleId: 'other' },
      { reviewerRoleId: 'other' }
    ]) {
      expect(() =>
        f.kernel.createWorkflowReviewIntent({
          ...f.input,
          organizationTask: { ...f.input.organizationTask, ...change }
        })
      ).toThrow('organization_task_grant_denied')
    }
    const insufficient = fixture(0)
    expect(() => insufficient.kernel.createWorkflowReviewIntent(insufficient.input)).toThrow(
      'organization_task_grant_denied'
    )
    expect(f.kernel.listWorkflowReviewIntents()).toEqual([])
  })
})
