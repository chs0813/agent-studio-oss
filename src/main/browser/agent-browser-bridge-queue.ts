import { getActiveBrowserAgentSession } from '../runtime/rpc/rpc-active-browser-agent'
import { BrowserWindow } from 'electron'
import { BrowserAgentActivity, type AgentPointerInput } from './browser-agent-activity'
import type { BrowserTabSwitchResult } from '../../shared/runtime-types'
import { BrowserError } from './cdp-bridge'
import { AgentBrowserBridgeActionEffects } from './agent-browser-bridge-action-effects'
import { runWithActionEffects } from './agent-browser-action-effects'
import { isReportingActionEffects } from './agent-browser-action-effects-scope'
import { ORCA_TAB_SESSION_PREFIX } from './agent-browser-orphan-sweep'
import type {
  EnqueueTargetedCommandOptions,
  ResolvedBrowserCommandTarget
} from './agent-browser-bridge-types'

export abstract class AgentBrowserBridgeQueue extends AgentBrowserBridgeActionEffects {
  private readonly agentActivity = new BrowserAgentActivity(
    (pageId) => this.browserManager.getRendererForBrowserPage(pageId),
    (pageId) => {
      const renderer = this.browserManager.getRendererForBrowserPage(pageId)
      const window = renderer ? BrowserWindow.fromWebContents(renderer) : null
      return !!window && window.isVisible() && !window.isMinimized()
    }
  )

  /** Pages the user has taken over; agents may not drive them until they are handed back. */
  private readonly userControlledPages = new Set<string>()

  /**
   * The user takes a page over from its agent, or hands it back. Taking it ends the page's
   * automation session, so the page runs with no debugger attached while the user works in it
   * (sign-in pages refuse a driven browser); the agent's next command after the hand-back
   * starts a fresh session.
   */
  async setUserControl(browserPageId: string, held: boolean): Promise<void> {
    if (!held) {
      this.userControlledPages.delete(browserPageId)
      return
    }
    this.userControlledPages.add(browserPageId)
    await this.destroySession(`${ORCA_TAB_SESSION_PREFIX}${browserPageId}`)
  }

  isUserControlled(browserPageId: string): boolean {
    return this.userControlledPages.has(browserPageId)
  }

  private assertAgentMayDrive(browserPageId: string): void {
    if (this.userControlledPages.has(browserPageId)) {
      throw new BrowserError(
        'browser_user_in_control',
        `The user has taken control of browser page ${browserPageId}. Stop acting on it and wait until they hand control back, then continue.`
      )
    }
  }

  // Show the agent's pointer landing before the input it precedes reaches the page.
  protected override showAgentPointer(
    browserPageId: string,
    guest: Electron.WebContents,
    input: AgentPointerInput
  ): Promise<void> {
    return this.agentActivity.showPointer(browserPageId, guest, input)
  }

  // Why: route tab switch through the command queue so it can't race in-flight commands targeting the old tab.
  async tabSwitch(
    index: number | undefined,
    worktreeId?: string,
    browserPageId?: string
  ): Promise<BrowserTabSwitchResult> {
    return this.enqueueCommand(worktreeId, async () => {
      const tabs = this.getRegisteredTabs(worktreeId)
      // Why: queue delay can change the tab list before execution — recompute against live webContents so no vanished index is activated.
      const liveEntries = [...tabs.entries()].filter(([, wcId]) => this.getWebContents(wcId))
      let switchedIndex = index ?? -1
      let resolvedPageId = browserPageId
      if (resolvedPageId) {
        switchedIndex = liveEntries.findIndex(([tabId]) => tabId === resolvedPageId)
      }
      if (switchedIndex < 0 || switchedIndex >= liveEntries.length) {
        const targetLabel =
          resolvedPageId != null ? `Browser page ${resolvedPageId}` : `Tab index ${index}`
        throw new BrowserError(
          'browser_tab_not_found',
          `${targetLabel} out of range (0-${liveEntries.length - 1})`
        )
      }
      const [tabId, wcId] = liveEntries[switchedIndex]
      this.activeWebContentsId = wcId
      // Why: resolveActiveTab prefers the per-worktree map, so update it or later commands keep routing to the old tab.
      const owningWorktreeId = worktreeId ?? this.browserManager.getWorktreeIdForTab(tabId)
      // Why: `tab switch --page` may omit --worktree, so still update the owning worktree's active slot for later scoped commands.
      if (owningWorktreeId) {
        this.activeWebContentsPerWorktree.set(owningWorktreeId, wcId)
      }
      this.options.onTabsChanged?.(owningWorktreeId ?? undefined)
      return { switched: switchedIndex, browserPageId: tabId }
    })
  }
  // ── Internal ──

  protected async enqueueCommand<T>(
    worktreeId: string | undefined,
    execute: (sessionName: string) => Promise<T>
  ): Promise<T> {
    return this.enqueueTargetedCommand(
      worktreeId,
      undefined,
      async (sessionName) => execute(sessionName),
      { ensureVisible: false }
    )
  }

  /** A command that acts on the page; an agent's gets the effects it caused added to its result. */
  protected enqueuePageAction<T>(
    worktreeId: string | undefined,
    browserPageId: string | undefined,
    execute: (sessionName: string, target: ResolvedBrowserCommandTarget) => Promise<T>,
    options: EnqueueTargetedCommandOptions = {}
  ): Promise<T> {
    return this.enqueueTargetedCommand(worktreeId, browserPageId, execute, {
      ...options,
      reportEffects: options.reportEffects !== false
    })
  }

  protected async enqueueTargetedCommand<T>(
    worktreeId: string | undefined,
    browserPageId: string | undefined,
    execute: (sessionName: string, target: ResolvedBrowserCommandTarget) => Promise<T>,
    options: EnqueueTargetedCommandOptions = {}
  ): Promise<T> {
    this.assertCommandAdmission()
    const target = this.resolveCommandTarget(worktreeId, browserPageId, options.requireScopedTarget)
    this.assertAgentMayDrive(target.browserPageId)
    const sessionName = `${ORCA_TAB_SESSION_PREFIX}${target.browserPageId}`
    // Why: decided at enqueue; a queued command runs under the caller of the one ahead of it.
    const reportEffects = options.reportEffects === true && isReportingActionEffects()

    if (options.ensureSession !== false) {
      await this.ensureSession(sessionName, target.browserPageId, target.webContentsId)
    }
    this.assertCommandAdmission()

    const agentSessionId = getActiveBrowserAgentSession()

    const act: typeof execute = reportEffects
      ? (session, visibleTarget) =>
          runWithActionEffects(
            this.actionEffectsHost(worktreeId, target.browserPageId, session),
            () => execute(session, visibleTarget)
          )
      : execute

    return new Promise<T>((resolve, reject) => {
      let queue = this.commandQueues.get(sessionName)
      if (!queue) {
        queue = []
        this.commandQueues.set(sessionName, queue)
      }
      queue.push({
        execute: async () => {
          // Why: the user may take the page over while this command waited its turn.
          this.assertAgentMayDrive(target.browserPageId)
          const end = agentSessionId
            ? this.agentActivity.beginCommand({
                browserPageId: target.browserPageId,
                worktreeId: this.browserManager.getWorktreeIdForTab(target.browserPageId) ?? null,
                agentSessionId
              })
            : undefined
          try {
            return await this.executeWithVisibleTarget(
              sessionName,
              worktreeId,
              target,
              act,
              options
            )
          } finally {
            end?.()
          }
        },
        resolve: resolve as (value: unknown) => void,
        reject
      })
      this.processQueue(sessionName)
    })
  }

  protected async executeWithVisibleTarget<T>(
    sessionName: string,
    worktreeId: string | undefined,
    target: ResolvedBrowserCommandTarget,
    execute: (sessionName: string, target: ResolvedBrowserCommandTarget) => Promise<T>,
    options: EnqueueTargetedCommandOptions
  ): Promise<T> {
    // Why: the guest throttles while idle; hold it active for this command only.
    const releaseGuest = this.browserManager.holdGuestActive(target.webContentsId)
    try {
      return await this.executeWithVisibleTargetLeased(
        sessionName,
        worktreeId,
        target,
        execute,
        options
      )
    } finally {
      releaseGuest()
    }
  }

  private async executeWithVisibleTargetLeased<T>(
    sessionName: string,
    worktreeId: string | undefined,
    target: ResolvedBrowserCommandTarget,
    execute: (sessionName: string, target: ResolvedBrowserCommandTarget) => Promise<T>,
    options: EnqueueTargetedCommandOptions
  ): Promise<T> {
    if (options.ensureVisible === false) {
      return execute(sessionName, target)
    }

    // Why: inactive panes are display:none; the automation lease makes only this target paintable without selecting it.
    const restore = await this.browserManager.acquireAutomationVisibility(target.webContentsId)
    try {
      const visibleTarget = await this.refreshTargetAfterAutomationVisibility(
        sessionName,
        worktreeId,
        target,
        options
      )
      return await execute(sessionName, visibleTarget)
    } finally {
      restore()
    }
  }

  protected async refreshTargetAfterAutomationVisibility(
    sessionName: string,
    worktreeId: string | undefined,
    target: ResolvedBrowserCommandTarget,
    options: EnqueueTargetedCommandOptions
  ): Promise<ResolvedBrowserCommandTarget> {
    const visibleTarget = this.resolveCommandTarget(worktreeId, target.browserPageId)
    if (visibleTarget.webContentsId === target.webContentsId) {
      return visibleTarget
    }

    if (this.activeWebContentsId === target.webContentsId) {
      this.activeWebContentsId = visibleTarget.webContentsId
    }
    if (worktreeId && this.activeWebContentsPerWorktree.get(worktreeId) === target.webContentsId) {
      this.activeWebContentsPerWorktree.set(worktreeId, visibleTarget.webContentsId)
    }

    // Why: making a parked webview paintable can re-register the page with a new guest webContents; tear down the stale session.
    await this.restartSessionForTarget(
      sessionName,
      visibleTarget.browserPageId,
      visibleTarget.webContentsId,
      { recreate: options.ensureSession !== false }
    )

    return visibleTarget
  }

  protected async processQueue(sessionName: string): Promise<void> {
    if (this.processingQueues.has(sessionName)) {
      return
    }
    this.processingQueues.add(sessionName)

    const queue = this.commandQueues.get(sessionName)
    while (queue && queue.length > 0) {
      const cmd = queue.shift()!
      try {
        const result = await cmd.execute()
        cmd.resolve(result)
      } catch (error) {
        cmd.reject(error)
      }
    }

    if (queue && queue.length === 0 && this.commandQueues.get(sessionName) === queue) {
      this.commandQueues.delete(sessionName)
    }
    this.processingQueues.delete(sessionName)
  }
}
