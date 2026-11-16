import { createN8nNativeHostTasks } from './n8n-native-host-tasks'
import { n8nNativeAgentChoices, n8nWorkflowAgentBinding } from './n8n-native-agent-choices'
import type { NativeHostDependencies } from './n8n-native-host-dependencies'
import { retryN8nEaselStage } from './n8n-easel-native-retry'
import { join } from 'node:path'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import {
  N8nNativeHostSettingsSchema,
  readN8nNativeHostSettings,
  type N8nNativeHostSettings,
  type N8nNativeHostStatus
} from '../../shared/workflow-n8n-settings'
import { nativeSessionBindingForManagedAgent } from '../task-bus/task-bus-native-session-binding'
import type {
  N8nNativeAgentTasks,
  N8nNativeAgentTaskDependencies,
  N8nAgentTaskSubmissionSchema,
  N8nAgentTaskIdentity
} from './n8n-native-agent-task'
import type { N8nNativeTaskControls } from './n8n-native-task-controls'
import { startN8nAgentTaskHttp } from './n8n-agent-task-http'
import {
  readOrCreateN8nBridgeCredential,
  n8nNativeBridgeCredentialId
} from './n8n-native-bridge-credential'
import type { N8nWorkflowAgentChoice } from '../../shared/workflow-n8n-agent-workflow'
import type { N8nNativeTaskOutput } from './n8n-native-task-output'
import type { z } from 'zod'
import type { WorkflowTaskSpec } from '../../shared/agent-studio/workflow-types'

/** The desktop owns this listener and native admission; n8n continues owning its DAG. */
export class N8nNativeHost {
  private endpoint: Awaited<ReturnType<typeof startN8nAgentTaskHttp>> | null = null
  private settings: N8nNativeHostSettings | null = null
  private pending = Promise.resolve()
  private preparing: Promise<void> | null = null
  private nativeTasks: {
    tasks: N8nNativeAgentTasks
    controls: N8nNativeTaskControls
    outputs?: N8nNativeTaskOutput
  } | null = null
  private automationVerifier: N8nNativeAgentTaskDependencies['verifyAutomationOrigin']
  private reviewVerifier:
    | ((request: z.infer<typeof N8nAgentTaskSubmissionSchema>) => Promise<unknown>)
    | null = null
  private reviewObserver: ((workflowRunId: string) => void) | null = null
  private workflowVerifier: N8nNativeAgentTaskDependencies['workflowAdmission']

  setWorkflowOriginVerifier(
    verify: NonNullable<N8nNativeAgentTaskDependencies['workflowAdmission']>
  ): void {
    this.workflowVerifier = verify
  }
  workflowLaunchJournal() {
    if (!this.deps.outputs) {
      throw new Error('n8n_workflow_output_owner_unavailable')
    }
    return this.deps.outputs.repository.getN8nWorkflowLaunchJournal()
  }
  workflowBinding(agentId: string, workspaceId?: string) {
    return n8nWorkflowAgentBinding(this.deps, agentId, workspaceId)
  }

  constructor(private readonly deps: NativeHostDependencies) {}

  credentialIdentity(): string | null {
    const settings = this.configuredSettings()
    return settings ? n8nNativeBridgeCredentialId(settings.connectionId) : null
  }

  async ensureCallbackReady(): Promise<void> {
    const settings = this.configuredSettings()
    if (!settings?.enabled) {
      throw new Error('n8n_native_host_disabled')
    }
    const status = this.status()
    if (status.running && status.connectionId === settings.connectionId) {
      return
    }
    this.preparing ??= this.apply(settings)
      .then((resolved) => {
        const current = this.configuredSettings()
        if (
          current?.connectionId === settings.connectionId &&
          current.enabled === settings.enabled &&
          current.port === settings.port &&
          resolved.port !== current.port
        ) {
          this.deps.store.updateSettings?.({ n8nNativeHost: resolved })
          this.deps.store.flushOrThrow?.()
        }
      })
      .finally(() => {
        this.preparing = null
      })
    await this.preparing
  }

  private configuredSettings() {
    return this.deps.store.getSettings
      ? readN8nNativeHostSettings(this.deps.store.getSettings().n8nNativeHost)
      : this.settings
  }

  setReviewAdmissionVerifier(
    verify: (request: z.infer<typeof N8nAgentTaskSubmissionSchema>) => Promise<unknown>
  ): void {
    this.reviewVerifier = verify
  }
  setReviewEvidenceObserver(observe: (workflowRunId: string) => void): void {
    this.reviewObserver = observe
  }

  setAutomationOriginVerifier(
    verify: NonNullable<N8nNativeAgentTaskDependencies['verifyAutomationOrigin']>
  ): void {
    this.automationVerifier = verify
  }

  status(): N8nNativeHostStatus {
    return {
      canPrepare: this.configuredSettings()?.enabled === true,
      running: this.endpoint?.isListening() ?? false,
      connectionId: this.settings?.connectionId ?? null,
      bridgeUrl: this.endpoint?.url ?? null,
      protectionGap: this.endpoint
        ? (this.deps.getSecrets().describeProtectionGap?.() ?? null)
        : null,
      capabilities: {
        task: true,
        status: true,
        cancel: true,
        retry: true,
        output: Boolean(this.deps.outputs)
      }
    }
  }

  workflowAgents(): N8nWorkflowAgentChoice[] {
    return n8nNativeAgentChoices(this.deps)
  }

  apply(input: N8nNativeHostSettings): Promise<N8nNativeHostSettings> {
    const settings = N8nNativeHostSettingsSchema.parse(input)
    const operation = this.pending.then(async () => {
      await this.closeEndpoint()
      this.settings = settings
      if (!settings.enabled) {
        return settings
      }
      const token = readOrCreateN8nBridgeCredential(
        join(this.deps.userDataPath, 'integrations', 'n8n', `${settings.connectionId}.credential`),
        this.deps.getSecrets()
      )
      const { tasks, controls, outputs } = this.createNativeTasks(settings)
      this.endpoint = await startN8nAgentTaskHttp(tasks, outputs, controls, {
        token,
        port: settings.port
      })
      this.nativeTasks = { tasks, controls, outputs }
      const port = Number(new URL(this.endpoint.url).port)
      this.settings = { ...settings, port }
      return this.settings
    })
    this.pending = operation.then(
      () => {},
      () => {}
    )
    return operation
  }

  stop(): Promise<void> {
    const operation = this.pending.then(() => this.closeEndpoint())
    this.pending = operation.then(
      () => {},
      () => {}
    )
    return operation
  }

  credentialForN8n() {
    if (!this.endpoint || !this.settings) {
      throw new Error('n8n_native_host_not_running')
    }
    return {
      id: n8nNativeBridgeCredentialId(this.settings.connectionId),
      name: 'Agent Studio native bridge',
      type: 'httpHeaderAuth' as const,
      data: { name: 'Authorization', value: `Bearer ${this.endpoint.token}` }
    }
  }

  readTask(input: unknown) {
    return this.requiredTasks().tasks.status(input)
  }
  cancelTask(input: unknown) {
    return this.requiredTasks().controls.cancel(input)
  }
  async retryTask(input: unknown) {
    await this.ensureCallbackReady()
    return this.requiredTasks().controls.retry(input)
  }

  async retryEaselStage(
    identity: N8nAgentTaskIdentity,
    prompt: string,
    output: WorkflowTaskSpec['output'],
    binding: NativeSessionBinding
  ) {
    await this.ensureCallbackReady()
    return retryN8nEaselStage(
      this.deps,
      this.requiredTasks().outputs,
      identity,
      prompt,
      output,
      binding
    )
  }

  private createNativeTasks(settings: N8nNativeHostSettings) {
    return createN8nNativeHostTasks(this.deps, settings, {
      automationVerifier: () => this.automationVerifier,
      workflowVerifier: () => this.workflowVerifier,
      reviewVerifier: () => this.reviewVerifier,
      observe: (runId) => this.reviewObserver?.(runId),
      resolveBinding: (id) => this.resolveBinding(id)
    })
  }

  private requiredTasks() {
    if (!this.nativeTasks) {
      const settings = this.configuredSettings()
      if (!settings) {
        throw new Error('n8n_native_host_not_configured')
      }
      this.nativeTasks = this.createNativeTasks(settings)
    }
    return this.nativeTasks
  }

  private async closeEndpoint() {
    const endpoint = this.endpoint
    this.endpoint = null
    this.nativeTasks = null
    await endpoint?.close()
  }
  private resolveBinding(id: string) {
    const managed = this.deps.store.getManagedAgentInstances().find((agent) => agent.id === id)
    const binding = managed ? nativeSessionBindingForManagedAgent(managed, this.deps.store) : null
    if (!binding) {
      throw new Error('n8n_agent_task_binding_unavailable')
    }
    return binding
  }
}
