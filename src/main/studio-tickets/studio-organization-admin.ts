import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import {
  studioToolEntitlementAllows,
  type StudioToolEntitlement
} from '../studio-messaging/studio-permission-execution'
import { studioToolProject } from '../studio-messaging/studio-tool-project'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import { createDepartment, DepartmentCreateSchema } from './studio-department-create'
import {
  refuseSelfElevation,
  requirePostInJurisdiction,
  requireUnitInJurisdiction,
  studioJurisdiction,
  type StudioJurisdiction
} from './studio-organization-jurisdiction'
import {
  handOverPost,
  PostHandoverSchema,
  type PostHandoverDependencies
} from './studio-post-handover'

export const PostCreateSchema = z
  .object({
    unitId: z.string().min(1),
    name: z.string().trim().min(1).max(80),
    managerRoleId: z.string().min(1),
    responsibilities: z.string().max(500).default('')
  })
  .strict()
export const PostUpdateSchema = z
  .object({
    roleId: z.string().min(1),
    expectedRevision: z.number().int().nonnegative(),
    /** The full new text; it replaces the old one, so read the post first and keep what stays. */
    responsibilities: z.string().trim().min(1).max(8000)
  })
  .strict()
export const AppointmentSchema = z
  .object({
    replace: z.boolean().default(false),
    roleId: z.string().min(1),
    agentId: z.string().min(1),
    projectId: z.string().nullable().default(null)
  })
  .strict()
export const organizationAdminTools = [
  {
    name: STUDIO_TOOL_NAMES.createDepartment,
    description: 'As the 总管, create a department under the top-level group.',
    inputSchema: z.toJSONSchema(DepartmentCreateSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.createPost,
    description:
      'Create a post in a unit within your jurisdiction (the 总管: any; a department lead: their own units), under a manager post there.',
    inputSchema: z.toJSONSchema(PostCreateSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.updatePost,
    description:
      'Replace the responsibilities text of a post within your jurisdiction (the 总管: any post except the 总管 own; a department lead: posts in their own units except their own). Read studio_get_organization first; send its directoryRevision as expectedRevision and the complete new text. A revision conflict requires a fresh read. A post you hold yourself cannot be edited by you.',
    inputSchema: z.toJSONSchema(PostUpdateSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.appoint,
    description:
      'Append an existing Agent to a post within your jurisdiction; replace=true explicitly replaces holders and reports removedAgentIds. Appointing yourself is refused (the 总管 own appointment is reserved for the user).',
    inputSchema: z.toJSONSchema(AppointmentSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.handOverPost,
    description:
      'Hand a post within your jurisdiction from its current holder to another Agent: the seat, the primary mark, the unfinished tickets and the department Room membership all move together. Handing a post to yourself is refused.',
    inputSchema: z.toJSONSchema(PostHandoverSchema)
  }
]

type Dependencies = {
  directory: () => ManagedAgentDirectorySnapshot
  saveStructure: (input: unknown) => ManagedAgentDirectorySnapshot
  organization: StudioOrganizationReader
  prepareDepartment?: (unitId: string, agentId: string) => Promise<unknown>
} & Pick<PostHandoverDependencies, 'handOverTickets' | 'setRoomMember'>

export class StudioOrganizationAdmin {
  constructor(private readonly deps: Dependencies) {}

  directory(): ManagedAgentDirectorySnapshot {
    return this.deps.directory()
  }

  /** The operator's handover; Agents reach it through `studio_hand_over_post`, after authorize. */
  handOverPost(input: unknown) {
    return handOverPost(this.deps, input)
  }

  /**
   * Who may use the organization tools and over what: an operator-issued role entitlement as
   * granted, otherwise the caller's jurisdiction (the 总管 everything, a unit lead their own
   * units). Returns null for an entitlement, whose own grant already bounds it.
   */
  authorize(
    agentId: string,
    entitlement?: StudioToolEntitlement,
    tool?: string,
    projectId?: string | null
  ): StudioJurisdiction | null {
    const snapshot = this.deps.organization()
    const caller = snapshot.agents.find((agent) => agent.agentId === agentId && !agent.disabled)
    if (entitlement && !entitlement.isCurrent()) {
      throw new Error('studio_permission_entitlement_denied')
    }
    if (entitlement?.source === 'role') {
      if (caller && tool && studioToolEntitlementAllows(entitlement, agentId, tool, projectId)) {
        return null
      }
      throw new Error('studio_permission_entitlement_denied')
    }
    const jurisdiction = studioJurisdiction(snapshot, agentId)
    if (!caller || jurisdiction.unitIds.size === 0) {
      throw new Error('studio_organization_admin_denied')
    }
    return jurisdiction
  }

  execute(
    tool: string,
    input: unknown,
    agentId: string,
    entitlement?: StudioToolEntitlement
  ): unknown {
    const projectId =
      entitlement?.source === 'role'
        ? studioToolProject({
            tool,
            arguments: input,
            defaultProjectId: null,
            organization: this.deps.organization(),
            tickets: []
          })
        : undefined
    const granted = this.authorize(agentId, entitlement, tool, projectId)
    const snapshot = this.deps.organization()
    // Editing a post's duties is bounded by jurisdiction on every authorization path: an explicit
    // post grant says who may use the tool, never that it reaches past the caller's own units.
    const jurisdiction =
      granted ?? (tool === 'studio_update_post' ? studioJurisdiction(snapshot, agentId) : null)
    if (jurisdiction) {
      checkJurisdiction(snapshot, jurisdiction, tool, input)
    }
    if (tool === 'studio_create_department') {
      const created = createDepartment(this.deps, input)
      return this.deps.prepareDepartment
        ? this.deps.prepareDepartment(created.unitId, agentId).then(() => created)
        : created
    }
    if (tool === 'studio_hand_over_post') {
      return this.handOverPost(input)
    }
    const directory = this.deps.directory()
    const base = {
      expectedRevision: directory.revision,
      organizationUnits: directory.organizationUnits ?? [],
      roles: directory.roles,
      structurePositions: directory.structurePositions ?? [],
      appointments: []
    }
    if (tool === 'studio_create_post') {
      const request = PostCreateSchema.parse(input)
      const unit = base.organizationUnits.find((unit) => unit.id === request.unitId)
      if (!unit || !directory.roles.some((role) => role.id === request.managerRoleId)) {
        throw new Error('studio_organization_parent_missing')
      }
      const existing = directory.roles.find(
        (role) => role.organizationUnitId === unit.id && role.name.trim() === request.name
      )
      if (existing) {
        return { roleId: existing.id }
      }
      const roleId = `${unit.id}-post-${createHash('sha256').update(request.name).digest('hex').slice(0, 12)}`
      this.deps.saveStructure({
        ...base,
        roles: [
          ...base.roles,
          {
            id: roleId,
            name: request.name,
            organizationUnitId: unit.id,
            managerRoleId: request.managerRoleId,
            responsibilities: request.responsibilities
          }
        ]
      })
      return { roleId }
    }
    if (tool === 'studio_update_post') {
      const request = PostUpdateSchema.parse(input)
      if (request.expectedRevision !== directory.revision) {
        throw new Error(
          `studio_organization_revision_conflict: expected ${request.expectedRevision}, current ${directory.revision}; read studio_get_organization again before replacing responsibilities`
        )
      }
      const current = directory.roles.find((role) => role.id === request.roleId)
      if (!current) {
        throw new Error('studio_organization_post_missing')
      }
      if (current.responsibilities === request.responsibilities) {
        return { roleId: current.id, changed: false, responsibilities: current.responsibilities }
      }
      this.deps.saveStructure({
        ...base,
        roles: base.roles.map((role) =>
          role.id === request.roleId
            ? { ...role, responsibilities: request.responsibilities }
            : role
        )
      })
      return { roleId: current.id, changed: true, responsibilities: request.responsibilities }
    }
    if (tool === 'studio_appoint') {
      const request = AppointmentSchema.parse(input)
      if (
        !directory.roles.some((role) => role.id === request.roleId) ||
        !snapshot.agents.some((agent) => agent.agentId === request.agentId && !agent.disabled)
      ) {
        throw new Error('studio_organization_appointment_target_missing')
      }
      const existing = directory.profiles
        .filter((profile) =>
          profile.assignments.some(
            (assignment) =>
              assignment.projectId === request.projectId &&
              assignment.roleIds.includes(request.roleId)
          )
        )
        .map((profile) => profile.agentId)
      const removedAgentIds = request.replace ? existing.filter((id) => id !== request.agentId) : []
      if (!existing.includes(request.agentId) || removedAgentIds.length > 0) {
        const agentIds = request.replace ? [request.agentId] : [...existing, request.agentId]
        this.deps.saveStructure({
          ...base,
          // Why: the primary holder receives the post's tickets; replacing it must hand them over.
          roles: base.roles.map((role) =>
            role.id === request.roleId &&
            request.replace &&
            (!role.primaryAgentId || removedAgentIds.includes(role.primaryAgentId))
              ? { ...role, primaryAgentId: request.agentId }
              : role
          ),
          appointments: [{ roleId: request.roleId, projectId: request.projectId, agentIds }]
        })
      }
      return { roleId: request.roleId, agentId: request.agentId, removedAgentIds }
    }
    throw new Error('studio_organization_admin_unknown_tool')
  }
}

/**
 * The caller may only change what lies in their jurisdiction and never their own standing.
 * New departments sit under the top-level group, so only the 总管 creates them.
 */
function checkJurisdiction(
  snapshot: ReturnType<StudioOrganizationReader>,
  jurisdiction: StudioJurisdiction,
  tool: string,
  input: unknown
): void {
  if (tool === 'studio_create_department') {
    if (!jurisdiction.chief) {
      throw new Error('studio_outside_jurisdiction')
    }
    return
  }
  if (tool === 'studio_create_post') {
    const request = PostCreateSchema.parse(input)
    requireUnitInJurisdiction(jurisdiction, request.unitId)
    requirePostInJurisdiction(snapshot, jurisdiction, request.managerRoleId)
    return
  }
  if (tool === 'studio_update_post') {
    const request = PostUpdateSchema.parse(input)
    requirePostInJurisdiction(snapshot, jurisdiction, request.roleId)
    // Whoever holds a post does not rewrite their own duties; the 总管's are the user's.
    if (holdsPost(snapshot, jurisdiction.agentId, request.roleId)) {
      throw new Error(
        jurisdiction.chief ? 'studio_reserved_for_user' : 'studio_self_elevation_denied'
      )
    }
    return
  }
  if (tool === 'studio_appoint') {
    const request = AppointmentSchema.parse(input)
    requirePostInJurisdiction(snapshot, jurisdiction, request.roleId)
    refuseSelfElevation(jurisdiction, request.agentId)
    return
  }
  if (tool === 'studio_hand_over_post') {
    const request = PostHandoverSchema.parse(input)
    requirePostInJurisdiction(snapshot, jurisdiction, request.roleId)
    // A handover onto the same Agent is refused by the handover itself with its own reason.
    if (request.fromAgentId !== request.toAgentId) {
      refuseSelfElevation(jurisdiction, request.toAgentId)
    }
  }
}

function holdsPost(
  snapshot: ReturnType<StudioOrganizationReader>,
  agentId: string,
  roleId: string
): boolean {
  return !!snapshot.agents
    .find((agent) => agent.agentId === agentId)
    ?.assignments.some((assignment) => assignment.roleIds.includes(roleId))
}
