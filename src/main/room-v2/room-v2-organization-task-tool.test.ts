import { describe, expect, it, vi } from 'vitest'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import type { N8nReviewTaskView } from '../../shared/workflow-n8n-review-task'
import { roomToolFixture } from './room-v2-agent-tool.fixture'

const snapshot: StudioOrganizationSnapshot = {
  schemaVersion: 1,
  directoryRevision: 8,
  organizationUnits: [],
  roles: ['lead', 'dev', 'review'].map((id, index) => ({
    id,
    name: id,
    responsibilities: '',
    primaryAgentId: ['a', 'b', 'c'][index]
  })),
  agents: ['a', 'b', 'c'].map((agentId, index) => ({
    agentId,
    displayName: agentId,
    // The reviewer is on a different system from the executor, as Studio requires.
    system: agentId === 'c' ? ('claude' as const) : ('codex' as const),
    workspaceId: 'workspace',
    assignments: [{ projectId: 'project', roleIds: [['lead'], ['dev'], ['review']][index] }]
  }))
}
const result: N8nReviewTaskView = {
  contractId: 'contract',
  projectId: 'project',
  roomId: 'room-a',
  title: 'Task',
  coordinatorAgentId: 'a',
  executorAgentId: 'b',
  reviewerAgentId: 'c',
  round: 0,
  maxRework: 2,
  intentStatus: 'pending',
  workflowRunId: null,
  runStatus: null,
  contractStatus: null,
  workflowId: null,
  executionId: null,
  engineConnectionId: null,
  error: null
}
const request = {
  grantId: '',
  executorRoleId: 'dev',
  reviewerRoleId: 'review',
  title: 'Task',
  prompt: 'Implement task',
  reviewCriteria: 'Review task',
  maxRework: 2,
  idempotencyKey: 'request'
}

async function fixture(feedback = false) {
  const createFromAgent = vi.fn(async (_input, admission) => {
    admission.assertCurrent()
    return result
  })
  const get = vi.fn(() => result)
  let current: StudioOrganizationSnapshot = feedback
    ? {
        ...snapshot,
        roles: [
          ...snapshot.roles,
          { id: 'support', name: 'Custom support', responsibilities: '', primaryAgentId: 'c' },
          { id: 'empty-team', name: 'Vacant team', responsibilities: '' }
        ],
        agents: snapshot.agents.map((agent) =>
          agent.agentId === 'c'
            ? {
                ...agent,
                assignments: [{ projectId: 'project', roleIds: ['review', 'support'] }]
              }
            : agent
        )
      }
    : snapshot
  const f = await roomToolFixture(
    undefined,
    undefined,
    undefined,
    () => current,
    () => ({ createFromAgent, get })
  )
  f.runtime.repository.putMember({
    schemaVersion: 2,
    roomId: 'room-a',
    agentId: 'c',
    role: 'member',
    status: 'active',
    joinedAt: new Date().toISOString()
  })
  const grant = f.runtime.issueOperatorGrant({
    roomId: 'room-a',
    agentId: 'a',
    maxRoundTrips: 20,
    purpose: 'review_coordination',
    idempotencyKey: 'human-scope',
    organizationTasks: {
      projectId: 'project',
      coordinatorRoleId: 'lead',
      executorRoleIds: ['dev'],
      reviewerRoleIds: ['review'],
      ...(feedback
        ? {
            feedbackRoutes: [
              {
                id: 'failure-rule',
                event: 'execution_failed' as const,
                targetRoleIds: ['support', 'empty-team']
              }
            ]
          }
        : {}),
      maxRework: 2
    }
  })
  return {
    ...f,
    createFromAgent,
    get,
    grant,
    setSnapshot: (next: StudioOrganizationSnapshot) => {
      current = next
    }
  }
}

describe('native protocol organization task intake', () => {
  it('maps configured roles, authenticates the caller, and supplies the same service with no grant creation', async () => {
    const f = await fixture()
    const response = await f.peer.call(f.session('a'), 'studio_create_review_task', {
      ...request,
      grantId: f.grant.grantId
    })
    expect(response.success).toBe(true)
    expect(f.createFromAgent).toHaveBeenCalledTimes(1)
    expect(f.createFromAgent.mock.calls[0][0]).toMatchObject({
      coordinatorAgentId: 'a',
      executorAgentId: 'b',
      reviewerAgentId: 'c',
      projectId: 'project',
      roomId: 'room-a'
    })
    expect(f.createFromAgent.mock.calls[0][1].evidence).toMatchObject({
      directoryRevision: 8,
      coordinatorRoleId: 'lead',
      executorRoleId: 'dev',
      reviewerRoleId: 'review',
      grantId: f.grant.grantId
    })
    expect(
      f.kernel.listGrants({ kind: 'room', id: 'room-a' }, 'a').filter((g) => g.status === 'active')
    ).toHaveLength(1)
  })

  it('resolves custom feedback roles and preserves a vacant notification role without blocking task intake', async () => {
    const f = await fixture(true)
    const response = await f.peer.call(f.session('a'), 'studio_create_review_task', {
      ...request,
      grantId: f.grant.grantId
    })
    expect(response.success).toBe(true)
    expect(f.createFromAgent.mock.calls[0][1].evidence.feedbackRoutes).toEqual([
      {
        id: 'failure-rule',
        event: 'execution_failed',
        targets: [
          { roleId: 'support', agentId: 'c' },
          { roleId: 'empty-team', agentId: null, reason: 'role_vacant' }
        ]
      }
    ])
  })

  it('rejects identity injection, out-of-scope roles, absent policy and revoked authority', async () => {
    const f = await fixture()
    for (const change of [
      { coordinatorAgentId: 'b' },
      { grantId: 'grant-a' },
      { reviewerRoleId: 'lead' }
    ]) {
      const response = await f.peer.call(f.session('a'), 'studio_create_review_task', {
        ...request,
        grantId: f.grant.grantId,
        ...change
      })
      expect(response.success).toBe(false)
    }
    f.runtime.revokeOperatorGrant({ roomId: 'room-a', grantId: f.grant.grantId })
    expect(
      (
        await f.peer.call(f.session('a'), 'studio_create_review_task', {
          ...request,
          grantId: f.grant.grantId
        })
      ).success
    ).toBe(false)
    expect(f.createFromAgent).not.toHaveBeenCalled()
  })

  it('reports ambiguous roles and refuses a changed directory during asynchronous admission', async () => {
    const f = await fixture()
    f.setSnapshot({
      ...snapshot,
      roles: snapshot.roles.map((role) => ({ ...role, primaryAgentId: null })),
      agents: snapshot.agents.map((agent) => ({
        ...agent,
        assignments: [{ projectId: 'project', roleIds: ['lead', 'dev', 'review'] }]
      }))
    })
    expect(
      (
        await f.peer.call(f.session('a'), 'studio_create_review_task', {
          ...request,
          grantId: f.grant.grantId
        })
      ).success
    ).toBe(false)
    f.setSnapshot(snapshot)
    f.createFromAgent.mockImplementationOnce(async (_input, admission) => {
      f.setSnapshot({ ...snapshot, directoryRevision: 9 })
      admission.assertCurrent()
      return result
    })
    expect(
      (
        await f.peer.call(f.session('a'), 'studio_create_review_task', {
          ...request,
          grantId: f.grant.grantId
        })
      ).success
    ).toBe(false)
  })
})
