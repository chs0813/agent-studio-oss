import { afterEach, describe, expect, it, vi } from 'vitest'
import { workflowDraftFromRecord } from '../../shared/agent-studio/studio-workflow-step-draft'
import { StudioWorkflowDraftWriteSchema } from '../../shared/agent-studio/studio-workflow-authoring'
import { emptyDirectoryGovernance } from '../../shared/managed-agent-directory-types'
import { MEDIA_TEMPLATE, workshopFixture } from './studio-workshop-template.fixture'
import {
  mediaWorkshopBinding,
  mediaWorkshopRoles,
  mediaWorkshopUnit
} from './media-workshop-template'

describe('original template provenance and retry boundaries', () => {
  const fixtures: ReturnType<typeof workshopFixture>[] = []
  const fixture = () => {
    const f = workshopFixture()
    fixtures.push(f)
    return f
  }
  afterEach(() => {
    vi.restoreAllMocks()
    for (const f of fixtures.splice(0)) {
      f.repository.close()
    }
  })

  it('creates the original structural root and approved department together in a truly empty directory', () => {
    const f = fixture()
    const preview = f.service.preview({ templateRef: MEDIA_TEMPLATE })
    expect(preview.items).toContainEqual(
      expect.objectContaining({
        kind: 'organization_root',
        operation: 'create'
      })
    )
    const result = f.service.activate(f.request())
    expect(result.status).toBe('applied')
    const units = f.directory.snapshot().organizationUnits ?? []
    expect(units.filter((unit) => unit.kind === 'group')).toHaveLength(1)
    expect(units.filter((unit) => unit.kind === 'department')).toHaveLength(1)
    expect(f.save).toHaveBeenCalledTimes(1)
    expect(f.agents.getInstances()).toEqual([])
  })

  it('rejects a malformed nonempty organization before creating a workflow or writing structure', () => {
    const f = fixture()
    f.state.studioDirectoryGovernance = {
      ...emptyDirectoryGovernance(),
      organizationUnits: [{ id: 'orphan', name: 'Orphan', kind: 'department', parentId: null }]
    }
    expect(() => f.service.preview({ templateRef: MEDIA_TEMPLATE })).toThrow(
      'managed_agent_structure_group_root_required'
    )
    expect(f.workflows.list()).toEqual([])
    expect(f.save).not.toHaveBeenCalled()
  })

  it('rejects renderer-forged organization provenance without changing original owners', () => {
    const f = fixture()
    const binding = mediaWorkshopBinding()
    const unitId = 'studio-workshop:ai-media-operations:v1'
    expect(() =>
      f.directory.saveStructure({
        expectedRevision: 0,
        organizationUnits: [mediaWorkshopUnit(unitId, binding, 0)],
        roles: mediaWorkshopRoles(unitId, binding),
        structurePositions: [],
        appointments: []
      })
    ).toThrow('studio_workshop_binding_owner_required')
    expect(f.state.automations).toEqual([])
  })

  it('retains original organization binding when an ordinary edit omits it', () => {
    const f = fixture()
    f.service.activate(f.request())
    const before = f.directory.snapshot()
    f.directory.saveStructure({
      expectedRevision: before.revision,
      organizationUnits: before.organizationUnits?.map(
        ({ workshopTemplate: _binding, ...unit }) => unit
      ),
      roles: before.roles,
      structurePositions: before.structurePositions,
      appointments: []
    })
    expect(
      f.directory.snapshot().organizationUnits?.find((unit) => unit.kind === 'department')
        ?.workshopTemplate
    ).toEqual(
      before.organizationUnits?.find((unit) => unit.kind === 'department')?.workshopTemplate
    )
  })

  it('keeps provenance private to the original workflow writer and retains it through normal edits', () => {
    const f = fixture()
    const first = f.service.activate(f.request())
    const original = f.workflows.get({ workflowId: first.workflow.workflowId })
    if (!original) {
      throw new Error('missing_fixture_workflow')
    }
    const draft = workflowDraftFromRecord(original)
    expect(
      StudioWorkflowDraftWriteSchema.safeParse({
        ...draft,
        workshopOrigin: original.definition.workshopOrigin
      }).success
    ).toBe(false)
    const edited = f.workflows.saveDraft({ ...draft, title: 'User edit' })
    expect(edited.definition.workshopOrigin).toEqual(original.definition.workshopOrigin)
  })

  it('returns original applied facts on a lost-response retry without any further writes', () => {
    const f = fixture()
    const request = f.request()
    const first = f.service.activate(request)
    const saveCount = f.save.mock.calls.length
    const repeated = f.service.activate(request)
    expect(repeated).toEqual(first)
    expect(f.save).toHaveBeenCalledTimes(saveCount)
    expect(f.workflows.list()).toHaveLength(1)
  })

  it('retains appointments of an existing Agent through repeated configuration', () => {
    const f = fixture()
    const agent = f.agents.upsert({
      id: 'existing-fixture-agent',
      displayName: 'Existing',
      system: 'codex',
      workspaceId: 'fixture-folder',
      workspacePath: null,
      createdAt: '2026-11-01T00:00:00Z',
      lastOpenedAt: null,
      tabId: null
    })
    const first = f.service.activate(f.request())
    const current = f.directory.snapshot()
    const unit = current.organizationUnits?.find((item) => item.id === first.organization.unitId)
    if (!unit?.leadRoleId) {
      throw new Error('missing_fixture_lead')
    }
    f.directory.saveStructure({
      expectedRevision: current.revision,
      organizationUnits: current.organizationUnits,
      roles: current.roles,
      structurePositions: current.structurePositions ?? [],
      appointments: [{ roleId: unit.leadRoleId, projectId: null, agentIds: [agent.id] }]
    })
    const appointments = f.directory.snapshot().profiles
    const instances = f.agents.getInstances()
    f.service.activate(f.request())
    expect(f.directory.snapshot().profiles).toEqual(appointments)
    expect(f.agents.getInstances()).toEqual(instances)
    expect(instances).toHaveLength(1)
  })
})
