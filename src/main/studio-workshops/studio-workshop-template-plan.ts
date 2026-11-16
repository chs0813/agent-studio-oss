import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type {
  StudioWorkshopBinding,
  StudioWorkshopPreview,
  StudioWorkshopTemplateRef
} from '../../shared/studio-workshop-template'
import type { WorkflowV2DefinitionService } from '../workflow-v2/workflow-v2-definition-service'
import {
  MEDIA_WORKSHOP_REF,
  MEDIA_WORKSHOP_UNIT_ID,
  mediaWorkshopBinding,
  mediaWorkshopRoles,
  mediaWorkshopUnit
} from './media-workshop-template'
import { isUnmodifiedMediaDraft } from './media-workshop-workflow'
import { assertDirectoryStructure } from '../../shared/managed-agent-structure-validation'
import { defaultStudioOrganizationRoot } from '../studio-tickets/studio-department-create'

export function readWorkshopPlan(
  directory: ManagedAgentDirectorySnapshot,
  workflows: Pick<WorkflowV2DefinitionService, 'get'>,
  templateRef: StudioWorkshopTemplateRef
) {
  if (
    templateRef.id !== MEDIA_WORKSHOP_REF.id ||
    templateRef.version !== MEDIA_WORKSHOP_REF.version
  ) {
    throw new Error('studio_workshop_template_unknown')
  }
  assertDirectoryStructure(directory)
  const matches = (directory.organizationUnits ?? []).filter(
    (unit) => unit.workshopTemplate?.templateRef.id === templateRef.id
  )
  if (matches.length > 1) {
    throw new Error('studio_workshop_binding_duplicate')
  }
  const unit = matches[0]
  if (unit && unit.workshopTemplate?.templateRef.version !== templateRef.version) {
    throw new Error('studio_workshop_template_version_conflict')
  }
  const unitId = unit?.id ?? MEDIA_WORKSHOP_UNIT_ID
  const existingRoot = directory.organizationUnits?.find(
    (item) => item.kind === 'group' && item.parentId === null
  )
  const createRoot = !directory.organizationUnits?.length
  const root = existingRoot ?? defaultStudioOrganizationRoot()
  const binding = unit?.workshopTemplate ?? mediaWorkshopBinding(unitId)
  if (!unit && directory.organizationUnits?.some((item) => item.id === unitId)) {
    throw new Error('studio_workshop_unit_origin_conflict')
  }
  if (
    !unit &&
    Object.values(binding.roleIds).some((id) => directory.roles.some((role) => role.id === id))
  ) {
    throw new Error('studio_workshop_role_origin_conflict')
  }
  const latest = workflows.get({ workflowId: binding.workflow.workflowId })
  const origin = { templateRef, unitId }
  if (latest && JSON.stringify(latest.definition.workshopOrigin) !== JSON.stringify(origin)) {
    throw new Error('studio_workshop_workflow_origin_conflict')
  }
  const boundWorkflow = binding.workflow.version === null ? null : workflows.get(binding.workflow)
  if (binding.workflow.version !== null && boundWorkflow?.definition.lifecycle !== 'published') {
    throw new Error('studio_workshop_workflow_reference_missing')
  }
  const warnings = workshopWarnings(directory, unitId, binding)
  const preview: StudioWorkshopPreview = {
    templateRef,
    unitId,
    expectedDirectoryRevision: directory.revision,
    expectedWorkflowVersion: latest?.definition.version ?? null,
    items: [
      {
        kind: 'organization_root',
        id: root.id,
        title: root.name,
        operation: createRoot ? 'create' : 'reuse'
      },
      {
        kind: 'department',
        id: unitId,
        title: unit?.name ?? 'AI 自媒体运营部',
        operation: unit ? 'reuse' : 'create'
      },
      ...mediaWorkshopRoles(unitId, binding).map((role) => ({
        kind: 'role' as const,
        id: role.id,
        title: directory.roles.find((old) => old.id === role.id)?.name ?? role.name,
        operation: unit ? ('preserve' as const) : ('create' as const)
      })),
      {
        kind: 'workflow',
        id: binding.workflow.workflowId,
        title: latest?.definition.title ?? '单篇图文制作与工单交付',
        operation: !latest
          ? 'create'
          : !boundWorkflow &&
              latest.definition.lifecycle === 'draft' &&
              isUnmodifiedMediaDraft(latest, binding)
            ? 'publish'
            : 'preserve'
      },
      ...(mediaWorkshopUnit(unitId, binding, 0).routines?.map((routine) => ({
        kind: 'routine' as const,
        id: routine.id,
        title: unit?.routines?.find((old) => old.id === routine.id)?.title ?? routine.title,
        operation: unit ? ('preserve' as const) : ('create' as const)
      })) ?? [])
    ],
    warnings
  }
  return {
    directory,
    root,
    createRoot,
    unit,
    unitId,
    binding,
    origin,
    latest,
    boundWorkflow,
    preview
  }
}

export function workshopWarnings(
  directory: ManagedAgentDirectorySnapshot,
  unitId: string,
  binding: StudioWorkshopBinding
): string[] {
  const unit = directory.organizationUnits?.find((item) => item.id === unitId)
  const warnings: string[] = []
  if (!unit?.projectId) {
    warnings.push('studio_workshop_project_required')
  }
  for (const id of Object.values(binding.roleIds)) {
    const role = directory.roles.find((item) => item.id === id)
    if (!role && unit) {
      warnings.push('studio_workshop_role_reference_missing')
    }
    if (
      !directory.profiles.some((profile) =>
        profile.assignments.some((entry) => entry.roleIds.includes(id))
      )
    ) {
      warnings.push('studio_workshop_role_vacant')
    }
  }
  if (
    unit &&
    Object.values(binding.routineIds).some((id) => !unit.routines?.some((item) => item.id === id))
  ) {
    warnings.push('studio_workshop_routine_reference_missing')
  }
  return [...new Set(warnings)]
}
