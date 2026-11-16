import { z } from 'zod'
import { posix } from 'node:path'
import { easelVideoStages } from '../../shared/media/easel-source-video-pipeline'
import type { WorkflowTaskSpec } from '../../shared/agent-studio/workflow-types'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'

const schema = z
  .object({
    type: z.literal('object'),
    required: z.array(z.string()),
    properties: z
      .object({
        stage: z.object({ enum: z.tuple([z.enum(easelVideoStages)]) }).passthrough(),
        status: z.object({ enum: z.tuple([z.literal('completed')]) }).passthrough(),
        artifactPath: z.object({ enum: z.tuple([z.string()]) }).passthrough()
      })
      .passthrough()
  })
  .passthrough()

export function n8nEaselOutputContract(output: WorkflowTaskSpec['output'], nodeId?: string) {
  const parsed = schema.safeParse(output?.schema)
  if (output?.mode !== 'structured' || output.source !== 'artifact_json' || !parsed.success) {
    throw new Error('n8n_easel_output_contract_mismatch')
  }
  const value = parsed.data
  const stage = value.properties.stage.enum[0]
  const reportPath = value.properties.artifactPath.enum[0]
  if (
    (nodeId && stage !== nodeId) ||
    !new RegExp(`^outputs/(?!\\.{1,2}/)[^/\\\\]+/${stage}/stage-report\\.json$`).test(reportPath) ||
    !['stage', 'status', 'title', 'body', 'artifactPath', 'artifactPaths'].every((field) =>
      value.required.includes(field)
    )
  ) {
    throw new Error('n8n_easel_output_contract_mismatch')
  }
  return { ...output, mode: 'structured' as const, source: 'artifact_json' as const, schema: value }
}

/** The launch stores the exact schema in the generated frozen prompt. */
export function frozenN8nEaselOutput(prompt: string, nodeId: string) {
  const marker = '\n\nOutput schema:\n'
  const offset = prompt.lastIndexOf(marker)
  if (offset === -1) {
    throw new Error('n8n_easel_output_contract_mismatch')
  }
  let value: unknown
  try {
    value = JSON.parse(prompt.slice(offset + marker.length))
  } catch {
    throw new Error('n8n_easel_output_contract_mismatch')
  }
  return n8nEaselOutputContract(
    {
      mode: 'structured',
      source: 'artifact_json',
      schema: z.record(z.string(), z.unknown()).parse(value)
    },
    nodeId
  )
}

export function effectiveN8nEaselOutput(
  output: WorkflowTaskSpec['output'],
  item: NativeChatQueueItem
) {
  if (!item.easelRetry) {
    return output
  }
  const contract = n8nEaselOutputContract(output)
  if (contract.schema.properties.artifactPath.enum[0] !== item.easelRetry.baseReportPath) {
    throw new Error('n8n_easel_output_contract_mismatch')
  }
  return {
    ...contract,
    schema: {
      ...contract.schema,
      properties: {
        ...contract.schema.properties,
        artifactPath: {
          ...contract.schema.properties.artifactPath,
          enum: [item.easelRetry.attemptReportPath]
        }
      }
    }
  }
}

export function n8nEaselOutputDirectory(prompt: string, nodeId: string): string {
  return posix.dirname(frozenN8nEaselOutput(prompt, nodeId).schema.properties.artifactPath.enum[0])
}
