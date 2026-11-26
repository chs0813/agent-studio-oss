import { refreshNativeToolSet } from './studio-session-tool-binding'
import { homedir } from 'node:os'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent,
  NativeSessionExecutionState,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import { acpPreviousRunState } from './acp-process-ledger'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
import { preserveNativeMcpProjectOverrides } from '../studio-tools/native-mcp-project-overrides'
import { retainMcpNativeSelection } from './native-mcp-session-config'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { managedAgentRolePrompt } from './managed-agent-role-context'
import { nativeSessionTerminalReceipt } from './native-session-turn-interruption'
import { StandardAcpBridge } from './standard-acp-bridge'
import { readStandardAcpControls } from './standard-acp-controls-read'
import { bridgeHoldsWork, closeBridgeEntries, readerBridge } from './native-session-held-bridge'
import { idleReleaser } from './native-session-idle-release'
import type { StandardAcpOptions, StandardAcpProfile } from './standard-acp-profile'

/**
 * Studio's adapter for any agent CLI that speaks standard ACP over stdio. One bridge (one
 * CLI process) per session; a prompt resolves on the session's terminal result, which is
 * what lets a Room correlate the exact turn. System differences live in the profile.
 */
export class StandardAcpAdapter implements NativeSessionAdapter {
  readonly capabilities = NATIVE_SESSION_CAPABILITY_PROFILES.standardAcp
  readonly historySource = 'adapter' as const
  readonly supportsSendGuard = true as const
  readonly supportsTools = true as const
  readonly turnCorrelation = 'session' as const
  readonly exactSessionTurn = true as const
  readonly attachmentInput: NativeSessionAdapter['attachmentInput']
  private readonly bridges = new Map<string, StandardAcpBridge>()
  private readonly opening = new Map<string, Promise<StandardAcpBridge>>()
  private readonly writing = new Set<string>()
  releaseIdle = idleReleaser(this.bridges, this.opening, this.writing)
  private readonly listeners = new Set<(event: NativeSessionEvent) => void>()
  private creating = false
  private closing: Promise<void> | null = null
  /** Bumped by `recycle`; a bridge from an older generation is reopened before its next use. */
  private generation = 0
  private readonly bridgeGeneration = new WeakMap<StandardAcpBridge, number>()

  /** Only a system with its own steer command has it, so the others wait for a safe point. */
  readonly appendInput?: NonNullable<NativeSessionAdapter['appendInput']>

  constructor(
    private readonly profile: StandardAcpProfile,
    private readonly options: StandardAcpOptions = {}
  ) {
    this.attachmentInput = profile.attachmentInput
    if (profile.steerCommand) {
      this.appendInput = async (binding, text, input) =>
        (await this.bridges.get(binding.sessionId)?.appendInput(text, input)) ?? false
    }
  }

  getNativeSessionOwner(binding: NativeSessionBinding) {
    return this.profile.owner?.(binding) ?? null
  }

  async resume(binding: NativeSessionBinding, tools?: NativeSessionToolSet) {
    const bridge = await this.readerBridge(binding, tools)
    return bridge.resume(bridge.tools)
  }

  async readHistory(binding: NativeSessionBinding, limit: number) {
    return (await this.resume(binding)).messages.slice(-limit)
  }

  async createSession(binding: NativeSessionBinding, tools?: NativeSessionToolSet) {
    if (this.creating || binding.sessionId) {
      throw new Error('native_session_busy')
    }
    tools ??= this.options.resolveTools?.(binding)
    this.creating = true
    try {
      const bridge = this.newBridge(binding)
      bridge.configureMcp(await this.additionalMcp(binding))
      const { runtimeSessionId } = await bridge.create(tools)
      if (this.bridges.has(runtimeSessionId)) {
        await bridge.close()
        throw new Error('native_session_binding_conflict')
      }
      this.bridges.set(runtimeSessionId, bridge)
      const transcriptPath = this.profile.transcriptPath?.(runtimeSessionId)
      return {
        runtimeSessionId,
        // The ACP session id is the system's own durable conversation id.
        providerSessionId: runtimeSessionId,
        ...(transcriptPath ? { transcriptPath } : {}),
        messages: []
      }
    } finally {
      this.creating = false
    }
  }

  async getSessionControls(binding: NativeSessionBinding) {
    return readStandardAcpControls(binding, {
      agent: this.profile.agent,
      bridges: this.bridges,
      opening: this.opening,
      writing: this.writing,
      current: (bridge) => this.bridgeGeneration.get(bridge) === this.generation,
      open: () => this.readerBridge(binding)
    })
  }

  async setSessionControl(binding: NativeSessionBinding, id: string, value: SessionOptionValue) {
    this.reserve(binding)
    try {
      const bridge = await this.getBridge(binding)
      await bridge.resume(bridge.tools)
      const controls = await bridge.controls.set(id, value)
      const selectionId = id === this.profile.autoApproveMode?.modeOptionId ? 'acpMode' : id
      this.options.selections?.remember(this.profile.agent, binding.sessionId, selectionId, value)
      return controls
    } finally {
      this.writing.delete(binding.sessionId)
    }
  }

  /** Runs a command the session reported (e.g. the menu's Compact) as the ACP slash prompt.
   *  Why: without this, Hermes and Antigravity refused every menu command as terminal-only. */
  async runSessionCommand(binding: NativeSessionBinding, command: string, argument?: string) {
    const controls = await this.getSessionControls(binding)
    if (!controls.commands.some((entry) => entry.name === command)) {
      throw new Error('native_session_command_unsupported')
    }
    await this.prompt(binding, `/${command}${argument ? ` ${argument}` : ''}`)
  }

  async respondSessionApproval(binding: NativeSessionBinding, requestId: string, optionId: string) {
    // Answer on the process that asked; a changed binding must not reopen a busy session.
    const live = this.bridges.get(binding.sessionId)
    const bridge = live?.controls.approvals.holds(requestId)
      ? live
      : await this.readerBridge(binding)
    bridge.controls.approvals.respond(binding, requestId, optionId)
  }

  async send(binding: NativeSessionBinding, text: string, options?: NativeSessionSendOptions) {
    await this.prompt(binding, text, options)
  }

  async sendWithReceipt(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ) {
    return nativeSessionTerminalReceipt(
      this.profile.agent,
      await this.prompt(binding, text, options)
    )
  }

  private async prompt(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ) {
    const context = this.options.resolveRoleContext?.(binding) ?? null
    this.reserve(binding)
    try {
      const additional = await this.additionalMcp(binding)
      const previous = this.bridges.get(binding.sessionId)
      const selection =
        previous && !previous.servesMcp(additional)
          ? retainMcpNativeSelection(binding, previous.controls.read())
          : binding
      const bridge = await this.getBridge(selection, undefined, additional, options?.beforeMutation)
      await bridge.resume(bridge.tools, options?.beforeMutation)
      await bridge.applySelection(options?.beforeMutation, selection)
      const result = await bridge.prompt(managedAgentRolePrompt(text, context), options)
      if (!result.aborted) {
        try {
          this.options.recordRoleContext?.(binding, context, result.turnId)
        } catch (error) {
          // A completed native turn must not invite duplicate sends when evidence storage fails.
          console.error(`[${this.profile.label}] role context recording failed`, error)
        }
      }
      return result
    } finally {
      this.writing.delete(binding.sessionId)
    }
  }

  /**
   * Every turn of a session runs through this adapter's one bridge (one child CLI process), so
   * this owner's own state is the evidence. A session it has not opened in this lifetime, or
   * one whose cancelled turn may still be winding down, is unverifiable rather than exited.
   */
  async inspectExecutionState(binding: NativeSessionBinding): Promise<NativeSessionExecutionState> {
    const bridge = this.bridges.get(binding.sessionId)
    if (
      this.writing.has(binding.sessionId) ||
      this.opening.has(binding.sessionId) ||
      bridge?.isBusy()
    ) {
      return 'live'
    }
    if (binding.agent !== this.profile.agent) {
      return 'unverifiable'
    }
    if (!bridge) {
      return acpPreviousRunState(binding)
    }
    return bridge.isQuarantined() ? 'unverifiable' : 'exited'
  }

  async abort(binding: NativeSessionBinding): Promise<void> {
    await this.bridges.get(binding.sessionId)?.abort()
  }

  getContext(binding: NativeSessionBinding) {
    return this.bridges.get(binding.sessionId)?.getContext() ?? {}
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

  private async closeBridges(): Promise<void> {
    await Promise.allSettled(this.opening.values())
    await closeBridgeEntries(this.bridges)
  }

  /**
   * Restarts this system's servers without touching other systems or Studio, e.g. after the
   * Google account changed: idle ones close now, one mid-turn finishes and reopens on next use.
   */
  async recycle(): Promise<void> {
    this.generation += 1
    await closeBridgeEntries(
      this.bridges,
      (key, bridge) => bridgeHoldsWork(bridge) || this.writing.has(key) || this.opening.has(key)
    )
  }

  private reserve(binding: NativeSessionBinding): void {
    if (this.writing.has(binding.sessionId)) {
      throw new Error('native_session_busy')
    }
    this.writing.add(binding.sessionId)
  }

  private newBridge(binding: NativeSessionBinding): StandardAcpBridge {
    const bridge = new StandardAcpBridge(binding, this.profile, this.options, (event) => {
      for (const listener of this.listeners) {
        listener(event)
      }
    })
    this.bridgeGeneration.set(bridge, this.generation)
    return bridge
  }

  /** See `readerBridge`: a read never reopens a session a send holds. */
  private readerBridge(binding: NativeSessionBinding, tools?: NativeSessionToolSet) {
    const answers = (bridge: StandardAcpBridge) =>
      this.bridgeGeneration.get(bridge) === this.generation || bridge.hasBackgroundWork()
    const held = { writing: this.writing, opening: this.opening, bridges: this.bridges, answers }
    return readerBridge(binding.sessionId, held, () => this.getBridge(binding, tools))
  }

  /**
   * The open bridge for a session, reopened when it ended or when Room tools now differ:
   * a session's MCP servers are fixed when it is loaded, so new tools need a fresh load.
   */
  private async getBridge(
    binding: NativeSessionBinding,
    tools?: NativeSessionToolSet,
    additional?: StudioMcpResolvedServer[],
    beforeMutation?: () => void
  ): Promise<StandardAcpBridge> {
    if (this.closing) {
      throw new Error('native_session_busy')
    }
    const pending = this.opening.get(binding.sessionId)
    if (pending) {
      await pending
      return this.getBridge(binding, tools, additional, beforeMutation)
    }
    const existing = this.bridges.get(binding.sessionId)
    // A session opened before its own tools were bound (a history read) reloads with them once.
    tools ??= existing?.tools ?? this.options.resolveTools?.(binding)
    tools = refreshNativeToolSet(tools, binding)
    const reusable =
      existing &&
      !existing.isQuarantined() &&
      existing.hasBrowserIdentity(binding) &&
      this.bridgeGeneration.get(existing) === this.generation &&
      (tools === undefined || existing.serves(tools)) &&
      (additional === undefined || existing.servesMcp(additional)) &&
      // A turn runs in the directory its binding names; history reads may have opened elsewhere.
      (!binding.cwd || existing.binding.cwd === binding.cwd)
    if (existing && reusable) {
      return existing
    }
    // Agent work still running after its turn keeps this process, whatever else the binding
    // changed (tools, workspace); those apply once it is idle. Why: a chat-view send named a
    // workspace the process lacked while Antigravity's command waited, and was refused as busy.
    if (existing?.hasBackgroundWork()) {
      return existing
    }
    if (existing && bridgeHoldsWork(existing)) {
      throw new Error('native_session_busy')
    }
    if (existing && additional !== undefined && !existing.canReconfigureMcp()) {
      throw new Error('native_session_busy')
    }
    beforeMutation?.()
    const opening = (async () => {
      // Retain the previous owner until its actual stdio close; never run two writers.
      await existing?.close()
      const bridge = this.newBridge({
        ...binding,
        workspaceId: binding.workspaceId ?? existing?.binding.workspaceId,
        cwd: binding.cwd || existing?.binding.cwd
      })
      bridge.configureMcp(additional ?? [])
      bridge.tools = tools
      this.bridges.set(binding.sessionId, bridge)
      return bridge
    })().finally(() => {
      this.opening.delete(binding.sessionId)
    })
    this.opening.set(binding.sessionId, opening)
    return opening
  }

  private async additionalMcp(binding: NativeSessionBinding): Promise<StudioMcpResolvedServer[]> {
    const effective = {
      ...binding,
      cwd: binding.cwd?.trim()
        ? binding.cwd
        : (this.bridges.get(binding.sessionId)?.binding.cwd ?? homedir())
    }
    return preserveNativeMcpProjectOverrides(
      effective,
      (await this.options.resolveMcpServers?.(effective)) ?? []
    )
  }
}
