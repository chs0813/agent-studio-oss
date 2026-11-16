import { z } from 'zod'

const id = z.string().trim().min(1).max(160)
const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

/** A declaration names a main-owned template; it never contains organization writes. */
export const StudioWorkshopTemplateRefSchema = z
  .object({ id, version: z.number().int().positive() })
  .strict()
export type StudioWorkshopTemplateRef = z.infer<typeof StudioWorkshopTemplateRefSchema>

export const StudioWorkshopOriginSchema = z
  .object({ templateRef: StudioWorkshopTemplateRefSchema, unitId: id })
  .strict()
export type StudioWorkshopOrigin = z.infer<typeof StudioWorkshopOriginSchema>

/** References live in the original organization owner, rather than an activation ledger. */
export const StudioWorkshopBindingSchema = z
  .object({
    templateRef: StudioWorkshopTemplateRefSchema,
    roleIds: z.object({ lead: id, editor: id, visual: id }).strict(),
    workflow: z
      .object({ workflowId: id, version: z.number().int().positive().nullable() })
      .strict(),
    routineIds: z.object({ topics: id, retrospective: id, platformRules: id }).strict()
  })
  .strict()
export type StudioWorkshopBinding = z.infer<typeof StudioWorkshopBindingSchema>

/** Main-only second argument to the original structure writer, never an IPC payload. */
export const StudioWorkshopBindingWriteSchema = z
  .object({ unitId: id, binding: StudioWorkshopBindingSchema })
  .strict()
export type StudioWorkshopBindingWrite = z.infer<typeof StudioWorkshopBindingWriteSchema>

export const StudioWorkshopPreviewRequestSchema = z
  .object({ templateRef: StudioWorkshopTemplateRefSchema })
  .strict()
export const StudioWorkshopActivateRequestSchema = StudioWorkshopPreviewRequestSchema.extend({
  expectedDirectoryRevision: revision,
  expectedWorkflowVersion: z.number().int().positive().nullable()
}).strict()
export type StudioWorkshopPreviewRequest = z.infer<typeof StudioWorkshopPreviewRequestSchema>
export type StudioWorkshopActivateRequest = z.infer<typeof StudioWorkshopActivateRequestSchema>

export type StudioWorkshopPreview = {
  templateRef: StudioWorkshopTemplateRef
  unitId: string
  expectedDirectoryRevision: number
  expectedWorkflowVersion: number | null
  items: {
    kind: 'organization_root' | 'department' | 'role' | 'workflow' | 'routine'
    id: string
    title: string
    operation: 'create' | 'reuse' | 'preserve' | 'publish'
  }[]
  warnings: string[]
}

export type StudioWorkshopActivation = {
  /** Applied means configuration saved, not a business run or publication. */
  status: 'applied' | 'partial'
  organization: { unitId: string | null; revision: number }
  workflow: {
    workflowId: string
    version: number | null
    lifecycle: 'missing' | 'unverifiable' | 'draft' | 'published' | 'archived'
  }
  errors: { owner: 'organization' | 'workflow'; code: string }[]
  warnings: string[]
}

export type StudioWorkshopsApi = {
  preview(input: StudioWorkshopPreviewRequest): Promise<StudioWorkshopPreview>
  activate(input: StudioWorkshopActivateRequest): Promise<StudioWorkshopActivation>
}
