import { z } from 'zod'

/** Ownership is metadata on the original workspace catalog, never a second directory. */
export const StudioWorkspaceOwnerSchema = z
  .object({
    kind: z.enum(['department', 'agent', 'collaboration', 'public']),
    id: z.string().trim().min(1).max(160)
  })
  .strict()
  .refine((owner) => owner.kind !== 'public' || owner.id === 'public', {
    message: 'studio_public_owner_invalid'
  })
export type StudioWorkspaceOwner = z.infer<typeof StudioWorkspaceOwnerSchema>

export const StudioWorkspaceSetupSchema = z.enum(['preparing', 'ready', 'failed'])
