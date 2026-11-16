import { z } from 'zod'
import {
  MANAGED_AGENT_ROLE_TEMPLATES,
  type ManagedAgentRoleTemplate
} from './managed-agent-role-template-catalog'

const hash = z.string().regex(/^[a-f0-9]{64}$/)
const roleName = z.string().trim().min(1).max(80)
const roleContent = z.string().trim().min(1).max(8000)
const customRoleId = z.string().regex(/^custom\.[A-Za-z0-9-]{1,80}$/)

/** Every save that changes the text adds a version; earlier versions stay pinnable. */
export const CustomRoleTemplateVersionSchema = z
  .object({
    version: z.string().regex(/^[1-9]\d{0,3}$/),
    content: roleContent,
    contentHash: hash,
    createdAt: z.number().int().nonnegative()
  })
  .strict()

export const CustomRoleTemplateSchema = z
  .object({
    id: customRoleId,
    name: roleName,
    versions: z.array(CustomRoleTemplateVersionSchema).min(1).max(50)
  })
  .strict()

export const CustomRoleTemplateWriteSchema = z
  .object({
    id: customRoleId.optional(),
    name: roleName,
    content: roleContent,
    expectedRevision: z.number().int().nonnegative()
  })
  .strict()

export type CustomRoleTemplate = z.infer<typeof CustomRoleTemplateSchema>
export type CustomRoleTemplateWrite = z.infer<typeof CustomRoleTemplateWriteSchema>

export type RoleLibraryGroup = ManagedAgentRoleTemplate['group'] | 'custom'

/** One pinnable version of a role, whether shipped with Studio or written by the user. */
export type RoleLibraryEntry = {
  id: string
  name: string
  version: string
  content: string
  contentHash: string
  group: RoleLibraryGroup
  source?: ManagedAgentRoleTemplate['source']
  adaptation?: string
}

const noCustom: readonly CustomRoleTemplate[] = []

/** All versions, oldest first within a role, built-in roles before the user's. */
export function roleLibrary(
  custom: readonly CustomRoleTemplate[] | undefined = noCustom
): RoleLibraryEntry[] {
  return [
    ...MANAGED_AGENT_ROLE_TEMPLATES,
    ...custom.flatMap((role) =>
      role.versions.map((version) => ({
        id: role.id,
        name: role.name,
        version: version.version,
        content: version.content,
        contentHash: version.contentHash,
        group: 'custom' as const
      }))
    )
  ]
}

export function findRoleTemplate(
  id: string,
  version: string,
  custom?: readonly CustomRoleTemplate[]
): RoleLibraryEntry | undefined {
  return roleLibrary(custom).find((entry) => entry.id === id && entry.version === version)
}

/** The newest version of each role, in library order: what a picker offers. */
export function currentRoleTemplates(custom?: readonly CustomRoleTemplate[]): RoleLibraryEntry[] {
  const latest = new Map<string, RoleLibraryEntry>()
  for (const entry of roleLibrary(custom)) {
    latest.set(entry.id, entry)
  }
  return [...latest.values()]
}

/** A newer version of the pinned role, if one exists; the user decides whether to move to it. */
export function roleTemplateUpdate(
  selection: { templateId: string; version: string } | null | undefined,
  custom?: readonly CustomRoleTemplate[]
): RoleLibraryEntry | null {
  if (!selection) {
    return null
  }
  const latest = currentRoleTemplates(custom).find((entry) => entry.id === selection.templateId)
  return latest && latest.version !== selection.version ? latest : null
}
