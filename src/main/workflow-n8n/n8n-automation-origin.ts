import { z } from 'zod'
import { N8nAgentTaskSubmissionSchema } from './n8n-native-agent-task'

const originalExecution = z.object({
  id: z.string(),
  workflowId: z.string(),
  workflowVersionId: z.string(),
  status: z.string(),
  data: z.object({
    resultData: z.object({
      runData: z.object({
        Start: z
          .array(
            z.object({
              data: z.object({
                main: z.array(
                  z.array(
                    z.object({
                      json: z.object({
                        body: z.object({
                          studioAutomation: z.object({
                            intentId: z.string(),
                            workflowId: z.string(),
                            versionId: z.string()
                          })
                        })
                      })
                    })
                  )
                )
              })
            })
          )
          .min(1)
      })
    })
  })
})

/** Admission trusts the protected original execution, never just caller-supplied version metadata. */
export async function verifyN8nAutomationOrigin(
  input: unknown,
  engineConnectionId: string,
  readExecution: (id: string) => Promise<unknown>
): Promise<void> {
  const request = N8nAgentTaskSubmissionSchema.parse(input)
  if (!request.automationOrigin) {
    return
  }
  if (request.engineConnectionId !== engineConnectionId) {
    throw new Error('n8n_automation_engine_changed')
  }
  const result = originalExecution.safeParse(await readExecution(request.executionId))
  if (!result.success) {
    throw new Error('n8n_automation_execution_unverifiable')
  }
  const execution = result.data
  if (!['new', 'running', 'waiting'].includes(execution.status)) {
    throw new Error('n8n_automation_execution_not_live')
  }
  const original =
    execution.data.resultData.runData.Start[0]?.data.main[0]?.[0]?.json.body.studioAutomation
  const origin = request.automationOrigin
  if (
    execution.id !== request.executionId ||
    execution.workflowId !== origin.workflowId ||
    execution.workflowVersionId !== origin.versionId ||
    original?.intentId !== origin.intentId ||
    original.workflowId !== origin.workflowId ||
    original.versionId !== origin.versionId
  ) {
    throw new Error('n8n_automation_execution_mismatch')
  }
}
