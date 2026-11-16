import { z } from 'zod'
import { StudioWorkflowAgentTargetSchema } from '../../shared/agent-studio/studio-workflow-execution'
import { WorkflowTaskOutputSchema } from '../../shared/agent-studio/workflow-types'

import {
  WorkflowRetryPolicySchema,
  WorkflowValueRefV2Schema,
  type CompiledWorkflowNode,
  type JsonValue,
  type WorkflowNodeDefinitionV2,
  type WorkflowPortDescriptor
} from '../../shared/agent-studio/workflow-v2-types'

export type WorkflowNodeDescriptor = Readonly<{
  type: string
  version: number
  category: 'input' | 'agent' | 'control' | 'data' | 'human' | 'output'
  configSchema: z.ZodType
  inputPorts: readonly WorkflowPortDescriptor[]
  outputPorts: readonly WorkflowPortDescriptor[]
  compile(node: WorkflowNodeDefinitionV2, order: number): CompiledWorkflowNode
}>

export class WorkflowNodeRegistry {
  private readonly descriptors = new Map<string, WorkflowNodeDescriptor>()

  register(descriptor: WorkflowNodeDescriptor): void {
    const key = descriptorKey(descriptor.type, descriptor.version)
    if (this.descriptors.has(key)) {
      throw new Error('workflow_node_descriptor_duplicate')
    }
    this.descriptors.set(key, descriptor)
  }

  get(type: string, version: number): WorkflowNodeDescriptor | null {
    return this.descriptors.get(descriptorKey(type, version)) ?? null
  }

  list(): WorkflowNodeDescriptor[] {
    return [...this.descriptors.values()].sort((left, right) =>
      descriptorKey(left.type, left.version).localeCompare(descriptorKey(right.type, right.version))
    )
  }
}

export function createBuiltinWorkflowNodeRegistry(): WorkflowNodeRegistry {
  const registry = new WorkflowNodeRegistry()
  registry.register(descriptor('start', 1, 'input', emptyConfig(), [], [port('output', 'object')]))
  registry.register(
    descriptor(
      'agent_task',
      1,
      'agent',
      agentTaskConfig(),
      [port('input', 'any')],
      [port('result', 'reference'), port('artifacts', 'reference', true)]
    )
  )
  registry.register(
    descriptor(
      'fan_out',
      1,
      'control',
      fanOutConfig(),
      [port('input', 'any')],
      [port('item', 'any', true)]
    )
  )
  registry.register(
    descriptor(
      'fan_in',
      1,
      'control',
      fanInConfig(),
      [port('input', 'any', true)],
      [port('result', 'any')]
    )
  )
  registry.register(
    descriptor(
      'approval',
      1,
      'human',
      z
        .object({
          prompt: z.string().trim().min(1).max(100_000),
          expiresInMs: z
            .number()
            .int()
            .positive()
            .max(30 * 24 * 60 * 60 * 1_000)
            .optional()
        })
        .strict(),
      [port('input', 'any'), port('decision', 'boolean')],
      [port('approved', 'any'), port('rejected', 'any')]
    )
  )
  registry.register(descriptor('end', 1, 'output', emptyConfig(), [port('input', 'any')], []))
  return registry
}

function descriptor(
  type: string,
  version: number,
  category: WorkflowNodeDescriptor['category'],
  configSchema: z.ZodType,
  inputPorts: readonly WorkflowPortDescriptor[],
  outputPorts: readonly WorkflowPortDescriptor[]
): WorkflowNodeDescriptor {
  return {
    type,
    version,
    category,
    configSchema,
    inputPorts,
    outputPorts,
    compile: (node, order) => ({
      id: node.id,
      type,
      typeVersion: version,
      title: node.title,
      config: configSchema.parse(node.config) as Record<string, JsonValue>,
      order
    })
  }
}

function emptyConfig(): z.ZodType {
  return z.object({}).strict()
}

function port(
  id: string,
  dataType: WorkflowPortDescriptor['dataType'],
  multiple?: boolean
): WorkflowPortDescriptor {
  return { id, dataType, ...(multiple === undefined ? {} : { multiple }) }
}

function agentTaskConfig(): z.ZodType {
  return z
    .object({
      target: StudioWorkflowAgentTargetSchema,
      promptTemplate: z.string().trim().min(1).max(100_000),
      bindings: z.record(z.string(), WorkflowValueRefV2Schema),
      output: WorkflowTaskOutputSchema,
      retryPolicy: WorkflowRetryPolicySchema,
      timeoutMs: z
        .number()
        .int()
        .positive()
        .max(24 * 60 * 60 * 1_000)
        .optional(),
      legacyWorkspaceId: z.string().trim().min(1).max(200).optional(),
      nativeSessionMode: z.literal('isolated').optional()
    })
    .strict()
}

function fanOutConfig(): z.ZodType {
  return z
    .object({
      items: WorkflowValueRefV2Schema,
      maxParallel: z.number().int().positive().max(50).default(5)
    })
    .strict()
}

function fanInConfig(): z.ZodType {
  return z
    .object({
      inputs: z.record(z.string(), WorkflowValueRefV2Schema),
      mode: z.enum(['object', 'array']),
      require: z.enum(['all', 'min_success']),
      minSuccess: z.number().int().positive().optional()
    })
    .strict()
    .superRefine((value, context) => {
      if (value.require === 'min_success' && value.minSuccess === undefined) {
        context.addIssue({ code: 'custom', message: 'workflow_fan_in_min_success_required' })
      }
      if (value.minSuccess !== undefined && value.minSuccess > Object.keys(value.inputs).length) {
        context.addIssue({ code: 'custom', message: 'workflow_fan_in_min_success_out_of_range' })
      }
    })
}

function descriptorKey(type: string, version: number): string {
  return `${type}@${version}`
}
