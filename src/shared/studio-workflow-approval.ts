import { z } from 'zod'
const id = z.string().min(1).max(240)
/** Host-written reference to one original native decision gate; never an approval configuration store. */
export const StudioWorkflowApprovalActionSchema = z
  .object({
    schemaVersion: z.literal(1),
    ticketId: id,
    workflowRunId: id,
    nodeId: id,
    gateId: id,
    agentId: id,
    roomId: id,
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/)
  })
  .strict()
export type StudioWorkflowApprovalAction = z.infer<typeof StudioWorkflowApprovalActionSchema>
export type StudioWorkflowApprovalSource = {
  action: StudioWorkflowApprovalAction
  title: string
  detail: string
  projectId: string | null
  resource: unknown
}
