import { readOnlyNativeSessionControls } from '../../shared/native-session-controls'
import { acquireGrokSessionBridge } from './grok-session-bridge-owner'
import { idleReleaser, SendingSessions } from './native-session-held-bridge'
import { managedAgentRolePrompt } from './managed-agent-role-context'
import { refreshNativeToolSet } from './studio-session-tool-binding'
import { nativeSessionTerminalReceipt } from './native-session-turn-interruption'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import { acpPreviousRunState } from './acp-process-ledger'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
import { preserveNativeMcpProjectOverrides } from '../studio-tools/native-mcp-project-overrides'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import { nativeSessionHome, type NativeSessionOwner } from './native-session-owner'
import { GrokAcpBridge, type GrokAcpPromptResult } from './grok-acp-bridge'
import { normalizeGrokSessionModel, resolveGrokSessionModel } from './grok-session-cwd'
import {
  grokAcpHostPolicy,
  grokAcpWorkspaceCwd,
  grokSessionWorkspacePrompt,
  lockGrokReadOnlyPermission,
  rememberGrokTools,
  type GrokAcpOptions
} from './grok-acp-support'
import type { NativeSessionRuntimeFacts } from '../../shared/native-session-runtime-facts'
import { GrokAcpProcessControls } from './grok-acp-process-controls'

export class GrokAcpSessionAdapter implements NativeSessionAdapter {
  readonly historySource = 'adapter' as const
  readonly attachmentInput = {
    image: 'provider_content',
    file: 'local_path_reference',
    directory: 'local_path_reference'
  } as const
  readonly capabilities = NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp
  readonly supportsTools = true as const
  readonly supportsSendGuard = true as const
  readonly turnCorrelation = 'session' as const
  readonly exactSessionTurn = true as const
  private readonly efforts: GrokAcpProcessControls
  private readonly bridges = new Map<string, GrokAcpBridge>()
  private readonly opening = new Map<string, Promise<GrokAcpBridge>>()
  /** A controls read must not replace the bridge a send is loading. */
  private readonly sending = new SendingSessions(this.opening, this.bridges)
  private closing = false
  releaseIdle = idleReleaser(this.bridges, this.opening, this.sending, () => this.efforts)
  private readonly sessionModels = new Map<string, string | null>()
  private readonly toolSets = new Map<string, NativeSessionToolSet>()
  private readonly listeners = new Set<(event: NativeSessionEvent) => void>()

  constructor(private readonly options: GrokAcpOptions = {}) {
    this.efforts = new GrokAcpProcessControls(options.selections)
  }

  get hostPolicy() {
    return grokAcpHostPolicy(this.options)
  }

  async getSessionControls(binding: NativeSessionBinding) {
    const held = await this.sending.held(binding.sessionId)
    const existing = this.bridges.get(binding.sessionId)
    const bridge = held ?? (existing?.isBusy() ? existing : await this.controlsBridge(binding))
    if (!held && !bridge.isBusy()) {
      await bridge.resume()
    }
    const snapshot = bridge.controls.read()
    this.efforts.decorateReportedModel(snapshot, this.getRuntimeFacts(binding.sessionId)?.model)
    const model = this.efforts.sessionModel(binding.sessionId) ?? binding.model
    this.efforts.decorate(binding, model, snapshot)
    lockGrokReadOnlyPermission(snapshot, this.options.sandboxProfile)
    return held || bridge.isBusy() ? readOnlyNativeSessionControls(snapshot) : snapshot
  }

  async setSessionControl(binding: NativeSessionBinding, id: string, value: SessionOptionValue) {
    const bridge = await this.controlsBridge(binding)
    await this.efforts.write(binding, id, value, {
      bridge,
      stop: async () => {
        await bridge.close()
        this.bridges.delete(binding.sessionId)
      },
      start: async () => {
        await (await this.getBridge(binding, true)).resume()
      },
      discard: async () => {
        const failed = this.bridges.get(binding.sessionId)
        this.bridges.delete(binding.sessionId)
        await failed?.close()
      }
    })
    return this.getSessionControls(binding)
  }

  async runSessionCommand(binding: NativeSessionBinding, command: string, arg?: string) {
    const bridge = await this.controlsBridge(binding)
    await bridge.resume()
    if (!bridge.controls.read().commands.some((entry) => entry.name === command)) {
      throw new Error('native_session_command_unsupported')
    }
    await bridge.prompt(`/${command}${arg ? ` ${arg}` : ''}`)
  }

  async respondSessionApproval(
    binding: NativeSessionBinding,
    requestId: string,
    optionId: string
  ): Promise<void> {
    // The request lives on the process that asked, even if the chat's model or tools changed
    // mid-turn; reopening a bridge for the new binding would refuse while that turn is busy.
    const live = this.bridges.get(binding.sessionId)
    const bridge = live?.controls.approvals.holds(requestId)
      ? live
      : await this.controlsBridge(binding)
    bridge.controls.approvals.respond(binding, requestId, optionId)
  }

  getNativeSessionOwner(binding: NativeSessionBinding): NativeSessionOwner | null {
    return binding.agent === 'grok'
      ? { provider: 'grok', home: nativeSessionHome('grok'), profile: null }
      : null
  }

  onEvent(listener: (event: NativeSessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getContext = (binding: NativeSessionBinding): ReturnType<GrokAcpBridge['getContext']> =>
    this.bridges.get(binding.sessionId)?.getContext() ?? {}

  getRuntimeFacts(sessionId: string): NativeSessionRuntimeFacts | null {
    const model = (this.options.resolveSessionModel ?? resolveGrokSessionModel)(sessionId)
    return model
      ? {
          sessionId,
          source: 'session.summary',
          observedAt: new Date().toISOString(),
          model,
          modelProvider: null,
          approvalPolicy: null,
          sandbox: null
        }
      : null
  }

  async resume(
    binding: NativeSessionBinding,
    tools?: NativeSessionToolSet
  ): Promise<{ runtimeSessionId: string; messages: NativeChatMessage[] }> {
    this.rememberTools(binding, tools)
    return (await this.sending.reader(binding.sessionId, () => this.getBridge(binding))).resume()
  }

  async readHistory(binding: NativeSessionBinding, limit: number) {
    const current = this.bridges.get(binding.sessionId)
    return (
      current?.readHistorySnapshot(
        this.efforts.effectiveBinding(binding),
        this.toolSets.get(binding.sessionId),
        limit
      ) ?? null
    )
  }

  async createSession(
    binding: NativeSessionBinding,
    tools?: NativeSessionToolSet
  ): Promise<{ runtimeSessionId: string; messages: NativeChatMessage[] }> {
    if (this.closing) {
      throw new Error('native_session_busy')
    }
    // Why: the Room MCP identity must enter session/new so its system rules survive a later load.
    tools ??= this.options.resolveTools?.(binding)
    const bridge = new GrokAcpBridge(
      binding,
      {
        ...this.options,
        permissionMode:
          this.options.sandboxProfile === 'read-only'
            ? 'default'
            : this.efforts.permissionMode(binding.sessionId)
      },
      tools,
      (event) => this.emit(event)
    )
    try {
      bridge.configureMcp(await this.additionalMcp(binding))
      if (this.closing) {
        throw new Error('native_session_busy')
      }
      const created = await bridge.create()
      this.sessionModels.set(created.runtimeSessionId, normalizeGrokSessionModel(binding.model))
      this.rememberTools({ ...binding, sessionId: created.runtimeSessionId }, tools)
      return { ...created, messages: [] }
    } finally {
      await bridge.close()
    }
  }

  async send(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<void> {
    await this.promptWithRoleContext(binding, text, options)
  }

  async sendWithReceipt(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    return nativeSessionTerminalReceipt(
      'grok',
      await this.promptWithRoleContext(binding, text, options)
    )
  }

  inspectExecutionState = async (binding: NativeSessionBinding) =>
    this.bridges.get(binding.sessionId)?.executionState ?? acpPreviousRunState(binding)

  async abort(binding: NativeSessionBinding): Promise<void> {
    await (this.bridges.get(binding.sessionId) ?? (await this.getBridge(binding))).abort()
  }

  private async promptWithRoleContext(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<GrokAcpPromptResult> {
    this.rememberTools(
      binding,
      refreshNativeToolSet(
        this.toolSets.get(binding.sessionId) ?? this.options.resolveTools?.(binding),
        binding
      )
    )
    const context = this.options.resolveRoleContext?.(binding) ?? null
    const scoped = grokSessionWorkspacePrompt(grokAcpWorkspaceCwd(binding, this.options), text)
    const result = await this.sending.run(binding.sessionId, async () => {
      const additional = await this.additionalMcp(binding)
      const bridge = await this.getBridge(binding, false, additional, options?.beforeMutation)
      return bridge.prompt(managedAgentRolePrompt(scoped, context), options)
    })
    if (!result.aborted) {
      try {
        this.options.recordRoleContext?.(binding, context, result.turnId)
      } catch (error) {
        // A completed native prompt must not become a rejected send and invite a duplicate.
        console.error('[grok-acp] completed prompt context record failed', error)
      }
    }
    return result
  }

  async close(): Promise<void> {
    this.closing = true
    await Promise.all([...this.opening.values()].map((pending) => pending.catch(() => undefined)))
    await Promise.all([...this.bridges.values()].map((bridge) => bridge.close()))
    this.bridges.clear()
    this.sessionModels.clear()
    this.efforts.clear()
    this.toolSets.clear()
  }

  private rememberTools(binding: NativeSessionBinding, tools?: NativeSessionToolSet): void {
    rememberGrokTools(
      this.toolSets,
      binding,
      tools,
      this.bridges.get(binding.sessionId)?.isBusy() ?? false
    )
  }

  private async controlsBridge(binding: NativeSessionBinding): Promise<GrokAcpBridge> {
    if (this.efforts.isChanging(binding.sessionId)) {
      throw new Error('native_session_busy')
    }
    const effectiveBinding = this.efforts.effectiveBinding(binding)
    const existing = this.bridges.get(binding.sessionId)
    return existing && !existing.isQuarantined() && existing.answersControlsRead(effectiveBinding)
      ? existing
      : this.getBridge(binding)
  }

  private async getBridge(
    binding: NativeSessionBinding,
    changing = false,
    additional?: StudioMcpResolvedServer[],
    beforeMutation?: () => void
  ): Promise<GrokAcpBridge> {
    return acquireGrokSessionBridge(
      {
        options: this.options,
        bridges: this.bridges,
        opening: this.opening,
        sessionModels: this.sessionModels,
        toolSets: this.toolSets,
        efforts: this.efforts,
        isClosing: () => this.closing,
        rememberTools: (value, tools) => this.rememberTools(value, tools),
        emit: (event) => this.emit(event)
      },
      binding,
      changing,
      additional,
      beforeMutation
    )
  }

  private async additionalMcp(binding: NativeSessionBinding): Promise<StudioMcpResolvedServer[]> {
    const effective = { ...binding, cwd: grokAcpWorkspaceCwd(binding, this.options) }
    return preserveNativeMcpProjectOverrides(
      effective,
      (await this.options.resolveMcpServers?.(effective)) ?? []
    )
  }

  private emit(event: NativeSessionEvent): void {
    for (const listener of this.listeners) {
      listener(event)
    }
  }
}
