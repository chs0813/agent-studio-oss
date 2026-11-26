import { managedAgentRolePrompt } from './managed-agent-role-context'
import { closeWorkBuddyBridges } from './workbuddy-bridge-close'
import { bridgeHoldsWork, idleReleaser, readerBridge } from './native-session-held-bridge'
import { nativeSessionTerminalReceipt } from './native-session-turn-interruption'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import { acpPreviousRunState } from './acp-process-ledger'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { WorkBuddyAcpBridge } from './workbuddy-acp-bridge'
import type { WorkBuddyAcpOptions } from './workbuddy-acp-transport'
import type { WorkBuddyRuntime } from './workbuddy-runtime'
import { checkWorkBuddySessionBinding, reserveWorkBuddyWriter } from './workbuddy-session-binding'
import type { WorkBuddyDesktopSession } from './workbuddy-desktop-sessions'
import {
  readWorkBuddyNativeOwner,
  readWorkBuddyRuntimeFacts,
  readWorkBuddyBridgeSettings,
  setWorkBuddySessionControl,
  workBuddySessionCommandInput
} from './workbuddy-session-metadata'

export type WorkBuddyAdapterOptions = WorkBuddyAcpOptions & {
  resolveRuntime: () => Promise<WorkBuddyRuntime>
  readDesktopSession?: (sessionId: string) => WorkBuddyDesktopSession | null
  persistModelSelection?: (binding: NativeSessionBinding, model: string) => Promise<void>
}

export class WorkBuddyAcpSessionAdapter implements NativeSessionAdapter {
  readonly capabilities = NATIVE_SESSION_CAPABILITY_PROFILES.workbuddyAcp
  readonly historySource = 'adapter' as const
  readonly supportsSendGuard = true as const
  readonly supportsTools = true as const
  readonly turnCorrelation = 'session' as const
  readonly exactSessionTurn = true as const
  readonly attachmentInput = {
    image: 'provider_content',
    file: 'local_path_reference',
    directory: 'local_path_reference'
  } as const
  private readonly bridges = new Map<string, WorkBuddyAcpBridge>()
  private readonly opening = new Map<string, Promise<WorkBuddyAcpBridge>>()
  private readonly writing = new Set<string>()
  releaseIdle = idleReleaser(this.bridges, undefined, this.opening, this.writing)
  private readonly listeners = new Set<(event: NativeSessionEvent) => void>()
  private creating = false
  private closing: Promise<void> | null = null
  private runtime: WorkBuddyRuntime | null = null

  constructor(private readonly options: WorkBuddyAdapterOptions) {}

  async prepareMetadata(): Promise<void> {
    this.runtime = await this.options.resolveRuntime()
  }

  getNativeSessionOwner(binding: NativeSessionBinding) {
    return readWorkBuddyNativeOwner(
      binding,
      this.bridges.get(binding.sessionId)?.providerHome ?? this.runtime?.providerHome
    )
  }

  getRuntimeFacts(sessionId: string) {
    return readWorkBuddyRuntimeFacts(
      sessionId,
      sessionId ? this.options.readDesktopSession?.(sessionId) : null
    )
  }

  async resume(binding: NativeSessionBinding, tools?: NativeSessionToolSet) {
    const bridge = await this.readerBridge(binding)
    const result = await bridge.resume()
    if (tools) {
      await bridge.registerTools(tools)
    }
    return result
  }

  async readHistory(binding: NativeSessionBinding, limit: number) {
    return (await this.resume(binding)).messages.slice(-limit)
  }

  async createSession(binding: NativeSessionBinding, tools?: NativeSessionToolSet) {
    if (this.creating || binding.sessionId) {
      throw new Error('native_session_busy')
    }
    this.creating = true
    try {
      const bridge = await this.getBridge(binding)
      const created = await bridge.create()
      if (tools) {
        await bridge.registerTools(tools)
      }
      if (this.bridges.has(created.runtimeSessionId)) {
        throw new Error('native_session_binding_conflict')
      }
      this.bridges.delete(binding.sessionId)
      this.bridges.set(created.runtimeSessionId, bridge)
      return { ...created, messages: [] }
    } finally {
      this.creating = false
    }
  }

  async getSessionControls(binding: NativeSessionBinding) {
    const bridge = await this.readerBridge(binding)
    await bridge.resume()
    return bridge.controls.read()
  }

  async refreshSessionControls(binding: NativeSessionBinding) {
    const previous = this.bridges.get(binding.sessionId)
    const bridge = await this.getBridge(binding)
    reserveWorkBuddyWriter(this.writing, bridge.binding)
    try {
      await bridge.resume()
      if (previous !== bridge) {
        return bridge.controls.read()
      }
      // The original SDK caches models at initialize; reload the same idle SID, never impersonate web-ui.
      const opening = (async () => {
        const next = await this.openBridge(bridge.binding, bridge)
        try {
          await next.resume()
          return next
        } catch (error) {
          await next.close()
          this.bridges.set(binding.sessionId, bridge)
          throw error
        }
      })()
      this.opening.set(binding.sessionId, opening)
      try {
        return (await opening).controls.read()
      } finally {
        this.opening.delete(binding.sessionId)
      }
    } finally {
      this.writing.delete(binding.sessionId)
    }
  }

  async setSessionControl(binding: NativeSessionBinding, id: string, value: SessionOptionValue) {
    reserveWorkBuddyWriter(this.writing, binding)
    try {
      return await setWorkBuddySessionControl(
        await this.getBridge(binding),
        id,
        value,
        this.options
      )
    } finally {
      this.writing.delete(binding.sessionId)
    }
  }

  async respondSessionApproval(binding: NativeSessionBinding, requestId: string, optionId: string) {
    // Answer on the process that asked; a changed binding must not reopen a busy session.
    const live = this.bridges.get(binding.sessionId)
    const open = () => this.readerBridge(binding)
    const bridge = live?.controls.approvals.holds(requestId) ? live : await open()
    bridge.controls.approvals.respond(binding, requestId, optionId)
  }

  async runSessionCommand(binding: NativeSessionBinding, command: string, argument?: string) {
    const bridge = await this.getBridge(binding)
    await this.prompt(binding, await workBuddySessionCommandInput(bridge, command, argument))
  }

  async send(binding: NativeSessionBinding, text: string, options?: NativeSessionSendOptions) {
    await this.prompt(binding, text, options)
  }

  async sendWithReceipt(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ) {
    return nativeSessionTerminalReceipt('workbuddy', await this.prompt(binding, text, options))
  }

  private async prompt(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ) {
    const context = this.options.resolveRoleContext?.(binding) ?? null
    reserveWorkBuddyWriter(this.writing, binding)
    try {
      const bridge = await this.getBridge(binding)
      await bridge.resume(options?.beforeMutation)
      await bridge.applySelection(options?.beforeMutation, binding)
      const result = await bridge.prompt(managedAgentRolePrompt(text, context), options)
      if (!result.aborted) {
        try {
          this.options.recordRoleContext?.(binding, context, result.turnId)
        } catch (error) {
          // A completed native turn must not invite duplicate sends when evidence storage fails.
          console.error('[WorkBuddy] role context recording failed', error)
        }
      }
      return result
    } finally {
      this.writing.delete(binding.sessionId)
    }
  }

  async inspectExecutionState(binding: NativeSessionBinding) {
    return this.bridges.get(binding.sessionId)?.executionState ?? acpPreviousRunState(binding)
  }

  async abort(binding: NativeSessionBinding): Promise<void> {
    const existing = this.bridges.get(binding.sessionId)
    checkWorkBuddySessionBinding(binding, existing)
    await existing?.abort()
  }

  getContext(binding: NativeSessionBinding): ReturnType<WorkBuddyAcpBridge['getContext']> {
    const existing = this.bridges.get(binding.sessionId)
    checkWorkBuddySessionBinding(binding, existing)
    return existing?.getContext() ?? {}
  }

  onEvent(listener: (event: NativeSessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  close(): Promise<void> {
    this.closing ??= this.closeBridges().finally(() => {
      this.closing = null
    })
    return this.closing
  }

  /**
   * Closes the idle WorkBuddy CLIs so the next use launches a fresh one. Used when the Studio
   * account sign-in changes, since a running CLI keeps the login it was launched with.
   */
  releaseIdleBridges = (): Promise<void> => this.closeBridges((bridge) => !bridge.isBusy())

  private closeBridges(eligible?: (bridge: WorkBuddyAcpBridge) => boolean): Promise<void> {
    return closeWorkBuddyBridges(this.bridges, this.opening.values(), eligible)
  }

  /** See `readerBridge`: a read never reopens a session a send or control change holds. */
  private readerBridge(binding: NativeSessionBinding) {
    const answers = (bridge: WorkBuddyAcpBridge) => bridge.answersRead(binding)
    const held = { writing: this.writing, opening: this.opening, bridges: this.bridges, answers }
    return readerBridge(binding.sessionId, held, () => this.getBridge(binding))
  }

  private async getBridge(binding: NativeSessionBinding): Promise<WorkBuddyAcpBridge> {
    if (binding.agent === 'workbuddy' && binding.sessionId && !binding.cwd) {
      await this.prepareMetadata()
      const desktop =
        this.options.readDesktopSession?.(binding.sessionId) ?? this.options.desktopSession
      if (desktop && desktop.sessionId !== binding.sessionId) {
        throw new Error('native_session_binding_conflict')
      }
      binding = { ...binding, cwd: desktop?.cwd }
    }
    checkWorkBuddySessionBinding(binding)
    if (this.closing) {
      throw new Error('native_session_busy')
    }
    const pending = this.opening.get(binding.sessionId)
    if (pending) {
      const bridge = await pending
      checkWorkBuddySessionBinding(binding, bridge)
      return bridge
    }
    const existing = this.bridges.get(binding.sessionId)
    if (existing) {
      checkWorkBuddySessionBinding(binding, existing)
      if (existing.serves(binding)) {
        return existing
      }
      if (bridgeHoldsWork(existing)) {
        throw new Error('native_session_busy')
      }
    }
    const opening = this.openBridge(
      { ...binding, workspaceId: binding.workspaceId ?? existing?.binding.workspaceId },
      existing
    ).finally(() => {
      this.opening.delete(binding.sessionId)
    })
    this.opening.set(binding.sessionId, opening)
    return opening
  }

  private async openBridge(binding: NativeSessionBinding, existing?: WorkBuddyAcpBridge) {
    const recovered = existing?.controls.read().options
    if (existing) {
      // Retain the previous owner until its actual stdio close; never run two writers.
      await existing.close()
    }
    await this.prepareMetadata()
    const runtime = this.runtime
    if (!runtime) {
      throw new Error('workbuddy_original_installation_unavailable')
    }
    const settings = await readWorkBuddyBridgeSettings(
      binding,
      this.options,
      recovered,
      this.bridges,
      (source) => this.getBridge(source)
    )
    const bridge = new WorkBuddyAcpBridge(
      settings.binding,
      runtime,
      {
        ...this.options,
        desktopSession: settings.desktopSession,
        launchSettings: settings.launchSettings
      },
      (event) => this.listeners.forEach((listener) => listener(event))
    )
    if (recovered) {
      bridge.restoreOnResume(recovered)
    }
    if (existing?.registeredTools) {
      bridge.restoreToolsOnResume(existing.registeredTools)
    }
    this.bridges.set(binding.sessionId, bridge)
    return bridge
  }
}
