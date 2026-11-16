import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import {
  StudioWorkshopActivateRequestSchema,
  StudioWorkshopPreviewRequestSchema,
  type StudioWorkshopBinding,
  type StudioWorkshopActivation,
  type StudioWorkshopBindingWrite,
  type StudioWorkshopPreview
} from '../../shared/studio-workshop-template'
import type { WorkflowDefinitionV2Record } from '../../shared/agent-studio/workflow-v2-types'
import type { WorkflowV2DefinitionService } from '../workflow-v2/workflow-v2-definition-service'
import { readWorkshopPlan, workshopWarnings } from './studio-workshop-template-plan'
import { mediaWorkshopRoles, mediaWorkshopUnit } from './media-workshop-template'
import { isUnmodifiedMediaDraft, mediaWorkshopWorkflow } from './media-workshop-workflow'

export type WorkshopChange = {
  kind: 'organization' | 'workflow'
  objectId: string
  state: string
  reason: 'media_workshop_template'
}

type WorkshopPlan = ReturnType<typeof readWorkshopPlan>
type WorkshopError = StudioWorkshopActivation['errors'][number]

function ownerError(owner: WorkshopError['owner'], error: unknown): WorkshopError {
  const message = error instanceof Error ? error.message : ''
  return {
    owner,
    code: /^[a-z0-9_]+$/.test(message) ? message : 'studio_workshop_owner_failed'
  }
}

export type StudioWorkshopTemplateDeps = {
  store: {
    getManagedAgentDirectory(): ManagedAgentDirectorySnapshot
    saveManagedAgentStructure(
      input: unknown,
      binding?: StudioWorkshopBindingWrite
    ): ManagedAgentDirectorySnapshot
  }
  workflows: Pick<WorkflowV2DefinitionService, 'get' | 'saveWorkshopTemplateDraft' | 'publish'>
  recordChange?: (change: WorkshopChange) => boolean
}

/** Configuration only. Original v2 execution, tickets, appointments and scheduling stay with owners. */
export class StudioWorkshopTemplateService {
  constructor(private readonly deps: StudioWorkshopTemplateDeps) {}

  preview(input: unknown): StudioWorkshopPreview {
    const request = StudioWorkshopPreviewRequestSchema.parse(input)
    return readWorkshopPlan(
      this.deps.store.getManagedAgentDirectory(),
      this.deps.workflows,
      request.templateRef
    ).preview
  }

  activate(input: unknown): StudioWorkshopActivation {
    const request = StudioWorkshopActivateRequestSchema.parse(input)
    const plan = readWorkshopPlan(
      this.deps.store.getManagedAgentDirectory(),
      this.deps.workflows,
      request.templateRef
    )
    if (
      request.expectedDirectoryRevision !== plan.directory.revision ||
      request.expectedWorkflowVersion !== (plan.latest?.definition.version ?? null)
    ) {
      // A lost-response retry may read already-applied facts; stale inputs never authorize writes.
      if (plan.unit && plan.boundWorkflow) {
        return this.result(plan, [], plan.preview.warnings)
      }
      throw new Error('studio_workshop_preview_stale')
    }
    const errors: WorkshopError[] = []
    const warnings = [...plan.preview.warnings]
    let workflow = plan.boundWorkflow ?? plan.latest
    try {
      if (!workflow) {
        workflow = this.deps.workflows.saveWorkshopTemplateDraft(
          mediaWorkshopWorkflow(plan.binding),
          plan.origin
        )
        this.record('workflow', workflow.definition.workflowId, 'draft_saved', warnings)
      }
      if (workflow.definition.lifecycle === 'draft') {
        if (isUnmodifiedMediaDraft(workflow, plan.binding)) {
          workflow = this.deps.workflows.publish({
            workflowId: workflow.definition.workflowId,
            expectedVersion: workflow.definition.version
          })
          this.record('workflow', workflow.definition.workflowId, 'published', warnings)
        } else {
          errors.push({ owner: 'workflow', code: 'studio_workshop_workflow_draft_modified' })
        }
      } else if (workflow.definition.lifecycle !== 'published') {
        errors.push({ owner: 'workflow', code: 'studio_workshop_workflow_not_published' })
      }
    } catch (error) {
      errors.push(ownerError('workflow', error))
      return this.result(plan, errors, warnings)
    }
    const binding: StudioWorkshopBinding = {
      ...plan.binding,
      workflow: {
        workflowId: workflow.definition.workflowId,
        version: workflow.definition.lifecycle === 'published' ? workflow.definition.version : null
      }
    }
    const bindingChanged = JSON.stringify(binding) !== JSON.stringify(plan.binding)
    if (!plan.unit || bindingChanged) {
      try {
        const unit = plan.unit
          ? { ...plan.unit, workshopTemplate: binding }
          : { ...mediaWorkshopUnit(plan.unitId, binding, Date.now()), parentId: plan.root.id }
        this.deps.store.saveManagedAgentStructure(
          {
            expectedRevision: plan.directory.revision,
            organizationUnits: plan.unit
              ? plan.directory.organizationUnits?.map((item) => (item.id === unit.id ? unit : item))
              : [
                  ...(plan.createRoot ? [plan.root] : []),
                  ...(plan.directory.organizationUnits ?? []),
                  unit
                ],
            roles: plan.unit
              ? plan.directory.roles
              : [
                  ...plan.directory.roles,
                  ...mediaWorkshopRoles(plan.unitId, binding, plan.root.leadRoleId ?? null)
                ],
            structurePositions: plan.directory.structurePositions ?? [],
            appointments: []
          },
          { unitId: unit.id, binding }
        )
        this.record('organization', unit.id, 'configured', warnings)
      } catch (error) {
        errors.push(ownerError('organization', error))
      }
    }
    return this.result(plan, errors, warnings)
  }

  private result(
    plan: WorkshopPlan,
    errors: WorkshopError[],
    warnings: string[]
  ): StudioWorkshopActivation {
    const directory = this.deps.store.getManagedAgentDirectory()
    const unit = directory.organizationUnits?.find((item) => item.id === plan.unitId)
    let workflow: WorkflowDefinitionV2Record | null
    let unverifiable = false
    try {
      const bound = unit?.workshopTemplate?.workflow
      workflow = bound?.version
        ? this.deps.workflows.get(bound)
        : this.deps.workflows.get({ workflowId: plan.binding.workflow.workflowId })
    } catch {
      workflow = null
      unverifiable = true
      errors.push({ owner: 'workflow', code: 'studio_workshop_workflow_read_unavailable' })
    }
    const actualWarnings = workshopWarnings(directory, plan.unitId, plan.binding)
    if (actualWarnings.some((code) => code.endsWith('_reference_missing'))) {
      errors.push({ owner: 'organization', code: 'studio_workshop_bound_reference_missing' })
    }
    return {
      status: errors.length ? 'partial' : 'applied',
      organization: { unitId: unit?.id ?? null, revision: directory.revision },
      workflow: {
        workflowId: plan.binding.workflow.workflowId,
        version: workflow?.definition.version ?? null,
        lifecycle: workflow?.definition.lifecycle ?? (unverifiable ? 'unverifiable' : 'missing')
      },
      errors,
      warnings: [...new Set([...warnings, ...actualWarnings])]
    }
  }

  private record(
    kind: WorkshopChange['kind'],
    objectId: string,
    state: string,
    warnings: string[]
  ): void {
    if (!this.deps.recordChange) {
      return
    }
    try {
      if (!this.deps.recordChange({ kind, objectId, state, reason: 'media_workshop_template' })) {
        warnings.push('studio_workshop_event_owner_unavailable')
      }
    } catch {
      warnings.push('studio_workshop_event_owner_unavailable')
    }
  }
}
