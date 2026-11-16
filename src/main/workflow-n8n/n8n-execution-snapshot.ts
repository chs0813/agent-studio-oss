import { z } from 'zod'
import {
  n8nBusinessApprovalAddress,
  n8nBusinessApprovalReference
} from './n8n-business-approval-address'
import { N8nExecutionSummarySchema } from '../../shared/workflow-n8n-engine-types'
import { N8nAgentTaskIdentitySchema, type N8nAgentTaskIdentity } from './n8n-native-agent-task'

const frameData = z.object({ main: z.array(z.array(z.object({ json: z.unknown() })).nullable()) })
const runFrame = z.object({
  source: z
    .array(
      z
        .object({
          previousNode: z.string(),
          previousNodeOutput: z.number().int().optional(),
          previousNodeRun: z.number().int().optional()
        })
        .nullable()
    )
    .optional(),
  error: z
    .object({
      context: z.object({ data: z.unknown().optional() }).optional(),
      messages: z.array(z.string()).optional()
    })
    .optional(),
  metadata: z.object({ resumeUrl: z.string().optional() }).optional(),
  data: frameData.optional()
})
export const N8nExecutionSnapshotSchema = N8nExecutionSummarySchema.extend({
  workflowData: z
    .object({
      nodes: z.array(
        z
          .object({
            name: z.string(),
            type: z.string(),
            parameters: z.record(z.string(), z.unknown()),
            notes: z.string().optional(),
            credentials: z
              .record(
                z.string(),
                z.object({ id: z.string(), name: z.string().optional() }).passthrough()
              )
              .optional()
          })
          .passthrough()
      )
    })
    .passthrough(),
  data: z
    .object({
      resultData: z.object({
        lastNodeExecuted: z.string().optional(),
        runData: z.record(z.string(), z.array(runFrame)).optional()
      })
    })
    .optional()
})
export type N8nExecutionSnapshot = z.infer<typeof N8nExecutionSnapshotSchema>

const identityAssignments = z.object({
  assignments: z.object({ assignments: z.array(z.object({ name: z.string() })) })
})

function nativeIdentityNodes(execution: N8nExecutionSnapshot) {
  return execution.workflowData.nodes.filter((node) => {
    if (node.type !== 'n8n-nodes-base.set') {
      return false
    }
    // Original published templates keep their name; renamed/imported stages keep their fields.
    if (node.name === 'Native task identity') {
      return true
    }
    const assignments = identityAssignments.safeParse(node.parameters)
    return (
      assignments.success &&
      ['executionId', 'nodeId', 'requestId', 'managedAgentId'].every((name) =>
        assignments.data.assignments.assignments.some((field) => field.name === name)
      )
    )
  })
}

export function nativeIdentitiesFromExecution(
  execution: N8nExecutionSnapshot
): N8nAgentTaskIdentity[] {
  const identities = new Map<string, N8nAgentTaskIdentity>()
  for (const node of nativeIdentityNodes(execution)) {
    for (const frame of execution.data?.resultData.runData?.[node.name] ?? []) {
      for (const output of frame.data?.main ?? []) {
        for (const item of output ?? []) {
          const identity = N8nAgentTaskIdentitySchema.parse(item.json)
          const key = JSON.stringify([
            identity.engineConnectionId,
            identity.executionId,
            identity.nodeId,
            identity.requestId,
            identity.managedAgentId
          ])
          identities.set(key, identity)
        }
      }
    }
  }
  return [...identities.values()]
}

export function hasStudioNativeTask(execution: N8nExecutionSnapshot) {
  return nativeIdentityNodes(execution).length > 0
}

/** Only the original generated business gate; native tool approval has a separate owner. */
export function businessApprovalResumeUrl(execution: N8nExecutionSnapshot): string | null {
  const name = execution.data?.resultData.lastNodeExecuted
  if (
    execution.status !== 'waiting' ||
    !name ||
    (name !== 'Human approval' && !name.endsWith(': Human approval'))
  ) {
    return null
  }
  const node = execution.workflowData.nodes.find((entry) => entry.name === name)
  if (
    node?.type !== 'n8n-nodes-base.wait' ||
    node.parameters.resume !== 'webhook' ||
    node.parameters.httpMethod !== 'POST'
  ) {
    return null
  }
  const frames = execution.data?.resultData.runData?.[name]
  const link = frames?.at(-1)?.metadata?.resumeUrl
  return link && frames ? n8nBusinessApprovalAddress(link, node.parameters.options) : null
}

/** Public checkpoint reference, never an alternative authentication or signed URL. */
export function businessApprovalRef(execution: N8nExecutionSnapshot): string | null {
  const link = businessApprovalResumeUrl(execution)
  const name = execution.data?.resultData.lastNodeExecuted
  if (!link || !name) {
    return null
  }
  const occurrence = execution.data?.resultData.runData?.[name]?.length
  return occurrence ? businessApprovalRefAt(execution, name, occurrence - 1) : null
}

/** The historical frame is selected by the source owner, never by the latest waiting node. */
export function businessApprovalRefAt(
  execution: N8nExecutionSnapshot,
  name: string,
  index: number
): string | null {
  if (
    !Number.isSafeInteger(index) ||
    index < 0 ||
    (name !== 'Human approval' && !name.endsWith(': Human approval'))
  ) {
    return null
  }
  const node = execution.workflowData.nodes.find((entry) => entry.name === name)
  const raw = execution.data?.resultData.runData?.[name]?.[index]?.metadata?.resumeUrl
  if (
    node?.type !== 'n8n-nodes-base.wait' ||
    node.parameters.resume !== 'webhook' ||
    node.parameters.httpMethod !== 'POST' ||
    !raw
  ) {
    return null
  }
  const link = n8nBusinessApprovalAddress(raw, node.parameters.options)
  if (!link) {
    return null
  }
  return n8nBusinessApprovalReference(execution.id, name, index + 1, link)
}
