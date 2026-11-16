import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  N8nNativeOutputReceiptSchema,
  type N8nExecutionOutputs
} from '../../shared/workflow-n8n-execution-outputs'
import { nativeIdentitiesFromExecution, type N8nExecutionSnapshot } from './n8n-execution-snapshot'

const response = z.object({ output: N8nNativeOutputReceiptSchema }).strict()
const pendingResponse = z.object({ output: z.null() }).strict()

/** Read already materialized bridge responses; never resume native sessions or reread artifact bytes. */
export function outputsFromN8nExecution(
  execution: N8nExecutionSnapshot
): N8nExecutionOutputs['outputs'] {
  const identities = nativeIdentitiesFromExecution(execution)
  const outputs = new Map<string, N8nExecutionOutputs['outputs'][number]>()
  for (const node of execution.workflowData.nodes) {
    if (
      node.type !== 'n8n-nodes-base.httpRequest' ||
      node.parameters.method !== 'POST' ||
      typeof node.parameters.url !== 'string' ||
      !/\/tasks\/(?:easel-)?output$/.test(node.parameters.url)
    ) {
      continue
    }
    const acceptsPending = node.parameters.url.endsWith('/tasks/easel-output')
    for (const frame of execution.data?.resultData.runData?.[node.name] ?? []) {
      for (const branch of frame.data?.main ?? []) {
        for (const item of branch ?? []) {
          if (acceptsPending && pendingResponse.safeParse(item.json).success) {
            continue
          }
          const receipt = response.parse(item.json).output
          const result = receipt.resultRef
          if (
            result.kind !== 'provider_message' ||
            !identities.some(
              (identity) =>
                identity.executionId === receipt.executionId &&
                identity.nodeId === receipt.nodeId &&
                identity.managedAgentId === result.ownerAgentId
            )
          ) {
            throw new Error('n8n_output_identity_mismatch')
          }
          const key = JSON.stringify([
            receipt.executionId,
            receipt.nodeId,
            receipt.queueItemId,
            receipt.nativeTurnId
          ])
          const previous = outputs.get(key)
          if (previous && !isDeepStrictEqual(previous.receipt, receipt)) {
            throw new Error('n8n_output_receipt_conflict')
          }
          outputs.set(key, previous ?? { sourceNodeName: node.name, receipt })
        }
      }
    }
  }
  return [...outputs.values()]
}
