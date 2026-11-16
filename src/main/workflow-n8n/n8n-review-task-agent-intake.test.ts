import { describe, expect, it, vi } from 'vitest'
import { reviewTaskFixture } from './n8n-review-task.fixture'
import type { OrganizationTaskAdmission } from '../../shared/studio-organization-task'

describe('Agent intake uses human authority without granting itself more', () => {
  it('continues workflow tasks after the ordinary Room exchange allowance is used', async () => {
    const f = reviewTaskFixture()
    const grant = f.grants.issue({
      roomId: f.room.id,
      agentId: 'coordinator',
      purpose: 'review_coordination',
      maxRoundTrips: 1,
      idempotencyKey: 'ongoing-human-scope',
      organizationTasks: {
        projectId: 'project',
        coordinatorRoleId: 'lead',
        executorRoleIds: ['dev'],
        reviewerRoleIds: ['review'],
        maxRework: 2
      }
    })
    const envelope = f.kernel.getGrant(grant.grantId)!
    f.rooms.appendEvent({
      schemaVersion: 2,
      id: 'ordinary-request',
      roomId: f.room.id,
      idempotencyKey: 'ordinary-request',
      type: 'message',
      actor: { kind: 'agent', id: 'coordinator' },
      correlationId: 'ordinary-request',
      createdAt: f.now,
      agentExchange: {
        phase: 'request',
        requestId: 'ordinary-request',
        grantId: grant.grantId,
        grantVersion: envelope.versionHash,
        requesterId: 'coordinator',
        requesterEpoch: 0,
        responderId: 'executor',
        responderEpoch: 0
      }
    })
    expect(f.grants.list(f.room.id)[0].remainingRoundTrips).toBe(0)
    const evidence: OrganizationTaskAdmission = {
      grantId: grant.grantId,
      grantVersion: envelope.versionHash,
      directoryRevision: 3,
      projectId: 'project',
      coordinatorRoleId: 'lead',
      executorRoleId: 'dev',
      reviewerRoleId: 'review',
      requestHash: `sha256:${'c'.repeat(64)}`
    }
    const first = await f.tasks.createFromAgent(f.taskRequest, {
      evidence,
      assertCurrent: () => {}
    })
    expect(first.error).toBeNull()
    expect(f.deliver).toHaveBeenCalledTimes(1)
    await f.tasks.reconcileFeedback()
    expect(f.deliver).toHaveBeenCalledTimes(2)
    expect(f.grants.list(f.room.id)[0].remainingRoundTrips).toBe(0)
    expect(f.kernel.listGrants({ kind: 'room', id: f.room.id }, 'coordinator')).toHaveLength(1)
  })

  it('creates once with an existing scoped grant, preserves quota and frozen metadata on replay', async () => {
    const f = reviewTaskFixture()
    const grant = f.grants.issue({
      roomId: f.room.id,
      agentId: 'coordinator',
      purpose: 'review_coordination',
      maxRoundTrips: 20,
      idempotencyKey: 'human-scope',
      organizationTasks: {
        projectId: 'project',
        coordinatorRoleId: 'lead',
        executorRoleIds: ['dev'],
        reviewerRoleIds: ['review'],
        maxTasks: 1,
        maxRework: 2
      }
    })
    const envelope = f.kernel.getGrant(grant.grantId)!
    const evidence: OrganizationTaskAdmission = {
      grantId: grant.grantId,
      grantVersion: envelope.versionHash,
      directoryRevision: 3,
      projectId: 'project',
      coordinatorRoleId: 'lead',
      executorRoleId: 'dev',
      reviewerRoleId: 'review',
      requestHash: `sha256:${'a'.repeat(64)}`
    }
    const assertCurrent = vi.fn()
    const first = await f.tasks.createFromAgent(f.taskRequest, { evidence, assertCurrent })
    const replay = await f.tasks.createFromAgent(f.taskRequest, { evidence, assertCurrent })
    expect(replay.contractId).toBe(first.contractId)
    expect(f.kernel.listGrants({ kind: 'room', id: f.room.id }, 'coordinator')).toHaveLength(1)
    expect(f.grants.list(f.room.id)[0].remainingTasks).toBe(0)
    expect(f.deliver).toHaveBeenCalledTimes(1)
    expect(
      f.kernel.getWorkflowReviewIntentByContractRound(first.contractId, 0)?.organizationTask
    ).toEqual(evidence)
    await expect(
      f.tasks.createFromAgent(
        { ...f.taskRequest, idempotencyKey: 'fresh' },
        { evidence, assertCurrent }
      )
    ).rejects.toThrow('organization_task_quota_exhausted')
  })

  it('has no grant fallback, and rechecks host authority after asynchronous admission', async () => {
    const f = reviewTaskFixture()
    const evidence: OrganizationTaskAdmission = {
      grantId: 'missing',
      grantVersion: 'v1',
      directoryRevision: 0,
      projectId: 'project',
      coordinatorRoleId: 'lead',
      executorRoleId: 'dev',
      reviewerRoleId: 'review',
      requestHash: `sha256:${'b'.repeat(64)}`
    }
    await expect(
      f.tasks.createFromAgent(f.taskRequest, { evidence, assertCurrent: () => {} })
    ).rejects.toThrow('n8n_review_coordination_grant_unavailable')
    expect(f.kernel.listGrants({ kind: 'room', id: f.room.id }, 'coordinator')).toEqual([])
    let current = true
    f.authority.assertAdmissionAvailable = async () => {
      current = false
    }
    await expect(
      f.tasks.createFromAgent(f.taskRequest, {
        evidence,
        assertCurrent: () => {
          if (!current) {
            throw new Error('revoked-during-admission')
          }
        }
      })
    ).rejects.toThrow('revoked-during-admission')
    expect(f.kernel.listWorkflowReviewIntents().filter((intent) => intent.n8nTask)).toEqual([])
  })
})
