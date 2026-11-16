import { createBuiltinWorkflowNodeRegistry } from '../../src/main/workflow-v2/workflow-node-registry'
import {
  ArtifactRefSchema,
  WorkflowArtifactMetadataSchema
} from '../../src/shared/agent-studio/collaboration-kernel-types'
import type { WorkflowDefinitionV2 } from '../../src/shared/agent-studio/workflow-v2-types'
import { z } from 'zod'

export const BUSINESS_ARTIFACT_FILE = 'workflow-business-artifact.txt'
export const ARTIFACT_PORT_REGISTRY_BLOCKER = 'workflow_v2_agent_task_artifacts_port_unregistered'
export const BusinessArtifactReceiptSchema = z
  .object({
    status: z.literal('passed'),
    token: z.string().min(1),
    workflowRunId: z.string().min(1),
    nativeRunId: z.string().min(1),
    providerSessionId: z.string().min(1),
    firstDrive: z.object({
      dispatched: z.array(z.string()),
      passes: z.number().int().nonnegative()
    }),
    secondDrive: z.object({
      dispatched: z.array(z.string()),
      passes: z.number().int().nonnegative()
    }),
    approval: z.object({ nodeId: z.literal('approve'), actorId: z.string().min(1) }),
    artifact: ArtifactRefSchema,
    durableMetadata: WorkflowArtifactMetadataSchema,
    consumerValue: z.object({ consumed: z.literal(true), token: z.string().min(1) }),
    legacyDispatcher: z.object({ workerDispatches: z.literal(0), messages: z.literal(0) }),
    providerExitVerified: z.literal(true),
    receiptFile: z.string().min(1)
  })
  .superRefine((receipt, context) => {
    if (receipt.consumerValue.token !== receipt.token) {
      context.addIssue({ code: 'custom', message: 'business_artifact_receipt_token_mismatch' })
    }
    if (
      receipt.durableMetadata.artifactId !== receipt.artifact.refId ||
      receipt.durableMetadata.uri !== receipt.artifact.uri ||
      receipt.durableMetadata.sha256 !== receipt.artifact.sha256?.slice('sha256:'.length)
    ) {
      context.addIssue({ code: 'custom', message: 'business_artifact_receipt_metadata_mismatch' })
    }
  })

export type BusinessArtifactCanaryReadiness = Readonly<{
  ready: boolean
  executionMode: 'live-explicit'
  providerRequests: 0
  blockers: readonly string[]
  verifiedSurface: readonly string[]
  missingContract: null | Readonly<{
    type: 'WorkflowNodeDescriptor.outputPorts'
    producer: 'agent_task'
    consumer: 'WorkflowValueRefV2.node_output.port'
    requirement: string
  }>
}>

export function businessArtifactCanaryReadiness(): BusinessArtifactCanaryReadiness {
  const descriptor = createBuiltinWorkflowNodeRegistry().get('agent_task', 1)
  const artifactsPortRegistered =
    descriptor?.outputPorts.some(
      (port) => port.id === 'artifacts' && port.dataType === 'reference' && port.multiple === true
    ) ?? false
  return {
    ready: artifactsPortRegistered,
    executionMode: 'live-explicit',
    providerRequests: 0,
    blockers: artifactsPortRegistered ? [] : [ARTIFACT_PORT_REGISTRY_BLOCKER],
    verifiedSurface: [
      'agent_task emits durable artifactRefs through native workflow persistence',
      'approval parks and resumes a native workflow run',
      'node_output artifacts resolves runtime-created verified workflow metadata'
    ],
    missingContract: artifactsPortRegistered
      ? null
      : {
          type: 'WorkflowNodeDescriptor.outputPorts',
          producer: 'agent_task',
          consumer: 'WorkflowValueRefV2.node_output.port',
          requirement:
            'Register an artifacts reference output so compiled UI/runtime contracts advertise the supported selector.'
        }
  }
}

/**
 * Runtime identity comes from the completed producer node; the graph never predicts or aliases it.
 */
export function dynamicArtifactBusinessDefinition(input: {
  agentId: string
  token: string
  now?: string
}): WorkflowDefinitionV2 {
  const now = input.now ?? new Date().toISOString()
  return {
    schemaVersion: 2,
    workflowId: `business-artifact-${input.token}`,
    version: 1,
    lifecycle: 'published',
    title: 'Business artifact approval handoff canary',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'produce',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Create local business artifact',
        config: {
          target: { mode: 'fixed_agent', agentId: input.agentId },
          promptTemplate: [
            `Create exactly one file named ${BUSINESS_ARTIFACT_FILE} in the current directory.`,
            `Its complete contents must be exactly ${input.token} followed by one newline.`,
            `Then reply exactly {"created":true,"token":"${input.token}"}.`
          ].join(' '),
          bindings: {},
          output: {
            mode: 'structured',
            schema: {
              type: 'object',
              required: ['created', 'token'],
              properties: { created: { type: 'boolean' }, token: { type: 'string' } }
            }
          },
          retryPolicy: { maxAttempts: 1, backoff: 'none' },
          legacyWorkspaceId: 'global-floating-terminal'
        }
      },
      {
        id: 'approve',
        type: 'approval',
        typeVersion: 1,
        title: 'Approve artifact consumption',
        config: { prompt: 'Approve opening the generated business artifact?' }
      },
      {
        id: 'consume',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Consume approved business artifact',
        config: {
          target: { mode: 'fixed_agent', agentId: input.agentId },
          promptTemplate:
            'Open and read the local file described by {{artifact}}. ' +
            'Reply with exactly this JSON and no Markdown: ' +
            '{"consumed":true,"token":"<the single line from the file without its newline>"}.',
          bindings: {
            artifact: {
              kind: 'node_output',
              nodeId: 'produce',
              port: 'artifacts'
            }
          },
          output: {
            mode: 'structured',
            schema: {
              type: 'object',
              required: ['consumed', 'token'],
              properties: { consumed: { type: 'boolean' }, token: { type: 'string' } }
            }
          },
          retryPolicy: { maxAttempts: 1, backoff: 'none' },
          legacyWorkspaceId: 'global-floating-terminal'
        }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'start-to-produce',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'produce', port: 'input' }
      },
      {
        id: 'produce-to-approve',
        source: { nodeId: 'produce', port: 'result' },
        target: { nodeId: 'approve', port: 'input' }
      },
      {
        id: 'approve-to-consume',
        source: { nodeId: 'approve', port: 'approved' },
        target: { nodeId: 'consume', port: 'input' }
      },
      {
        id: 'consume-to-end',
        source: { nodeId: 'consume', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ],
    createdAt: now,
    updatedAt: now
  }
}
