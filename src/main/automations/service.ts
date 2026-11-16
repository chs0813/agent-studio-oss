import type { WebContents } from 'electron'

/** All the service asks of the renderer: is it still there, and take this message. Narrower
 *  than WebContents so a test can supply the real shape instead of casting one. */
export type AutomationRendererChannel = Pick<WebContents, 'isDestroyed' | 'send'>
import type { Store } from '../persistence'
import { isN8nAutomationWorkflowRef } from '../../shared/automation-workflow-ref'
import type { N8nWorkflowAutomationRuntime } from './n8n-workflow-automation-runtime'
import {
  isFinalAutomationRunStatus,
  type Automation,
  type AutomationDispatchResult,
  type AutomationPrecheckResult,
  type AutomationRun
} from '../../shared/automations-types'
import type { ClaudeUsageStore } from '../claude-usage/store'
import type { CodexUsageStore } from '../codex-usage/store'
import { runAutomationPrecheckForRun } from './automation-precheck-service'
import type { AutomationRunTargetResult } from './run-target-resolution'
import { writeAutomationRunUsage } from './run-usage-collection'
import type { HeadlessAutomationDispatcher } from './headless-dispatch'
import { clearAutomationDispatchTokens } from './dispatch-tokens'
import { dispatchTerminalAutomation } from './terminal-automation-dispatch'
import { AutomationRunCompletionWatcher } from './run-completion-watcher'
import { createAutomationRunWriter, type AutomationRunWriter } from './automation-run-writer'
import { recordRefusedAutomationRun } from './dispatch-refusal'
import type {
  AutomationsChangedPayload,
  PublishAutomationsChanged
} from '../../shared/runtime-client-events'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import {
  dispatchWorkflowAutomation,
  reconcileWorkflowAutomationRuns
} from './workflow-automation-lifecycle'
import {
  isAutomationRendererDispatchAvailable,
  resolveAutomationDispatchTarget
} from './automation-dispatch-availability'
import { evaluateAutomationSchedules } from './evaluate-automation-schedules'
import { AutomationInspectionTicks } from './automation-inspection-ticks'
import type { AutomationServiceOptions } from './automation-service-options'
import { StudioAutomationActions, type StudioActionInputs } from './studio-automation-actions'
import { deliverAutomationEvent } from './studio-automation-events'

export class AutomationService {
  readonly inspectionTicks = new AutomationInspectionTicks()
  private studioActions: StudioAutomationActions | null = null

  setStudioActions(input: StudioActionInputs | null): void {
    this.studioActions = input ? new StudioAutomationActions({ ...input, store: this.store }) : null
  }

  deliverEvent = (event: unknown): Promise<AutomationRun[]> =>
    deliverAutomationEvent({
      event,
      store: this.store,
      runs: this.runs,
      actions: this.studioActions,
      dispatch: (automation, run) =>
        this.requestDispatch(automation, run, this.resolveTarget(automation))
    })

  private readonly store: Store
  private readonly tickMs: number
  private timer: ReturnType<typeof setTimeout> | null = null
  private webContents: AutomationRendererChannel | null = null
  private rendererReady = false
  private evaluating = false
  private readonly claudeUsage: ClaudeUsageStore | null
  private readonly codexUsage: CodexUsageStore | null
  private readonly allowRemoteHostScheduling: boolean
  private readonly nativeDispatcher
  private readonly headlessDispatcher: HeadlessAutomationDispatcher | null
  private readonly n8nWorkflowDispatcher: N8nWorkflowAutomationRuntime | null
  private workflowRunReader: (() => WorkflowRunRecord[]) | null = null
  private readonly publish: PublishAutomationsChanged | null
  private readonly runs: AutomationRunWriter
  private readonly completionWatcher: AutomationRunCompletionWatcher | null
  /** Installed by desktop IPC registration, where external probes live; null on
   *  runtime servers. Orca's own automation traffic parks queued external
   *  probes behind this lease, whichever transport carried it. */
  externalProbePriority: (<T>(run: () => T) => T) | null = null

  constructor(store: Store, opts: AutomationServiceOptions = {}) {
    this.store = store
    this.tickMs = opts.tickMs ?? 60 * 1000
    this.claudeUsage = opts.claudeUsage ?? null
    this.codexUsage = opts.codexUsage ?? null
    this.allowRemoteHostScheduling = opts.allowRemoteHostScheduling ?? false
    this.nativeDispatcher = opts.nativeDispatcher ?? null
    this.headlessDispatcher = opts.headlessDispatcher ?? null
    this.n8nWorkflowDispatcher = opts.n8nWorkflowDispatcher ?? null
    this.workflowRunReader = opts.workflowRunReader ?? null
    this.publish = opts.onAutomationsChanged ?? null
    this.runs = createAutomationRunWriter(store, this.publish)
    this.completionWatcher = opts.terminalObserver
      ? new AutomationRunCompletionWatcher({
          observer: opts.terminalObserver,
          readRun: (automationId, runId) =>
            this.store.listAutomationRuns(automationId).find((entry) => entry.id === runId) ?? null,
          markDispatchResult: (result) => this.markDispatchResult(result)
        })
      : null
  }

  /** CRUD callers publish through the service so every authority write lands on
   *  the same local + runtime client-event pair. */
  publishAutomationsChanged(payload: AutomationsChangedPayload = {}): void {
    this.publish?.(payload)
  }

  setWebContents(webContents: AutomationRendererChannel | null): void {
    this.webContents = webContents
    this.rendererReady = false
  }

  setRendererReady(): void {
    this.rendererReady = true
    // Why: the renderer publishes the desktop window graph, so only after it
    // attaches can an unresolvable pane mean a lost terminal rather than "not yet".
    this.completionWatcher?.markTerminalSurfaceReady()
    void this.evaluateDueRuns()
  }

  /** The execution authority remains the source of truth; automation retains only its trigger history. */
  setWorkflowRunReader(reader: (() => WorkflowRunRecord[]) | null): void {
    this.workflowRunReader = reader
    void this.reconcileWorkflowRuns()
  }

  start(): void {
    if (this.timer) {
      return
    }
    this.inspectionTicks.pulse()
    let lastScheduleScan = Date.now()
    const delay = () =>
      Math.min(
        Math.max(0, this.tickMs - (Date.now() - lastScheduleScan)),
        this.inspectionTicks.nextDelay(Date.now(), this.tickMs)
      )
    const schedule = () => {
      if (!this.timer) {
        return
      }
      clearTimeout(this.timer)
      this.timer = setTimeout(tick, delay())
    }
    const tick = () => {
      this.inspectionTicks.pulse()
      if (Date.now() - lastScheduleScan >= this.tickMs) {
        lastScheduleScan = Date.now()
        void this.evaluateDueRuns()
      }
      schedule()
    }
    this.inspectionTicks.onChanged = schedule
    this.timer = setTimeout(tick, delay())
    this.completionWatcher?.reconcileRetainedRuns(this.store.listAutomationRuns())
    // Why: headless serve never gets a renderer-ready IPC, but due runs still
    // need the same startup catch-up pass desktop gets after renderer attach.
    if (
      this.rendererReady ||
      this.headlessDispatcher ||
      this.nativeDispatcher ||
      this.studioActions
    ) {
      // Serve adopts its daemon PTYs and publishes its graph before start(), so
      // its terminal surface is already as answerable as it will get.
      if (this.rendererReady || this.headlessDispatcher) {
        this.completionWatcher?.markTerminalSurfaceReady()
      }
      void this.evaluateDueRuns()
    }
  }

  stop(): void {
    this.completionWatcher?.dispose()
    if (!this.timer) {
      return
    }
    clearTimeout(this.timer)
    this.timer = null
    this.inspectionTicks.onChanged = null
  }

  async runNow(automationId: string): Promise<AutomationRun> {
    const automation = this.store.listAutomations().find((entry) => entry.id === automationId)
    if (!automation) {
      throw new Error('Automation not found.')
    }
    await this.reconcileWorkflowRuns()
    if (automation.action && automation.action.type !== 'prompt_agent') {
      const run = await this.studioActions?.evaluate(automation, Date.now(), this.runs, true)
      if (!run) {
        throw new Error('The automation action is waiting for its original ticket owner.')
      }
      return run
    }
    const run = this.runs.createRun(automation, Date.now(), 'manual')
    return await this.requestDispatch(automation, run, this.resolveTarget(automation))
  }

  /** The run-history row doc:94 pairs with the typed refusal an execute fence throws. */
  recordRefusedRun(automationId: string): void {
    recordRefusedAutomationRun({
      store: this.store,
      runs: this.runs,
      automationId,
      allowRemoteHostScheduling: this.allowRemoteHostScheduling
    })
  }

  runPrecheck(automationId: string, runId: string): Promise<AutomationPrecheckResult | null> {
    return runAutomationPrecheckForRun({
      store: this.store,
      automationId,
      runId,
      resolveTarget: (automation) => this.resolveTarget(automation)
    })
  }

  async markDispatchResult(result: AutomationDispatchResult): Promise<AutomationRun> {
    const run = this.runs.updateRun(result)
    clearAutomationDispatchTokens(run.automationId, run.id)
    if (!isFinalAutomationRunStatus(run.status)) {
      if (run.status === 'dispatched' && run.sessionKind === 'terminal') {
        this.completionWatcher?.watch(run)
      }
      return run
    }
    this.completionWatcher?.forget(run.id)
    // Why: the renderer's mark-completed effect can re-fire for the same run
    // before refresh() flips its status snapshot off 'dispatched'. Re-running
    // collectRunUsage advances the attribution window and can rewrite an
    // already-collected 'known' usage to 'unavailable'/'ambiguous_session'.
    if (run.usage) {
      return run
    }
    return await writeAutomationRunUsage({
      store: this.store,
      runs: this.runs,
      run,
      claudeUsage: this.claudeUsage,
      codexUsage: this.codexUsage
    })
  }

  private async evaluateDueRuns(): Promise<void> {
    if (this.evaluating) {
      return
    }
    this.evaluating = true
    try {
      await this.reconcileWorkflowRuns()
      await this.studioActions?.reconcile(this.runs)
      await evaluateAutomationSchedules({
        store: this.store,
        runs: this.runs,
        studioActions: this.studioActions,
        resolveTarget: (automation) => this.resolveTarget(automation),
        n8nDispatcherAvailable: Boolean(this.n8nWorkflowDispatcher),
        canDispatch: (automation) =>
          Boolean(automation.managedAgentId && this.nativeDispatcher) ||
          Boolean(automation.workflowRef && !isN8nAutomationWorkflowRef(automation.workflowRef)) ||
          isAutomationRendererDispatchAvailable(this.webContents, this.rendererReady) ||
          Boolean(this.headlessDispatcher) ||
          (isN8nAutomationWorkflowRef(automation.workflowRef) &&
            Boolean(this.n8nWorkflowDispatcher)),
        requestDispatch: (automation, run, target) => this.requestDispatch(automation, run, target)
      })
    } finally {
      this.evaluating = false
    }
  }
  private resolveTarget(automation: Automation): AutomationRunTargetResult {
    return resolveAutomationDispatchTarget(this.store, automation, this.allowRemoteHostScheduling)
  }

  private async requestDispatch(
    automation: Automation,
    run: AutomationRun,
    target: AutomationRunTargetResult
  ): Promise<AutomationRun> {
    if (!target.ok) {
      return this.runs.updateRun({
        runId: run.id,
        status: 'skipped_unavailable',
        workspaceId: automation.workspaceId,
        error: target.error
      })
    }
    // Workflow definitions are owned by the Workflow execution authority.
    // Never fall back to a terminal prompt and silently bypass the referenced
    // published version when an interactive renderer is unavailable.
    const workflowRun = await dispatchWorkflowAutomation({
      automation,
      run,
      store: this.store,
      runs: this.runs,
      n8nDispatcher: this.n8nWorkflowDispatcher,
      runPrecheck: () => this.runPrecheck(automation.id, run.id)
    })
    if (workflowRun) {
      return workflowRun
    }
    if (run.nativeTarget) {
      if (this.nativeDispatcher) {
        return this.nativeDispatcher.dispatch(run)
      }
      return this.runs.updateRun({
        runId: run.id,
        status: 'skipped_unavailable',
        error: 'automation_native_owner_unavailable'
      })
    }
    return dispatchTerminalAutomation({
      automation,
      run,
      target,
      runs: this.runs,
      webContents: this.webContents,
      rendererReady: this.rendererReady,
      headlessDispatcher: this.headlessDispatcher,
      runPrecheck: () => this.runPrecheck(automation.id, run.id),
      markDispatchResult: (result) => this.markDispatchResult(result),
      watchRun: (dispatched) => this.completionWatcher?.watch(dispatched)
    })
  }

  private async reconcileWorkflowRuns(): Promise<void> {
    // Why: `this` is stable, so the cross-call in-flight mutex holds across passes.
    await reconcileWorkflowAutomationRuns(this, this.store, this.workflowRunReader, (result) =>
      this.markDispatchResult(result)
    )
    await this.nativeDispatcher?.reconcile(this.store.listAutomationRuns())
    await this.n8nWorkflowDispatcher?.reconcile(this.store.listAutomationRuns(), (result) =>
      this.markDispatchResult(result)
    )
  }
}
