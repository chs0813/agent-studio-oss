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
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
import { preserveNativeMcpProjectOverrides } from '../studio-tools/native-mcp-project-overrides'
import { retainMcpNativeSelection } from './native-mcp-session-config'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { managedAgentRolePrompt } from './managed-agent-role-context'
import { nativeSessionTerminalReceipt } from './native-session-turn-interruption'
import { StandardAcpBridge } from './standard-acp-bridge'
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
  private readonly listeners = new Set<(event: NativeSessionEvent) => void>()
  private creating = false
  private closing: Promise<void> | null = null
  /** Bumped by `recycle`; a bridge from an older generation is reopened before its next use. */
  private generation = 0
  private readonly bridgeGeneration = new WeakMap<StandardAcpBridge, number>()

  constructor(
    private readonly profile: StandardAcpProfile,
    private readonly options: StandardAcpOptions = {}
  ) {
    this.attachmentInput = profile.attachmentInput
  }

  getNativeSessionOwner(binding: NativeSessionBinding) {
    return this.profile.owner?.(binding) ?? null
  }

  async resume(binding: NativeSessionBinding, tools?: NativeSessionToolSet) {
    const bridge = await this.getBridge(binding, tools)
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
    const existing = this.bridges.get(binding.sessionId)
    const bridge = existing?.isBusy() ? existing : await this.getBridge(binding)
    if (!bridge.isBusy()) {
      await bridge.resume(bridge.tools)
    }
    return bridge.controls.read()
  }

  async setSessionControl(binding: NativeSessionBinding, id: string, value: SessionOptionValue) {
    this.reserve(binding)
    try {
      const bridge = await this.getBridge(binding)
      await bridge.resume(bridge.tools)
      return await bridge.controls.set(id, value)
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
    const bridge = await this.getBridge(binding)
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
    return bridge && !bridge.isQuarantined() && binding.agent === this.profile.agent
      ? 'exited'
      : 'unverifiable'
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
    await Promise.all(
      [...this.bridges.entries()].map(async ([key, bridge]) => {
        await bridge.close()
        if (this.bridges.get(key) === bridge) {
          this.bridges.delete(key)
        }
      })
    )
  }

  /**
   * Restarts this system's servers without touching other systems or Studio, e.g. after the
   * Google account changed: idle ones close now, one mid-turn finishes and reopens on next use.
   */
  async recycle(): Promise<void> {
    this.generation += 1
    await Promise.all(
      [...this.bridges.entries()].map(async ([key, bridge]) => {
        if (bridge.isBusy() || this.writing.has(key) || this.opening.has(key)) {
          return
        }
        await bridge.close()
        if (this.bridges.get(key) === bridge) {
          this.bridges.delete(key)
        }
      })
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
      this.bridgeGeneration.get(existing) === this.generation &&
      (tools === undefined || existing.serves(tools)) &&
      (additional === undefined || existing.servesMcp(additional)) &&
      // A turn runs in the directory its binding names; history reads may have opened elsewhere.
      (!binding.cwd || existing.binding.cwd === binding.cwd)
    if (existing && reusable) {
      return existing
    }
    if (existing?.isBusy()) {
      throw new Error('native_session_busy')
    }
    if (existing && additional !== undefined && !existing.canReconfigureMcp()) {
      throw new Error('native_session_busy')
    }
    beforeMutation?.()
    const opening = (async () => {
      // Retain the previous owner until its actual stdio close; never run two writers.
      await existing?.close()
      const bridge = this.newBridge({ ...binding, cwd: binding.cwd || existing?.binding.cwd })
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
