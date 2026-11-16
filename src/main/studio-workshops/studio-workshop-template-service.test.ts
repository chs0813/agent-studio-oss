import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  emptyWorkflowDraft,
  workflowDraftFromRecord
} from '../../shared/agent-studio/studio-workflow-step-draft'
import { MEDIA_TEMPLATE, workshopFixture } from './studio-workshop-template.fixture'

describe('main-owned media workshop configuration', () => {
  const fixtures: ReturnType<typeof workshopFixture>[] = []
  const fixture = () => {
    const value = workshopFixture()
    fixtures.push(value)
    return value
  }
  afterEach(() => {
    vi.restoreAllMocks()
    for (const f of fixtures.splice(0)) {
      f.repository.close()
    }
  })

  it('previews without saving organization, workflows, automations or Agents', () => {
    const f = fixture()
    const preview = f.service.preview({ templateRef: MEDIA_TEMPLATE })
    expect(preview.items.filter((item) => item.kind === 'role')).toHaveLength(3)
    expect(preview.expectedWorkflowVersion).toBeNull()
    expect(f.save).not.toHaveBeenCalled()
    expect(f.workflows.list()).toEqual([])
    expect(f.agents.getInstances()).toEqual([])
    expect(f.state.automations).toEqual([])
  })

  it('rejects a stale directory preview before changing either owner', () => {
    const f = fixture()
    const request = f.request()
    f.directory.saveStructure({
      expectedRevision: request.expectedDirectoryRevision,
      organizationUnits: [],
      roles: [],
      structurePositions: [],
      appointments: []
    })
    expect(() => f.service.activate(request)).toThrow('studio_workshop_preview_stale')
    expect(f.workflows.list()).toEqual([])
    expect(f.save).not.toHaveBeenCalled()
  })

  it('creates one department, three vacant posts and three disabled Taipei routines without Agents', () => {
    const f = fixture()
    const result = f.service.activate(f.request())
    expect(result.errors).toEqual([])
    expect(result.status).toBe('applied')
    const directory = f.directory.snapshot()
    expect(directory.organizationUnits?.filter((unit) => unit.kind === 'department')).toHaveLength(
      1
    )
    expect(
      directory.roles.filter((role) => role.organizationUnitId === result.organization.unitId)
    ).toHaveLength(3)
    expect(directory.profiles).toEqual([])
    expect(f.agents.getInstances()).toEqual([])
    expect(f.state.automations).toHaveLength(3)
    expect(
      f.state.automations?.every((item) => !item.enabled && item.timezone === 'Asia/Taipei')
    ).toBe(true)
    const unit = directory.organizationUnits?.find((item) => item.kind === 'department')
    expect(unit?.leadRoleId).toBe(directory.roles.find((role) => role.name === '内容负责人')?.id)
    expect(unit?.routines?.every((routine) => !routine.enabled)).toBe(true)
    expect(result.workflow.lifecycle).toBe('published')
    const workflow = f.workflows.get({ workflowId: result.workflow.workflowId })
    expect(workflow?.definition.nodes.filter((node) => node.type === 'agent_task')).toHaveLength(4)
    expect(result.warnings).toContain('studio_workshop_project_required')
  })

  it('reuses original identities while preserving changed posts, draft and routine switches', () => {
    const f = fixture()
    const first = f.service.activate(f.request())
    const before = f.directory.snapshot()
    const current = f.workflows.get({ workflowId: first.workflow.workflowId })
    if (!current) {
      throw new Error('missing_fixture_workflow')
    }
    const edited = f.workflows.saveDraft({
      ...workflowDraftFromRecord(current),
      title: 'User draft'
    })
    f.directory.saveStructure({
      expectedRevision: before.revision,
      organizationUnits: before.organizationUnits?.map((unit) => ({
        ...unit,
        name: unit.kind === 'department' ? 'User department' : unit.name,
        routines: unit.routines?.map((routine) => ({ ...routine, enabled: true }))
      })),
      roles: before.roles.map((role) => ({ ...role, name: `${role.name} edited` })),
      structurePositions: before.structurePositions,
      appointments: []
    })
    const repeated = f.service.activate(f.request())
    expect(repeated.status).toBe('applied')
    expect(repeated.workflow).toEqual(first.workflow)
    expect(
      f.directory.snapshot().organizationUnits?.find((unit) => unit.kind === 'department')?.name
    ).toBe('User department')
    expect(f.directory.snapshot().roles.every((role) => role.name.endsWith(' edited'))).toBe(true)
    expect(f.state.automations?.every((item) => item.enabled)).toBe(true)
    expect(f.workflows.get({ workflowId: first.workflow.workflowId })).toEqual(edited)
    expect(f.workflows.list()).toHaveLength(1)
  })

  it('does not claim or overwrite a preexisting same-id workflow without owner provenance', () => {
    const f = fixture()
    const preview = f.service.preview({ templateRef: MEDIA_TEMPLATE })
    const workflowId = preview.items.find((item) => item.kind === 'workflow')?.id
    if (!workflowId) {
      throw new Error('missing_fixture_workflow_id')
    }
    const foreign = f.workflows.saveDraft({ ...emptyWorkflowDraft(), workflowId, title: 'Foreign' })
    expect(() => f.service.preview({ templateRef: MEDIA_TEMPLATE })).toThrow(
      'studio_workshop_workflow_origin_conflict'
    )
    expect(f.workflows.get({ workflowId })).toEqual(foreign)
    expect(f.save).not.toHaveBeenCalled()
  })

  it('reports published workflow truth after organization CAS failure and resumes without duplication', () => {
    const f = fixture()
    f.save.mockImplementationOnce(() => {
      throw new Error('managed_agent_directory_revision_conflict')
    })
    const partial = f.service.activate(f.request())
    expect(partial.status).toBe('partial')
    expect(partial.organization.unitId).toBeNull()
    expect(partial.workflow.lifecycle).toBe('published')
    expect(partial.errors).toEqual([
      { owner: 'organization', code: 'managed_agent_directory_revision_conflict' }
    ])
    const completed = f.service.activate(f.request())
    expect(completed.status).toBe('applied')
    expect(completed.workflow).toEqual(partial.workflow)
    expect(f.workflows.list()).toHaveLength(1)
    expect(
      f.directory.snapshot().organizationUnits?.filter((unit) => unit.kind === 'department')
    ).toHaveLength(1)
  })

  it('keeps a modified owned draft and reports that immutable publication still needs attention', () => {
    const f = fixture()
    vi.spyOn(f.workflows, 'publish').mockImplementationOnce(() => {
      throw new Error('fixture_publish_failed')
    })
    const partial = f.service.activate(f.request())
    const current = f.workflows.get({ workflowId: partial.workflow.workflowId })
    if (!current) {
      throw new Error('missing_fixture_workflow')
    }
    const changed = f.workflows.saveDraft({
      ...workflowDraftFromRecord(current),
      title: 'Keep draft'
    })
    const retried = f.service.activate(f.request())
    expect(retried.status).toBe('partial')
    expect(retried.workflow.lifecycle).toBe('draft')
    expect(retried.errors).toContainEqual({
      owner: 'workflow',
      code: 'studio_workshop_workflow_draft_modified'
    })
    expect(f.workflows.get({ workflowId: partial.workflow.workflowId })).toEqual(changed)
  })

  it('leaves the original directory, Agents and automation projection rolled back after a flush failure', () => {
    const f = fixture()
    f.callbacks.flushOrThrow.mockImplementationOnce(() => {
      throw new Error('fixture_flush_failed')
    })
    const result = f.service.activate(f.request())
    expect(result.status).toBe('partial')
    expect(result.workflow.lifecycle).toBe('published')
    expect(
      f.directory.snapshot().organizationUnits?.filter((unit) => unit.kind === 'department') ?? []
    ).toEqual([])
    expect(f.agents.getInstances()).toEqual([])
    expect(f.state.automations).toEqual([])
  })

  it('rejects unknown templates and arbitrary organization payloads', () => {
    const f = fixture()
    expect(() => f.service.preview({ templateRef: { id: 'foreign-plugin', version: 1 } })).toThrow(
      'studio_workshop_template_unknown'
    )
    expect(() => f.service.activate({ ...f.request(), organizationUnits: [] })).toThrow()
    expect(f.workflows.list()).toEqual([])
  })
})
