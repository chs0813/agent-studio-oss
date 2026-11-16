import { z } from 'zod'
import {
  N8nAgentTaskIdentitySchema,
  n8nAgentTaskRequestKey,
  type N8nAgentTaskIdentity
} from './n8n-native-agent-task'
import type { N8nExecutionSnapshot } from './n8n-execution-snapshot'
import { n8nNativeBridgeCredentialId } from './n8n-native-bridge-credential'
import type { N8nWorkflowLaunch } from './n8n-workflow-launch-types'
import { frozenN8nWorkflowTask } from './n8n-workflow-task-bindings'
const rejection = z.object({
  error: z.string(),
  admission: z.object({
    state: z.literal('rejected'),
    connectionId: z.string(),
    identity: N8nAgentTaskIdentitySchema
  })
})
const legacyWorkflowRefusal = z
  .object({ error: z.literal('n8n_workflow_execution_mismatch') })
  .strict()

/** Original HTTP Request v4.2 stores its JSON 503 body as a double encoded error message. */
function originalHttpRefusal(messages: string[] | undefined): unknown {
  const message = messages?.find((entry) => entry.startsWith('503 - ') && entry.length <= 8_192)
  if (!message) {
    return undefined
  }
  try {
    const encoded: unknown = JSON.parse(message.slice(6))
    return typeof encoded === 'string' ? JSON.parse(encoded) : encoded
  } catch {
    return undefined
  }
}

/** Only an authenticated original bridge refusal before native admission proves there is no task. */
export function hasOriginalNativeAdmissionRejection(
  execution: N8nExecutionSnapshot,
  host: { connectionId: string | null; bridgeUrl: string | null },
  identity: N8nAgentTaskIdentity,
  verifiedWorkflowLaunch?: N8nWorkflowLaunch | null
): boolean {
  if (execution.status !== 'error' || !host.connectionId || !host.bridgeUrl) {
    return false
  }
  for (const submit of execution.workflowData.nodes) {
    if (
      submit.type !== 'n8n-nodes-base.httpRequest' ||
      submit.parameters.url !== `${host.bridgeUrl}/tasks` ||
      submit.credentials?.httpHeaderAuth?.id !== n8nNativeBridgeCredentialId(host.connectionId) ||
      (execution.data?.resultData.lastNodeExecuted &&
        execution.data.resultData.lastNodeExecuted !== submit.name)
    ) {
      continue
    }
    const frame = execution.data?.resultData.runData?.[submit.name]?.at(-1)
    if (frame) {
      const body = frame.error?.context?.data ?? originalHttpRefusal(frame.error?.messages)
      const receipt = rejection.safeParse(body)
      if (
        receipt.success &&
        receipt.data.admission.connectionId === host.connectionId &&
        n8nAgentTaskRequestKey(receipt.data.admission.identity, host.connectionId) ===
          n8nAgentTaskRequestKey(identity, host.connectionId)
      ) {
        return true
      }
      // Older Workflow gates returned this exact code before queue lookup; scope/version are verified by the caller.
      const task =
        verifiedWorkflowLaunch && frozenN8nWorkflowTask(verifiedWorkflowLaunch, identity.nodeId)
      if (
        legacyWorkflowRefusal.safeParse(body).success &&
        task &&
        identity.executionId === execution.id &&
        identity.requestId === 'first' &&
        identity.engineConnectionId === verifiedWorkflowLaunch?.engineConnectionId &&
        identity.managedAgentId === task.binding.managedAgentId &&
        execution.data?.resultData.runData?.[submit.name]?.length === 1 &&
        submit.retryOnFail !== true
      ) {
        return true
      }
    }
  }
  return false
}
