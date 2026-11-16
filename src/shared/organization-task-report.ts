import { z } from 'zod'

/** A report accompanies the existing executor result, not a second submission owner. */
export const OrganizationTaskReportSchema = z
  .object({
    summary: z.string().trim().min(1).max(1500),
    verification: z.string().trim().min(1).max(1500),
    openIssues: z.array(z.string().trim().min(1).max(500)).max(10)
  })
  .strict()
export type OrganizationTaskReport = z.infer<typeof OrganizationTaskReportSchema>
