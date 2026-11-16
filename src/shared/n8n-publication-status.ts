import { z } from 'zod'

export const N8nPublicationStatusSchema = z.object({
  status: z.enum(['published', 'in_progress', 'partial', 'failed', 'not_published']),
  liveVersionId: z.string().uuid().nullable(),
  pendingVersionId: z.string().uuid().nullable()
})
export type N8nPublicationStatus =
  | z.infer<typeof N8nPublicationStatusSchema>
  | { status: 'unverifiable'; reason: 'login_required' | 'unavailable' }

export type N8nPublicationReader = (workflowId: string) => Promise<N8nPublicationStatus>

export function isN8nVersionApplied(status: N8nPublicationStatus, versionId: string): boolean {
  return (
    status.status === 'published' &&
    status.liveVersionId === versionId &&
    status.pendingVersionId === null
  )
}
