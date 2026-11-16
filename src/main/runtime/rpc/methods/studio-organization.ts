import {
  StudioOrganizationReadSchema,
  StudioRoleResolveSchema,
  resolveStudioOrganizationRole
} from '../../../../shared/studio-organization-read'
import { defineMethod, type RpcContext } from '../core'
import {
  ManagedAgentProfileWriteSchema,
  ManagedAgentRoleWriteSchema,
  ManagedAgentStructureWriteSchema
} from '../../../../shared/managed-agent-directory-types'
import { ManagedAgentOrganizationWriteSchema } from '../../../../shared/managed-agent-organization-types'

function directoryOwner(context: RpcContext) {
  if (context.clientKind === 'mobile') {
    return { ok: false, reason: 'runtime_scope_required' } as const
  }
  const directory = context.getStudioOrganizationDirectoryOwner?.()
  return directory
    ? ({ ok: true, directoryOwner: directory } as const)
    : ({ ok: false, reason: 'studio_owner_unavailable' } as const)
}

function readOwner(context: RpcContext) {
  if (context.clientKind === 'mobile') {
    return { ok: false, reason: 'runtime_scope_required' } as const
  }
  const organization = context.readStudioOrganization?.()
  return organization
    ? ({ ok: true, organization } as const)
    : ({ ok: false, reason: 'studio_owner_unavailable' } as const)
}

export const STUDIO_ORGANIZATION_METHODS = [
  defineMethod({
    name: 'studio.organization.directory',
    params: StudioOrganizationReadSchema,
    handler: (_params, context) => {
      const owner = directoryOwner(context)
      return owner.ok ? { ok: true, directory: owner.directoryOwner.getDirectory() } : owner
    }
  }),
  defineMethod({
    name: 'studio.organization.read',
    params: StudioOrganizationReadSchema,
    handler: (_params, context) => readOwner(context)
  }),
  defineMethod({
    name: 'studio.organization.resolveRole',
    params: StudioRoleResolveSchema,
    handler: (params, context) => {
      const read = readOwner(context)
      return read.ok ? resolveStudioOrganizationRole(read.organization, params) : read
    }
  }),
  defineMethod({
    name: 'studio.organization.saveRole',
    params: ManagedAgentRoleWriteSchema,
    handler: (params, context) => {
      const owner = directoryOwner(context)
      return owner.ok ? { ok: true, directory: owner.directoryOwner.saveRole(params) } : owner
    }
  }),
  defineMethod({
    name: 'studio.organization.saveProfile',
    params: ManagedAgentProfileWriteSchema,
    handler: (params, context) => {
      const owner = directoryOwner(context)
      return owner.ok ? { ok: true, directory: owner.directoryOwner.saveProfile(params) } : owner
    }
  }),
  defineMethod({
    name: 'studio.organization.saveStructure',
    params: ManagedAgentStructureWriteSchema,
    handler: (params, context) => {
      const owner = directoryOwner(context)
      return owner.ok ? { ok: true, directory: owner.directoryOwner.saveStructure(params) } : owner
    }
  }),
  defineMethod({
    name: 'studio.organization.saveOrganization',
    params: ManagedAgentOrganizationWriteSchema,
    handler: (params, context) => {
      const owner = directoryOwner(context)
      return owner.ok
        ? { ok: true, directory: owner.directoryOwner.saveOrganization(params) }
        : owner
    }
  })
]
