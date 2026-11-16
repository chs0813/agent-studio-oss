import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import { departmentPreset, FUNCTION_ROUTINES } from '../../shared/studio-department-presets'
import type { OrganizationUnit } from '../../shared/managed-agent-structure-types'

export const DepartmentCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    purpose: z.string().trim().max(500).default('')
  })
  .strict()

type Dependencies = {
  directory: () => ManagedAgentDirectorySnapshot
  saveStructure: (write: unknown) => ManagedAgentDirectorySnapshot
}

const short = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 12)

/** The original structural root, shared by department creation and template previews. */
export function defaultStudioOrganizationRoot(): OrganizationUnit {
  return { id: `unit-group-${short('root')}`, name: '组织', kind: 'group', parentId: null }
}

/** Creation and read-only workspace previews use the same stable department identity. */
export function studioDepartmentIdentity(
  units: NonNullable<ManagedAgentDirectorySnapshot['organizationUnits']>,
  name: string
) {
  const request = DepartmentCreateSchema.parse({ name })
  const existing = units.find((unit) => unit.kind !== 'group' && unit.name.trim() === request.name)
  return { unitId: existing?.id ?? `unit-${short(request.name)}`, existing }
}

/**
 * Add a department the think tank asked for: a unit under the organization's root with the posts
 * its preset proposes (usually just a manager), the first of them as lead. No Agent is created; the operator seats people
 * and opens the department's Room afterwards. A department of that name already present is
 * returned as it is.
 */
export function createDepartment(deps: Dependencies, input: unknown): { unitId: string } {
  const request = DepartmentCreateSchema.parse(input)
  const directory = deps.directory()
  const units = directory.organizationUnits ?? []
  const { unitId, existing } = studioDepartmentIdentity(units, request.name)
  if (existing) {
    return { unitId: existing.id }
  }
  const root = units.find((unit) => unit.kind === 'group')
  const defaultRoot = defaultStudioOrganizationRoot()
  const rootId = root?.id ?? defaultRoot.id
  const preset = departmentPreset(request.name)
  const taken = preset.function && units.some((unit) => unit.function === preset.function)
  const posts = preset.posts.map((post, index) => ({
    id: `${unitId}-post-${index}`,
    name: post.name,
    responsibilities:
      post.lead && request.purpose
        ? `${request.purpose}\n${post.responsibilities}`
        : post.responsibilities,
    organizationUnitId: unitId,
    suggestedRoleTemplateId: post.roleTemplateId,
    // A new department's lead reports to the 总管, when the organization has one.
    ...(post.lead
      ? root?.leadRoleId
        ? { managerRoleId: root.leadRoleId }
        : {}
      : { managerRoleId: `${unitId}-post-0` })
  }))
  const createdAt = Date.now()
  const routines = ((preset.function && FUNCTION_ROUTINES[preset.function]) || []).map(
    (routine, index) => ({ ...routine, id: `${unitId}-routine-${index}`, enabled: true, createdAt })
  )
  deps.saveStructure({
    expectedRevision: directory.revision,
    organizationUnits: [
      ...(root ? [] : [defaultRoot]),
      ...units,
      {
        id: unitId,
        name: request.name,
        kind: 'department',
        parentId: rootId,
        leadRoleId: posts[0]?.id ?? null,
        function: taken ? null : preset.function,
        ...(routines.length ? { routines } : {})
      }
    ],
    roles: [...directory.roles, ...posts],
    structurePositions: directory.structurePositions ?? [],
    appointments: []
  })
  return { unitId }
}
