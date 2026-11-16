import { expect, it } from 'vitest'
import { studioToolProject } from './studio-tool-project'
import { departmentDirectory, organizationOf } from '../studio-tickets/studio-ticket.fixture'

it('scopes hiring to the actual requesting department, ignoring conversation and model arguments', () => {
  const organization = organizationOf(departmentDirectory('dev-room'))
  organization.organizationUnits = organization.organizationUnits.map((unit) =>
    unit.id === 'dev' ? { ...unit, projectId: 'web' } : unit
  )
  const input = {
    tool: 'studio_request_hire',
    arguments: { unitId: 'forged', projectId: 'forged' },
    defaultProjectId: 'conversation',
    organization,
    tickets: []
  }
  expect(
    studioToolProject({
      ...input,
      resourceProjects: { caller: { agentId: 'lead', roomId: 'dev-room' } }
    })
  ).toBe('web')
  expect(
    studioToolProject({
      ...input,
      resourceProjects: { caller: { agentId: 'eng', roomId: 'dev-room' } }
    })
  ).toBeNull()
  expect(
    studioToolProject({
      ...input,
      resourceProjects: { caller: { agentId: 'lead', roomId: 'other-room' } }
    })
  ).toBeNull()
  expect(studioToolProject(input)).toBeNull()
})

it.each(['studio_list_approvals', 'studio_decide_approval'])(
  'uses the original approval record for %s scope instead of conversation or supplied project',
  (tool) => {
    const input = {
      tool,
      arguments: { roomId: 'source-room', attentionId: 'approval', projectId: 'forged' },
      defaultProjectId: 'conversation',
      organization: { roles: [], organizationUnits: [] },
      tickets: []
    }
    expect(
      studioToolProject({
        ...input,
        resourceProjects: {
          approval: (roomId, attentionId) =>
            roomId === 'source-room' && attentionId === 'approval' ? 'resource' : null
        }
      })
    ).toBe('resource')
    expect(studioToolProject(input)).toBeNull()
  }
)

it.each(['studio_read_discussion_report', 'studio_approve_discussion_report'])(
  'takes %s scope from the original report Room instead of the private conversation',
  (tool) => {
    expect(
      studioToolProject({
        tool,
        arguments: { roomId: 'project-room', eventId: 'report' },
        defaultProjectId: 'private-project',
        organization: {
          roles: [],
          organizationUnits: [
            {
              id: 'project-unit',
              name: 'Project',
              kind: 'department',
              parentId: null,
              leadRoleId: 'lead',
              roomId: 'project-room',
              projectId: 'report-project'
            }
          ]
        },
        tickets: []
      })
    ).toBe('report-project')
  }
)

it.each(['studio_staffing_overview', 'studio_propose_staffing', 'studio_submit_proposal'])(
  'treats %s as global staffing rather than borrowing a conversation project',
  (tool) => {
    expect(
      studioToolProject({
        tool,
        arguments: { projectId: 'forged' },
        defaultProjectId: 'conversation',
        organization: { roles: [], organizationUnits: [] },
        tickets: []
      })
    ).toBeNull()
  }
)

it('uses automation logical project scope and leaves missing workflow ownership unconfirmed', () => {
  const input = {
    tool: 'studio_run_workflow',
    arguments: { automationId: 'automation', projectId: 'forged' },
    defaultProjectId: 'caller',
    organization: { roles: [], organizationUnits: [] },
    tickets: [],
    workflowProject: (id: string) => (id === 'automation' ? 'workflow-project' : null)
  }
  expect(studioToolProject(input)).toBe('workflow-project')
  expect(studioToolProject({ ...input, workflowProject: undefined })).toBeNull()
  expect(studioToolProject({ ...input, workflowProject: () => null })).toBeNull()
})

it.each(['studio_create_review_task', 'workflow_review_dispatch_round', 'workflow_review_deliver'])(
  'takes %s project scope from the original grant instead of caller or model context',
  (tool) => {
    const base = {
      tool,
      arguments: { grantId: 'grant', projectId: 'forged' },
      defaultProjectId: 'caller',
      organization: { roles: [], organizationUnits: [] },
      tickets: []
    }
    const resourceProjects = {
      grant: (id: string) => (id === 'grant' ? 'resource' : null),
      contract: () => null
    }
    expect(studioToolProject({ ...base, resourceProjects })).toBe('resource')
    expect(studioToolProject(base)).toBeNull()
    expect(
      studioToolProject({
        ...base,
        resourceProjects,
        arguments: { grantId: 'missing', projectId: 'forged' }
      })
    ).toBeNull()
  }
)

it('takes review task reads from their original contract and refreshes source facts', () => {
  let project = 'resource'
  const input = {
    tool: 'studio_get_review_task',
    arguments: { contractId: 'contract', projectId: 'forged' },
    defaultProjectId: 'caller',
    organization: { roles: [], organizationUnits: [] },
    tickets: [],
    resourceProjects: {
      grant: () => null,
      contract: (id: string) => (id === 'contract' ? project : null)
    }
  }
  expect(studioToolProject(input)).toBe('resource')
  project = 'moved'
  expect(studioToolProject(input)).toBe('moved')
  expect(studioToolProject({ ...input, arguments: { contractId: 'missing' } })).toBeNull()
})

it('uses the target ticket project instead of the caller cwd or a model-provided project', () => {
  const base = {
    tool: 'studio_review_ticket',
    arguments: { ticketId: 'ticket', projectId: 'forged' },
    defaultProjectId: 'caller',
    organization: { roles: [], organizationUnits: [] },
    tickets: [{ ticketId: 'ticket', projectId: 'actual' }]
  }
  expect(studioToolProject(base)).toBe('actual')
  expect(studioToolProject({ ...base, tickets: [] })).toBeNull()
  expect(studioToolProject({ ...base, arguments: { projectId: 'forged' } })).toBeNull()
})

it('resolves department ownership uniquely and leaves unknown resource scope unconfirmed', () => {
  const unit = {
    id: 'dev',
    kind: 'department' as const,
    name: '开发',
    parentId: null,
    projectId: 'actual'
  }
  const base = {
    tool: 'studio_assign_ticket',
    arguments: { department: '开发', projectId: 'forged' },
    defaultProjectId: 'caller',
    organization: { roles: [], organizationUnits: [unit] },
    tickets: []
  }
  expect(studioToolProject(base)).toBe('actual')
  expect(
    studioToolProject({
      ...base,
      organization: { roles: [], organizationUnits: [unit, { ...unit, id: 'duplicate' }] }
    })
  ).toBeNull()
  expect(studioToolProject({ ...base, tool: 'studio_get_organization' })).toBe('caller')
})
