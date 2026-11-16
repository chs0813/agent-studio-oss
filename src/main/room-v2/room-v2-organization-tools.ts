import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import { z } from 'zod'
import {
  StudioRoleResolveSchema,
  StudioOrganizationReadSchema,
  resolveStudioOrganizationRole,
  scopeStudioOrganization,
  type StudioOrganizationReader
} from '../../shared/studio-organization-read'
import { findStudioContacts, StudioContactQuerySchema } from '../../shared/studio-contact-directory'

export const roomOrganizationTools = [
  {
    name: STUDIO_TOOL_NAMES.getOrganization,
    description:
      'Read organization roles and active members of this Room. Reporting relationships grant no authority.',
    inputSchema: z.toJSONSchema(StudioOrganizationReadSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.findContacts,
    description:
      'Find who to work with across the whole organization. Describe the work (or a name, post, department or system) and get up to three matching Agents with their posts, duties, departments and how to reach them: @name when they are in this Room, otherwise through their department. Omit query to list everyone briefly.',
    inputSchema: z.toJSONSchema(StudioContactQuerySchema)
  },
  {
    name: STUDIO_TOOL_NAMES.resolveRole,
    description:
      'Resolve a role to an active Room member and current directory revision. Ask the resolved member by writing @name in your reply; ambiguous or unavailable appointments do not reroute.',
    inputSchema: z.toJSONSchema(StudioRoleResolveSchema)
  }
]

export function executeRoomOrganizationTool(
  tool: string,
  args: unknown,
  reader: StudioOrganizationReader,
  activeMemberIds: string[]
) {
  if (tool === 'studio_find_contacts') {
    const value = findStudioContacts(
      reader(),
      StudioContactQuerySchema.parse(args),
      activeMemberIds
    )
    return { success: true, text: JSON.stringify(value) }
  }
  if (tool !== 'studio_get_organization' && tool !== 'studio_resolve_role') {
    return null
  }
  const query = tool === 'studio_resolve_role' ? StudioRoleResolveSchema.parse(args) : null
  if (!query) {
    StudioOrganizationReadSchema.parse(args)
  }
  const snapshot = scopeStudioOrganization(reader(), activeMemberIds)
  const value = query
    ? resolveStudioOrganizationRole(snapshot, query)
    : {
        schemaVersion: snapshot.schemaVersion,
        directoryRevision: snapshot.directoryRevision,
        organizationUnits: snapshot.organizationUnits,
        agents: snapshot.agents,
        roles: snapshot.roles.map((role) => {
          const visible = { ...role }
          delete visible.permissions
          delete visible.permissionSchemaVersion
          return visible.primaryAgentId && !activeMemberIds.includes(visible.primaryAgentId)
            ? { ...visible, primaryAgentId: null, primaryUnavailable: true }
            : visible
        })
      }
  return { success: !query || ('ok' in value && value.ok), text: JSON.stringify(value) }
}
