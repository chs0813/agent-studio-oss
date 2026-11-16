import {
  isFinalAutomationRunStatus,
  type Automation,
  type AutomationRun,
  type AutomationDispatchResult,
  type AutomationPrecheckResult
} from '../../shared/automations-types'
import {
  isN8nAutomationWorkflowRef,
  type N8nAutomationWorkflowRef,
  type N8nAutomationExecution
} from '../../shared/automation-workflow-ref'
import type { AutomationRunWriter } from './automation-run-writer'
import type { N8nEngineConnection } from '../workflow-n8n/n8n-engine-connection'
import type { N8nNativeHost } from '../workflow-n8n/n8n-native-host'
import { readN8nAutomationTrigger } from '../workflow-n8n/n8n-automation-trigger'
import { N8nExecutionControlOwner } from '../workflow-n8n/n8n-execution-controls'
import {
  didAutomationPrecheckPass,
  formatAutomationPrecheckFailure
} from '../../shared/automation-precheck'
import { z } from 'zod'
import type { N8nAutomationNativeAdmission } from './n8n-automation-native-admission'
import type { N8nEngineClient } from '../workflow-n8n/n8n-engine-client'
import {
  isN8nVersionApplied,
  type N8nPublicationReader,
  type N8nPublicationStatus
} from '../../shared/n8n-publication-status'

type Dependencies = {
  readPublicationStatus?: N8nPublicationReader
  ready?: () => Promise<void>
  connection: Pick<N8nEngineConnection, 'client' | 'status' | 'verifiedNativeEngineIdentities'>
  host: Pick<N8nNativeHost, 'credentialForN8n' | 'readTask' | 'cancelTask'> &
    Partial<Pick<N8nNativeHost, 'status' | 'credentialIdentity' | 'ensureCallbackReady'>>
}

/** Reuses Orca trigger history; business execution and accepted tasks stay with their original owners. */
export class N8nWorkflowAutomationRuntime {
  private reconciliation: Promise<void> | null = null
  private nativeAdmission: N8nAutomationNativeAdmission | null = null
  constructor(private readonly deps: Dependencies) {}

  bindNativeAdmission(admission: N8nAutomationNativeAdmission): void {
    this.nativeAdmission = admission
  }

  async prepareNativeTask(request: unknown) {
    if (!this.nativeAdmission) {
      throw new Error('n8n_automation_native_admission_unavailable')
    }
    return this.nativeAdmission.prepare(request)
  }

  async reference(connectionId: string, workflowId: string): Promise<N8nAutomationWorkflowRef> {
    const reference = await this.publishedReference(connectionId, workflowId)
    const publication = await this.publicationStatus(connectionId, workflowId)
    if (!isN8nVersionApplied(publication, reference.version)) {
      throw new Error('n8n_automation_publication_unverified')
    }
    return reference
  }

  async publicationStatus(connectionId: string, workflowId: string): Promise<N8nPublicationStatus> {
    if (this.deps.connection.status().settings?.connectionId !== connectionId) {
      throw new Error('n8n_automation_connection_changed')
    }
    const result: N8nPublicationStatus = (await this.deps.readPublicationStatus?.(workflowId)) ?? {
      status: 'unverifiable',
      reason: 'unavailable'
    }
    if (this.deps.connection.status().settings?.connectionId !== connectionId) {
      throw new Error('n8n_automation_connection_changed')
    }
    return result
  }

  /** Shared original metadata/identity checks; already frozen consumers need no editor login. */
  private async publishedReference(
    connectionId: string,
    workflowId: string
  ): Promise<N8nAutomationWorkflowRef> {
    if (this.deps.ready) {
      await this.deps.ready()
    }
    if (this.deps.connection.status().settings?.connectionId !== connectionId) {
      throw new Error('n8n_automation_connection_changed')
    }
    const [engineConnectionId] = await this.deps.connection.verifiedNativeEngineIdentities()
    const client = this.deps.connection.client()
    const workflow = await client.getWorkflow(workflowId)
    if (!workflow.active || !workflow.activeVersionId || !engineConnectionId) {
      throw new Error('n8n_automation_published_workflow_required')
    }
    const version = await client.getWorkflowVersion(workflow.id, workflow.activeVersionId)
    if (version.workflowId !== workflow.id || version.versionId !== workflow.activeVersionId) {
      throw new Error('n8n_automation_published_version_unverifiable')
    }
    const trigger = readN8nAutomationTrigger(version)
    const credentialId =
      this.deps.host.credentialIdentity?.() ?? this.deps.host.credentialForN8n().id
    if (!trigger || trigger.credentialId !== credentialId) {
      throw new Error('n8n_automation_protected_template_required')
    }
    if (this.deps.connection.status().settings?.connectionId !== connectionId) {
      throw new Error('n8n_automation_connection_changed')
    }
    return {
      workflowId,
      version: workflow.activeVersionId,
      executionAuthority: 'n8n',
      engineConnectionId,
      webhookPath: trigger.path
    }
  }

  async dispatch(input: {
    automation: Automation
    run: AutomationRun
    runs: AutomationRunWriter
    runPrecheck: () => Promise<AutomationPrecheckResult | null>
  }): Promise<AutomationRun> {
    const { automation, run, runs } = input
    const ref = automation.workflowRef
    if (!isN8nAutomationWorkflowRef(ref)) {
      throw new Error('n8n_automation_reference_required')
    }
    // Persisted intent means the request may already be accepted. Restart never resends it.
    if (run.n8nExecution || run.status !== 'pending') {
      return run
    }
    let prepared: { client: N8nEngineClient; token: string } | null = null
    try {
      const settings = this.deps.connection.status().settings
      if (!settings) {
        throw new Error('n8n_automation_service_unavailable')
      }
      const current = await this.publishedReference(settings.connectionId, ref.workflowId)
      if (
        current.engineConnectionId !== ref.engineConnectionId ||
        current.version !== ref.version ||
        current.webhookPath !== ref.webhookPath
      ) {
        throw new Error('n8n_automation_published_version_changed')
      }
      const precheck =
        run.trigger === 'scheduled' && automation.precheck ? await input.runPrecheck() : null
      if (precheck && !didAutomationPrecheckPass(precheck)) {
        return runs.updateRun({
          runId: run.id,
          status: 'skipped_precheck',
          precheckResult: precheck,
          error: formatAutomationPrecheckFailure(precheck)
        })
      }
      if (this.deps.connection.status().settings?.connectionId !== settings.connectionId) {
        throw new Error('n8n_automation_connection_changed')
      }
      await this.deps.host.ensureCallbackReady?.()
      if (this.deps.connection.status().settings?.connectionId !== settings.connectionId) {
        throw new Error('n8n_automation_connection_changed')
      }
      const credential = this.deps.host.credentialForN8n()
      prepared = {
        client: this.deps.connection.client(),
        token: credential.data.value.replace(/^Bearer /, '')
      }
    } catch (error) {
      return runs.updateRun({
        runId: run.id,
        status: 'dispatch_failed',
        error: error instanceof Error ? error.message : 'n8n_automation_preflight_failed'
      })
    }
    if (!prepared) {
      throw new Error('n8n_automation_preflight_missing')
    }
    const { input: payload, ...identity } = ref
    const n8nExecution: N8nAutomationExecution = { ...identity, executionId: null }
    const intent = runs.updateRun({
      runId: run.id,
      status: 'dispatching',
      sessionKind: 'workflow',
      n8nExecution,
      error: null
    })
    try {
      const acknowledgement = await prepared.client.triggerAutomation(
        ref.webhookPath,
        prepared.token,
        {
          studioAutomation: {
            intentId: run.id,
            workflowId: ref.workflowId,
            versionId: ref.version
          },
          ...(payload === undefined ? {} : { input: payload })
        }
      )
      if (acknowledgement.workflowId !== ref.workflowId || acknowledgement.intentId !== run.id) {
        throw new Error('n8n_automation_acknowledgement_mismatch')
      }
      return runs.updateRun({
        runId: run.id,
        status: 'dispatched',
        n8nExecution: { ...n8nExecution, executionId: acknowledgement.executionId },
        error: null
      })
    } catch {
      // A dropped response is not rejection. Keep the concurrency lease until original state is found.
      return runs.updateRun({
        runId: run.id,
        status: intent.status,
        error: 'n8n_automation_delivery_unverifiable'
      })
    }
  }

  reconcile(
    runs: AutomationRun[],
    update: (result: AutomationDispatchResult) => Promise<AutomationRun>
  ): Promise<void> {
    if (this.reconciliation) {
      return this.reconciliation
    }
    const operation = this.reconcileOriginalRuns(runs, update)
    this.reconciliation = operation.finally(() => {
      this.reconciliation = null
    })
    return this.reconciliation
  }

  private async reconcileOriginalRuns(
    runs: AutomationRun[],
    update: (result: AutomationDispatchResult) => Promise<AutomationRun>
  ) {
    for (const run of runs) {
      if (!run.n8nExecution || isFinalAutomationRunStatus(run.status)) {
        continue
      }
      try {
        const ref = run.n8nExecution
        const identities = await this.deps.connection.verifiedNativeEngineIdentities()
        if (!identities.includes(ref.engineConnectionId)) {
          continue
        }
        const client = this.deps.connection.client()
        let executionId = ref.executionId
        if (!executionId) {
          // A bounded original history lookup repairs response loss; a miss never authorizes replay.
          const page = await client.listExecutions({ workflowId: ref.workflowId, limit: 100 })
          for (const candidate of page.data) {
            const original = await client.getExecutionSnapshot(candidate.id)
            const input = original.data?.resultData.runData?.Start?.[0]?.data?.main[0]?.[0]?.json
            const body = z
              .object({ body: z.object({ studioAutomation: z.object({ intentId: z.string() }) }) })
              .safeParse(input)
            if (body.success && body.data.body.studioAutomation.intentId === run.id) {
              if (executionId) {
                throw new Error('n8n_automation_duplicate_execution')
              }
              executionId = candidate.id
            }
          }
          if (!executionId) {
            continue
          }
          await update({
            runId: run.id,
            status: 'dispatched',
            n8nExecution: { ...ref, executionId },
            error: null
          })
        }
        const controls = await new N8nExecutionControlOwner(
          client,
          this.deps.host,
          identities
        ).read(executionId)
        const native = controls.nativeTask
        if (
          native.state === 'unverifiable' ||
          (native.state === 'known' &&
            !['completed', 'interrupted', 'cancelled', 'failed'].includes(native.status))
        ) {
          continue
        }
        const status = controls.execution.status
        if (!['success', 'error', 'canceled'].includes(status)) {
          continue
        }
        const matches =
          controls.execution.workflowId === ref.workflowId &&
          controls.execution.workflowVersionId === ref.version
        await update({
          runId: run.id,
          status: status === 'success' && matches ? 'completed' : 'dispatch_failed',
          error: matches
            ? status === 'success'
              ? null
              : `n8n_execution_${status}`
            : 'n8n_automation_execution_version_mismatch'
        })
      } catch {
        // Unreachable service, unreadable original task or ambiguous identity preserves non-terminal history.
      }
    }
  }
}
