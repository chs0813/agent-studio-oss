import { createHash, randomUUID } from 'node:crypto'
import type { StudioDirectoryGovernance } from '../../../shared/managed-agent-directory-types'
import { managedAgentNameKey } from '../../../shared/managed-agent-name'
import { CustomRoleTemplateWriteSchema } from '../../../shared/role-library'

/**
 * A custom role keeps every version it was saved with, so an Agent pinned to an older one keeps
 * working until its owner chooses to update. Renaming alone does not add a version.
 */
export function prepareRoleTemplateWrite(
  value: unknown,
  current: StudioDirectoryGovernance,
  now: number
): StudioDirectoryGovernance {
  const parsed = CustomRoleTemplateWriteSchema.safeParse(value)
  if (!parsed.success) {
    throw new Error('invalid_role_template')
  }
  const { id, name, content, expectedRevision } = parsed.data
  if (current.revision !== expectedRevision) {
    throw new Error('managed_agent_directory_revision_conflict')
  }
  const roles = current.roleTemplates ?? []
  const existing = id ? roles.find((role) => role.id === id) : undefined
  if (id && !existing) {
    throw new Error('role_template_not_found')
  }
  if (
    roles.some(
      (role) => role.id !== id && managedAgentNameKey(role.name) === managedAgentNameKey(name)
    )
  ) {
    throw new Error('role_template_name_conflict')
  }
  const text = content.trim()
  const contentHash = createHash('sha256').update(text).digest('hex')
  const versions = existing?.versions ?? []
  const last = versions.at(-1)
  const nextVersions =
    last?.contentHash === contentHash
      ? versions
      : [
          ...versions,
          { version: String(versions.length + 1), content: text, contentHash, createdAt: now }
        ]
  const role = { id: existing?.id ?? `custom.${randomUUID()}`, name, versions: nextVersions }
  return {
    ...current,
    revision: current.revision + 1,
    roleTemplates: existing
      ? roles.map((entry) => (entry.id === role.id ? role : entry))
      : [...roles, role]
  }
}
