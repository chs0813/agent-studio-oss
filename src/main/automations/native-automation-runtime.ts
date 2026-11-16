import type {
  AutomationDispatchResult,
  AutomationPrecheckResult,
  AutomationRunOutputSnapshot,
  AutomationRun
} from '../../shared/automations-types'
import { isFinalAutomationRunStatus } from '../../shared/automations-types'
import {
  didAutomationPrecheckPass,
  formatAutomationPrecheckFailure
} from '../../shared/automation-precheck'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { NativeChatAdmissionResult } from '../native-chat/native-chat-send-admission'

type Dependencies = {
  read(runId: string): AutomationRun | undefined
  save(result: AutomationDispatchResult): Promise<AutomationRun>
  prepare(run: AutomationRun): Promise<NativeSessionBinding>
  findAccepted(managedAgentId: string, key: string): Promise<NativeChatQueueItem | null>
  send(binding: NativeSessionBinding, text: string, key: string): Promise<NativeChatAdmissionResult>
  output?(item: NativeChatQueueItem): Promise<AutomationRunOutputSnapshot>
  precheck(run: AutomationRun): Promise<AutomationPrecheckResult | null>
}

/** Automation stores trigger history; the original native queue owns execution and recovery. */
export class NativeAutomationRuntime {
  private readonly pending = new Map<string, Promise<AutomationRun>>()
  constructor(private readonly deps: Dependencies) {}

  dispatch(run: AutomationRun): Promise<AutomationRun> {
    const existing = this.pending.get(run.id)
    if (existing) {
      return existing
    }
    const next = this.dispatchRun(run).finally(() => {
      if (this.pending.get(run.id) === next) {
        this.pending.delete(run.id)
      }
    })
    this.pending.set(run.id, next)
    return next
  }

  async reconcile(runs: AutomationRun[]): Promise<void> {
    for (const run of runs) {
      if (run.nativeTarget && !isFinalAutomationRunStatus(run.status)) {
        try {
          await this.dispatch(run)
        } catch (error) {
          await this.deps.save({
            runId: run.id,
            status: run.status,
            error: error instanceof Error ? error.message : String(error)
          })
        }
      }
    }
  }

  private async dispatchRun(snapshot: AutomationRun): Promise<AutomationRun> {
    let run = this.deps.read(snapshot.id) ?? snapshot
    if (!run.nativeTarget || isFinalAutomationRunStatus(run.status)) {
      return run
    }
    const target = run.nativeTarget
    const key = `automation:${run.id}`
    const accepted = await this.deps.findAccepted(target.managedAgentId, key)
    if (accepted) {
      return this.project(run, accepted)
    }
    // An acknowledged receipt can become unverifiable; its absence cannot authorize a new send.
    if (run.nativeQueueItemId || run.status === 'dispatched') {
      return run
    }
    run = await this.deps.save({ runId: run.id, status: 'dispatching' })
    try {
      const precheck = run.precheckResult ?? (await this.deps.precheck(run))
      if (precheck && !didAutomationPrecheckPass(precheck)) {
        return this.deps.save({
          runId: run.id,
          status: 'skipped_precheck',
          precheckResult: precheck,
          error: formatAutomationPrecheckFailure(precheck)
        })
      }
      if (precheck) {
        run = await this.deps.save({
          runId: run.id,
          status: 'dispatching',
          precheckResult: precheck
        })
      }
      const binding = await this.deps.prepare(run)
      const current = this.deps.read(run.id)
      if (!current || isFinalAutomationRunStatus(current.status)) {
        throw new Error('automation_native_run_closed')
      }
      const admission = await this.deps.send(binding, target.prompt, key)
      if (!admission.ok) {
        throw new Error(admission.error)
      }
      const item = await this.deps.findAccepted(target.managedAgentId, key)
      if (!item || item.id !== admission.queueItemId) {
        throw new Error('automation_native_receipt_unverifiable')
      }
      return this.project(current, item)
    } catch (error) {
      // A lost response after enqueue must recover the original accepted turn.
      const item = await this.deps.findAccepted(target.managedAgentId, key)
      if (item) {
        return this.project(run, item)
      }
      return this.deps.save({
        runId: run.id,
        status: 'dispatch_failed',
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  private async project(run: AutomationRun, item: NativeChatQueueItem): Promise<AutomationRun> {
    if (
      item.text !== run.nativeTarget?.prompt ||
      item.binding.managedAgentId !== run.nativeTarget.managedAgentId ||
      (run.nativeQueueItemId && run.nativeQueueItemId !== item.id)
    ) {
      throw new Error('native_chat_queue_idempotency_conflict')
    }
    const status =
      item.status === 'completed'
        ? 'completed'
        : ['failed', 'cancelled', 'interrupted'].includes(item.status)
          ? 'dispatch_failed'
          : 'dispatched'
    let error =
      status === 'dispatch_failed'
        ? (item.errorCode ?? `native_task_${item.status}`)
        : item.status === 'unknown'
          ? 'automation_native_execution_unverifiable'
          : null
    if (run.nativeQueueItemId === item.id && run.status === status && run.error === error) {
      return run
    }
    let outputSnapshot = run.outputSnapshot
    if (status === 'completed' && this.deps.output) {
      try {
        outputSnapshot = await this.deps.output(item)
      } catch {
        error = 'automation_native_output_unverifiable'
      }
    }
    return this.deps.save({
      runId: run.id,
      status,
      sessionKind: 'native',
      nativeQueueItemId: item.id,
      outputSnapshot,
      error
    })
  }
}
