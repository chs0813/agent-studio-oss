import { z } from 'zod'

const id = z.string().min(1).max(160)
const coordinate = z.number().finite().min(-100_000).max(100_000)
export const ManagedAgentOrganizationPositionSchema = z
  .object({
    agentId: id.nullable(),
    x: coordinate,
    y: coordinate
  })
  .strict()
export const ManagedAgentOrganizationRelationSchema = z
  .object({
    id,
    kind: z.enum(['reports-to', 'collaborates-with']),
    sourceAgentId: id,
    targetAgentId: id,
    active: z.boolean()
  })
  .strict()
export const ManagedAgentOrganizationViewSchema = z
  .object({
    projectId: id.nullable(),
    positions: z.array(ManagedAgentOrganizationPositionSchema).max(501),
    relations: z.array(ManagedAgentOrganizationRelationSchema).max(500)
  })
  .strict()
export const ManagedAgentOrganizationWriteSchema = ManagedAgentOrganizationViewSchema.extend({
  expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
})
export type ManagedAgentOrganizationPosition = z.infer<
  typeof ManagedAgentOrganizationPositionSchema
>
export type ManagedAgentOrganizationRelation = z.infer<
  typeof ManagedAgentOrganizationRelationSchema
>
export type ManagedAgentOrganizationView = z.infer<typeof ManagedAgentOrganizationViewSchema>
export type ManagedAgentOrganizationWrite = z.infer<typeof ManagedAgentOrganizationWriteSchema>

export function emptyOrganizationView(projectId: string | null): ManagedAgentOrganizationView {
  return { projectId, positions: [], relations: [] }
}
