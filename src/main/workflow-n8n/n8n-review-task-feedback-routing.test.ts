import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { describe, expect, it } from 'vitest'
import { reviewTaskFixture } from './n8n-review-task.fixture'

async function fixture(
  vacant = false,
  hasActiveDelivery?: (roomId: string, agentId: string) => boolean
) {
  let organization: StudioOrganizationSnapshot
  const f = reviewTaskFixture({ hasActiveDelivery, organization: () => organization })
  organization = {
    schemaVersion: 1,
    directoryRevision: 3,
    organizationUnits: [
      {
        id: 'root',
        name: 'Group',
        kind: 'group',
        parentId: null,
        leadRoleId: 'lead',
        roomId: f.room.id
      },
      {
        id: 'department',
        name: 'Department',
        kind: 'department',
        parentId: 'root',
        leadRoleId: 'support',
        roomId: f.room.id
      }
    ],
    roles: [
      { id: 'lead', name: 'Lead', responsibilities: '', organizationUnitId: 'root' },
      {
        id: 'dev',
        name: 'Developer',
        responsibilities: '',
        organizationUnitId: 'department',
        managerRoleId: 'support'
      },
      { id: 'review', name: 'Review', responsibilities: '', organizationUnitId: 'department' },
      {
        id: 'support',
        name: 'Manager',
        responsibilities: '',
        organizationUnitId: 'department',
        managerRoleId: 'lead'
      },
      {
        id: 'quality-team',
        name: 'Quality',
        responsibilities: '',
        organizationUnitId: 'department'
      }
    ],
    agents: f.agents.map((agent) => ({
      agentId: agent.id,
      displayName: agent.displayName,
      system: agent.system,
      workspaceId: agent.workspaceId,
      assignments: [
        {
          projectId: 'project',
          roleIds:
            agent.id === 'coordinator'
              ? ['lead']
              : agent.id === 'executor'
                ? ['dev', 'quality-team']
                : vacant
                  ? ['review']
                  : ['review', 'support']
        }
      ]
    }))
  }
  const grant = f.grants.issue({
    roomId: f.room.id,
    agentId: 'coordinator',
    purpose: 'review_coordination',
    maxRoundTrips: 1,
    idempotencyKey: 'ongoing-with-operations',
    organizationTasks: {
      projectId: 'project',
      coordinatorRoleId: 'lead',
      executorRoleIds: ['dev'],
      reviewerRoleIds: ['review'],
      feedbackRoutes: [
        {
          id: 'failure-rule',
          event: 'execution_failed',
          targetRoleIds: ['support', 'quality-team']
        }
      ],
      maxRework: 2
    }
  })
  const envelope = f.kernel.getGrant(grant.grantId)!
  const task = await f.tasks.createFromAgent(f.taskRequest, {
    evidence: {
      grantId: grant.grantId,
      grantVersion: envelope.versionHash,
      directoryRevision: 3,
      projectId: 'project',
      coordinatorRoleId: 'lead',
      executorRoleId: 'dev',
      reviewerRoleId: 'review',
      feedbackRoutes: [
        {
          id: 'failure-rule',
          event: 'execution_failed',
          targets: [
            {
              roleId: 'support',
              agentId: vacant ? null : 'reviewer',
              ...(vacant ? { reason: 'role_vacant' } : {})
            },
            { roleId: 'quality-team', agentId: 'executor' }
          ]
        }
      ],
      requestHash: `sha256:${'a'.repeat(64)}`
    },
    assertCurrent: () => {}
  })
  const dispatched = await f.dispatcher.dispatch({
    authorization: {
      ...f.call.authorization,
      roomId: f.room.id,
      grantId: grant.grantId,
      grantVersion: envelope.versionHash
    },
    assertCurrent: () => {},
    request: {
      contractId: task.contractId,
      round: 0,
      grantId: grant.grantId,
      idempotencyKey: `${task.contractId}:round:0`
    }
  })
  const runId = dispatched.workflowRunId!
  return { ...f, task, grant, runId }
}

describe('configurable role feedback reuses Room and workflow owners', () => {
  it('records configured progress as system notifications without waking model turns', async () => {
    const f = await fixture()
    f.state.status = 'error'
    await f.authority.refresh(f.runId)
    f.deliver.mockClear()
    await f.tasks.reconcileFeedback()
    const notices = f.rooms
      .listEvents(f.room.id, { limit: 100 })
      .events.filter((event) => event.body?.startsWith('Configured feedback:'))
    expect(notices.length).toBeGreaterThan(0)
    expect(
      f.deliver.mock.calls.some(([event]) => notices.some((notice) => notice.id === event.id))
    ).toBe(false)
    expect(notices.every((event) => event.actor.kind === 'system')).toBe(true)
  })
  it('defers a busy supervisor notice without losing it or dispatching another task', async () => {
    let busy = true
    const f = await fixture(false, (_roomId, agentId) => busy && agentId === 'reviewer')
    f.state.status = 'error'
    await f.authority.refresh(f.runId)
    await f.tasks.reconcileFeedback()
    expect(
      f.deliver.mock.calls.filter(([event]) => event.subjectAgentId === 'reviewer')
    ).toHaveLength(0)
    expect(f.tasks.hasPendingFeedback()).toBe(true)
    busy = false
    await f.tasks.reconcileFeedback()
    expect(
      f.rooms
        .listEvents(f.room.id, { limit: 100 })
        .events.filter(
          (event) =>
            event.body?.startsWith('Configured feedback:') && event.subjectAgentId === 'reviewer'
        )
    ).toHaveLength(1)
    expect(
      f.deliver.mock.calls.some(([event]) => event.body?.startsWith('Configured feedback:'))
    ).toBe(false)
    expect(f.tasks.hasPendingFeedback()).toBe(false)
    expect(f.tasks.list()).toHaveLength(1)
    expect(f.tasks.list()[0].workflowRunId).toBe(f.runId)
  })
  it('records each configured progress notice independently of native wake availability', async () => {
    const f = await fixture()
    f.state.status = 'error'
    await f.authority.refresh(f.runId)
    f.deliver.mockImplementation(async (event) => {
      if (event.subjectAgentId === 'reviewer') {
        throw new Error('native_host_unavailable')
      }
      return {
        schemaVersion: 1,
        wakeId: 'wake',
        targetAgentId: event.subjectAgentId ?? 'coordinator',
        state: 'completed',
        attempt: 1,
        updatedAt: f.now
      }
    })
    await f.tasks.reconcileFeedback()
    expect(
      f.rooms
        .listEvents(f.room.id, { limit: 100 })
        .events.some(
          (event) =>
            event.body?.startsWith('Configured feedback:') && event.subjectAgentId === 'reviewer'
        )
    ).toBe(true)
    expect(
      f.deliver.mock.calls.some(([event]) => event.body?.startsWith('Configured feedback:'))
    ).toBe(false)
    expect(f.tasks.list()[0].error).toBeNull()
  })

  it('routes a failed execution only to the current supervisor, persists one incident and never relaunches', async () => {
    const f = await fixture()
    f.state.status = 'error'
    await f.authority.refresh(f.runId)
    expect(f.authority.get(f.runId)?.status).toBe('failed')
    const launches = f.kernel.listN8nReviewLaunches().length
    await f.tasks.reconcileFeedback()
    await f.tasks.reconcileFeedback()
    expect(f.tasks.list()[0].error).toBeNull()
    const notices = f.rooms
      .listEvents(f.room.id, { limit: 100 })
      .events.filter(
        (event) =>
          event.type === 'message' &&
          event.body?.startsWith('Configured feedback:') &&
          event.subjectAgentId === 'reviewer'
      )
    expect(notices).toHaveLength(1)
    expect(notices[0].body).toContain(f.task.contractId)
    expect(notices[0].body).toContain(f.runId)
    expect(notices[0].body).toContain('execution_failed')
    expect(
      f.rooms
        .listEvents(f.room.id, { limit: 100 })
        .events.filter(
          (event) =>
            event.type === 'message' &&
            event.body?.startsWith('Configured feedback:') &&
            event.subjectAgentId === 'executor'
        )
    ).toHaveLength(0)
    expect(notices[0].body).not.toContain(f.taskRequest.prompt)
    expect(f.deliver.mock.calls.some((call) => call[0].id === notices[0].id)).toBe(false)
    expect(f.kernel.listN8nReviewLaunches()).toHaveLength(launches)
    expect(f.kernel.listGrants({ kind: 'room', id: f.room.id }, 'coordinator')).toHaveLength(1)
  })

  it('escalates a vacant supervisor to the next reporting post without blocking the task', async () => {
    const f = await fixture(true)
    f.state.status = 'error'
    await f.authority.refresh(f.runId)
    await f.tasks.reconcileFeedback()
    expect(f.tasks.list()[0].error).toBeNull()
    const gaps = f.rooms
      .listEvents(f.room.id, { limit: 100 })
      .events.filter(
        (event) =>
          event.body?.startsWith('Configured feedback:') && event.subjectAgentId === 'coordinator'
      )
    expect(gaps).toHaveLength(1)
    expect(gaps[0].subjectAgentId).toBe('coordinator')
    expect(gaps[0].body).toContain(f.task.contractId)
    expect(
      f.deliver.mock.calls.some((call) => call[0].body?.includes('Configured role unavailable'))
    ).toBe(false)
  })

  it.each(['cancelled', 'running', 'success'])(
    'does not treat %s as an configured failure event',
    async (status) => {
      const f = await fixture()
      f.state.status = status
      await f.authority.refresh(f.runId)
      await f.tasks.reconcileFeedback()
      expect(
        f.rooms
          .listEvents(f.room.id, { limit: 100 })
          .events.some(
            (event) =>
              event.type === 'message' &&
              event.body?.startsWith('Configured feedback:') &&
              event.subjectAgentId === 'reviewer'
          )
      ).toBe(false)
    }
  )

  it('does not wake configured feedback targets after grant revocation or removal from the Room', async () => {
    const f = await fixture()
    f.state.status = 'error'
    await f.authority.refresh(f.runId)
    f.product.setMember({
      roomId: f.room.id,
      agentId: 'reviewer',
      present: false,
      idempotencyKey: 'ops-left'
    })
    await f.tasks.reconcileFeedback()
    expect(
      f.rooms
        .listEvents(f.room.id, { limit: 100 })
        .events.some(
          (event) =>
            event.type === 'message' &&
            event.body?.startsWith('Configured feedback:') &&
            event.subjectAgentId === 'reviewer'
        )
    ).toBe(false)
    f.grants.revoke({ roomId: f.room.id, grantId: f.grant.grantId })
    await f.tasks.reconcileFeedback()
    expect(f.tasks.list()[0].error).toBe('n8n_review_coordination_grant_unavailable')
  })
})
