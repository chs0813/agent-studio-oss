import { readN8nWorkflowLaunch } from './n8n-workflow-launch-read'
import {
  assertN8nWorkflowLaunchScope,
  assertN8nWorkflowLaunchTransport,
  type N8nWorkflowLaunchConnection
} from './n8n-workflow-launch-transport'
import { createHash, randomUUID } from 'node:crypto'
import { isTerminalN8nExecution } from '../../shared/workflow-n8n-execution-controls'
import { N8nExecutionSummarySchema } from '../../shared/workflow-n8n-engine-types'
import { N8nWorkflowStartSchema, type N8nWorkflowLaunchRef } from '../../shared/workflow-n8n-launch'
import { N8nWorkflowCreateSchema } from '../../shared/workflow-n8n-engine-types'
import type { N8nLaunchJournal } from '../collaboration-kernel/n8n-launch-journal'
import type { N8nNativeHost } from './n8n-native-host'
import type { N8nAgentTaskSubmission } from './n8n-native-agent-task'
import { convertStudioNativeLinearFlow } from './n8n-studio-flow-conversion'
import {
  freezeN8nWorkflowTasks,
  frozenN8nWorkflowTask,
  assertN8nWorkflowStageReached,
  type N8nWorkflowBindingHost
} from './n8n-workflow-task-bindings'
import {
  N8nWorkflowLaunchSchema,
  assertN8nWorkflowLaunchRequest,
  requiredN8nWorkflowLaunchRef,
  type N8nWorkflowLaunch
} from './n8n-workflow-launch-types'
import { addN8nWorkflowTrigger } from './n8n-workflow-trigger'
import { restoreN8nEaselPrefix } from './n8n-easel-prefix-recovery'
import { bindN8nWorkflowRetry } from './n8n-workflow-execution-lineage'
import { EASEL_SOURCE_VIDEO_TEMPLATE_ID } from '../../shared/media/easel-source-video-pipeline'
import { n8nEaselTaskPrompt } from './n8n-easel-task-inputs'
import { n8nEaselOutputDirectory } from './n8n-easel-output-contract'

type Host = Pick<N8nNativeHost, 'status' | 'credentialForN8n' | 'readTask'> &
  N8nWorkflowBindingHost &
  Partial<Pick<N8nNativeHost, 'ensureCallbackReady'>>
/** Launch facts only; original n8n and the original native queue own execution and outputs. */
export class N8nWorkflowLaunchOwner {
  constructor(
    private readonly journal: N8nLaunchJournal<N8nWorkflowLaunch>,
    private readonly host: Host,
    private readonly connection: N8nWorkflowLaunchConnection
  ) {}

  async start(input: unknown): Promise<N8nWorkflowLaunchRef> {
    const request = N8nWorkflowStartSchema.parse(input)
    const address = { connectionId: request.connectionId, workflowRunId: request.workflowRunId }
    const hash = `sha256:${createHash('sha256').update(request.text).digest('hex')}`
    if (hash !== request.sourceHash) {
      throw new Error('n8n_studio_import_source_changed')
    }
    await this.scope(request.connectionId)
    await this.scope(request.connectionId, request.engineConnectionId)
    const existing = this.journal.get(request.workflowRunId)
    if (existing) {
      assertN8nWorkflowLaunchRequest(existing, request)
      if (existing.creationRequestedAt && !existing.engineWorkflow) {
        throw new Error('n8n_workflow_creation_unverifiable')
      }
      if (existing.engineWorkflow) {
        if (!existing.triggerRequestedAt) {
          await this.trigger(existing)
        }
        return requiredN8nWorkflowLaunchRef(await this.get(address))
      }
    }
    await this.host.ensureCallbackReady?.()
    const bridge = this.host.status()
    if (
      !bridge.running ||
      !bridge.bridgeUrl ||
      !bridge.connectionId ||
      !bridge.capabilities.output ||
      !bridge.capabilities.task
    ) {
      throw new Error('n8n_studio_import_dependencies_unavailable')
    }
    const credential = this.host.credentialForN8n()
    const compilerConnection = {
      url: bridge.bridgeUrl,
      credential: { kind: 'credential' as const, id: credential.id, name: credential.name },
      engineConnectionId: request.engineConnectionId
    }
    const converted = convertStudioNativeLinearFlow(JSON.parse(request.text), compilerConnection)
    const tasks = await freezeN8nWorkflowTasks(converted.tasks, this.host, existing)
    const first = tasks[0]
    if (!first) {
      throw new Error('n8n_workflow_launch_tasks_unverifiable')
    }
    const restored = await restoreN8nEaselPrefix({
      request,
      converted,
      connection: compilerConnection,
      tasks,
      existing,
      journal: this.journal,
      readTask: (identity) => this.host.readTask(identity),
      client: this.connection.client(),
      bridgeConnectionId: bridge.connectionId
    })
    const launch = this.journal.update(request.workflowRunId, (previous) => {
      if (previous) {
        return previous
      }
      return N8nWorkflowLaunchSchema.parse({
        workflowRunId: request.workflowRunId,
        intentId: request.workflowRunId,
        correlationId: request.correlationId,
        sourceHash: hash,
        sourcePlanHash: converted.sourcePlanHash,
        connectionId: request.connectionId,
        engineConnectionId: request.engineConnectionId,
        bridge: {
          connectionId: bridge.connectionId,
          url: bridge.bridgeUrl,
          credential: { id: credential.id, name: credential.name }
        },
        webhookPath: `studio-automation-workflow-${randomUUID()}`,
        ...first,
        ...(converted.source.sourceTemplateId === EASEL_SOURCE_VIDEO_TEMPLATE_ID
          ? { inputReceipts: 1 }
          : {}),
        ...restored,
        ...(tasks.length > 1 ? { tasks } : {}),
        createdAt: new Date().toISOString()
      })
    })
    assertN8nWorkflowLaunchRequest(launch, request)
    await assertN8nWorkflowLaunchTransport(launch, this.host, this.connection)
    const client = this.connection.client()
    await client.installNativeBridgeCredential(credential)
    await assertN8nWorkflowLaunchTransport(launch, this.host, this.connection)
    addN8nWorkflowTrigger(
      converted.draft,
      { kind: 'credential', ...launch.bridge.credential },
      launch.webhookPath
    )
    const draft = converted.draft
    const creation = N8nWorkflowCreateSchema.parse({
      name: draft.name,
      nodes: draft.nodes.map((node, index) =>
        index === 0
          ? {
              ...node,
              notesInFlow: false,
              notes: JSON.stringify({ ...draft.meta, sourceHash: hash })
            }
          : node
      ),
      connections: draft.connections,
      settings: draft.settings
    })
    let creating = false
    this.change(launch.workflowRunId, (value) => {
      if (value.creationRequestedAt) {
        return value
      }
      creating = true
      return { ...value, creationRequestedAt: new Date().toISOString() }
    })
    if (!creating) {
      return requiredN8nWorkflowLaunchRef(await this.get(address))
    }
    const original = await client.createWorkflow(creation)
    if (!original.versionId) {
      throw new Error('n8n_workflow_version_unverifiable')
    }
    const versionId = original.versionId
    const prepared = this.change(launch.workflowRunId, (value) => ({
      ...value,
      engineWorkflow: { workflowId: original.id, versionId }
    }))
    await this.trigger(prepared)
    return requiredN8nWorkflowLaunchRef(await this.get(address))
  }

  get(input: unknown): Promise<N8nWorkflowLaunchRef | null> {
    return readN8nWorkflowLaunch({
      request: input,
      journal: this.journal,
      connection: this.connection,
      bind: (launch, id) => this.bind(launch, id)
    })
  }

  async verifyExecutionForRecovery(workflowRunId: string, executionId: string): Promise<void> {
    const launch = this.journal.get(workflowRunId)
    if (!launch || launch.executionId !== executionId) {
      throw new Error('n8n_workflow_execution_unverifiable')
    }
    await this.bind(launch, executionId)
  }

  async prepare(request: N8nAgentTaskSubmission) {
    const origin = request.workflowOrigin
    const launch = origin && this.journal.get(origin.workflowRunId)
    const task = launch && frozenN8nWorkflowTask(launch, request.nodeId)
    if (
      !launch ||
      !task ||
      origin?.intentId !== launch.intentId ||
      request.requestId !== 'first' ||
      request.engineConnectionId !== launch.engineConnectionId ||
      request.managedAgentId !== task.binding.managedAgentId ||
      request.text !== task.prompt
    ) {
      throw new Error('n8n_workflow_admission_mismatch')
    }
    await assertN8nWorkflowLaunchTransport(launch, this.host, this.connection)
    const execution = await this.bind(launch, request.executionId, request.nodeId)
    const boundLaunch = { ...launch, executionId: execution.id }
    const client = this.connection.client()
    return launch.inputReceipts
      ? {
          binding: task.binding,
          easelOutputDirectory: n8nEaselOutputDirectory(task.prompt, request.nodeId),
          text: await n8nEaselTaskPrompt(boundLaunch, execution, request.nodeId, client)
        }
      : { binding: task.binding }
  }

  private async trigger(launch: N8nWorkflowLaunch) {
    await this.host.ensureCallbackReady?.()
    await assertN8nWorkflowLaunchTransport(launch, this.host, this.connection)
    const original = launch.engineWorkflow
    if (!original) {
      throw new Error('n8n_workflow_creation_unverifiable')
    }
    const client = this.connection.client()
    await client.publishWorkflowVersion(original.workflowId, original.versionId)
    await client.waitForWebhookRegistration(launch.webhookPath)
    await assertN8nWorkflowLaunchTransport(launch, this.host, this.connection)
    let trigger = false
    this.change(launch.workflowRunId, (value) => {
      if (value.triggerRequestedAt) {
        return value
      }
      trigger = true
      return { ...value, triggerRequestedAt: new Date().toISOString() }
    })
    if (!trigger) {
      return
    }
    const acknowledgement = await client.triggerAutomation(
      launch.webhookPath,
      this.host.credentialForN8n().data.value.replace(/^Bearer /, ''),
      { studioWorkflow: { workflowRunId: launch.workflowRunId, intentId: launch.intentId } }
    )
    if (
      acknowledgement.workflowId !== original.workflowId ||
      acknowledgement.intentId !== launch.intentId
    ) {
      throw new Error('n8n_workflow_acknowledgement_mismatch')
    }
    await this.bind(this.journal.get(launch.workflowRunId) ?? launch, acknowledgement.executionId)
  }

  private async bind(launch: N8nWorkflowLaunch, executionId: string, nodeId?: string) {
    await this.scope(launch.connectionId, launch.engineConnectionId)
    const execution = await this.connection.client().getExecutionSnapshot(executionId)
    await this.scope(launch.connectionId, launch.engineConnectionId)
    if (nodeId) {
      assertN8nWorkflowStageReached(launch, execution, nodeId)
    }
    await bindN8nWorkflowRetry(this.journal, this.connection.client(), launch, execution)
    if (isTerminalN8nExecution(execution)) {
      const terminalExecution = N8nExecutionSummarySchema.parse(execution)
      this.change(launch.workflowRunId, (current) => ({ ...current, terminalExecution }))
    }
    return execution
  }
  private scope(connectionId: string, engineConnectionId?: string) {
    return assertN8nWorkflowLaunchScope(this.connection, connectionId, engineConnectionId)
  }
  private change(id: string, update: (launch: N8nWorkflowLaunch) => N8nWorkflowLaunch) {
    return this.journal.update(id, (previous) => {
      if (!previous) {
        throw new Error('n8n_workflow_launch_missing')
      }
      return update(previous)
    })
  }
}
