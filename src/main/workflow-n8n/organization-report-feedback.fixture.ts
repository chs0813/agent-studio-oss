import { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import type { OrganizationTaskFeedbackRoute } from '../../shared/studio-organization-task'
import { reviewTaskFixture } from './n8n-review-task.fixture'

export async function organizationReportFixture(rules: OrganizationTaskFeedbackRoute[]) {
  let clock = new Date('2026-10-08T10:00:00Z')
  let readResult: (reference: unknown) => string | null = () => null
  const directory: StudioOrganizationSnapshot = {
    schemaVersion: 1,
    directoryRevision: 3,
    organizationUnits: [],
    roles: [
      { id: 'lead', name: 'Lead', responsibilities: '', primaryAgentId: 'coordinator' },
      { id: 'dev', name: 'Dev', responsibilities: '', managerRoleId: 'lead' },
      { id: 'review', name: 'Review', responsibilities: '', managerRoleId: 'lead' }
    ],
    agents: []
  }
  const f = reviewTaskFixture({
    organization: () => directory,
    readResult: (ref) => readResult(ref),
    now: () => clock
  })
  clock = new Date(f.now)
  directory.agents = f.agents.map((agent) => ({
    agentId: agent.id,
    displayName: agent.id,
    system: agent.system,
    workspaceId: agent.workspaceId,
    assignments: [
      {
        projectId: 'project',
        roleIds: [agent.id === 'executor' ? 'dev' : agent.id === 'reviewer' ? 'review' : 'lead']
      }
    ]
  }))
  const plane = new WorkflowDataPlane({
    repository: f.kernel,
    agents: { getManagedAgentInstances: () => f.agents }
  })
  readResult = (reference) => plane.readProviderResultMaterialization(reference)
  const grant = f.grants.issue({
    roomId: f.room.id,
    agentId: 'coordinator',
    purpose: 'review_coordination',
    maxRoundTrips: 1,
    idempotencyKey: 'configured-reporting',
    organizationTasks: {
      projectId: 'project',
      coordinatorRoleId: 'lead',
      executorRoleIds: ['dev'],
      reviewerRoleIds: ['review'],
      maxRework: 2,
      feedbackRoutes: rules
    }
  })
  const version = f.kernel.getGrant(grant.grantId)!.versionHash
  const task = await f.tasks.createFromAgent(f.taskRequest, {
    assertCurrent: () => {},
    evidence: {
      grantId: grant.grantId,
      grantVersion: version,
      directoryRevision: 3,
      projectId: 'project',
      coordinatorRoleId: 'lead',
      executorRoleId: 'dev',
      reviewerRoleId: 'review',
      requestHash: `sha256:${'a'.repeat(64)}`,
      feedbackRoutes: rules.map(({ targetRoleIds, ...rule }) => ({
        ...rule,
        targets: targetRoleIds.map((roleId) => ({
          roleId,
          agentId: roleId === 'lead' ? 'coordinator' : roleId === 'review' ? 'reviewer' : 'executor'
        }))
      }))
    }
  })
  const dispatched = await f.dispatcher.dispatch({
    assertCurrent: () => {},
    authorization: {
      ...f.call.authorization,
      roomId: f.room.id,
      grantId: grant.grantId,
      grantVersion: version
    },
    request: {
      contractId: task.contractId,
      round: 0,
      grantId: grant.grantId,
      idempotencyKey: 'report-round-0'
    }
  })
  const notices = () =>
    f.rooms
      .listEvents(f.room.id, { limit: 100 })
      .events.filter((event) => event.body?.startsWith('Configured feedback:'))
  return {
    ...f,
    task,
    grant,
    directory,
    runId: dispatched.workflowRunId!,
    notices,
    advance: (seconds: number) => {
      clock = new Date(clock.getTime() + seconds * 1000)
    }
  }
}
