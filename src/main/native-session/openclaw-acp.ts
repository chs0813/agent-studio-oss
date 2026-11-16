import { inspectOpenClawExecutionState } from './openclaw-execution-state'
import { managedAgentRolePrompt } from './managed-agent-role-context'
import { nativeSessionTerminalReceipt } from './native-session-turn-interruption'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import {
  withOpenClawGatewayPermissions,
  setOpenClawGatewayPermission
} from './openclaw-gateway-permissions'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { homedir } from 'node:os'
import { nativeSessionHome, type NativeSessionOwner } from './native-session-owner'
import {
  isStudioManagedOpenClawGatewaySessionKey,
  resolveOpenClawCreateGatewayKey
} from '../../shared/openclaw-gateway-session'
import { OpenClawAcpBridge } from './openclaw-acp-bridge'
import type { OpenClawAcpOptions } from './openclaw-acp-support'
import { resolveOpenClawNativeSessionBinding } from './openclaw-session-identity'
import { readOpenClawSqliteNativeChatHistory } from './openclaw-sqlite-history'
import { join } from 'node:path'
import { readOpenClawContextSnapshot } from './openclaw-context-snapshot'
import type { NativeChatContextUsage } from '../../shared/native-chat-context-usage'
import { recordNativeSessionEvent } from './native-session-diagnostics'
import { studioDiagnosticErrorCode } from '../observability/studio-diagnostic-fields'
import type { NativeSessionRuntimeFacts } from '../../shared/native-session-runtime-facts'

/**
 * Gateway-backed OpenClaw session adapter.
 *
 * One ACP bridge is retained for each provider session key. Opening or
 * switching the chat does not create a new OpenClaw agent process for every
 * message; subsequent turns reuse the same Gateway-owned session identity.
 */
export class OpenClawAcpSessionAdapter implements NativeSessionAdapter {
  readonly historySource = 'adapter' as const
  readonly attachmentInput = {
    image: 'provider_content',
    file: 'local_path_reference',
    directory: 'local_path_reference'
  } as const
  readonly capabilities = NATIVE_SESSION_CAPABILITY_PROFILES.openclawAcp
  readonly supportsSendGuard = true as const
  /** ACP v1 serializes prompts per session but does not expose a wire run id. */
  readonly turnCorrelation = 'session' as const
  readonly exactSessionTurn = true as const
  private readonly bridges = new Map<string, OpenClawAcpBridge>()
  private readonly listeners = new Set<(event: NativeSessionEvent) => void>()
  private readonly contextSnapshots = new Map<string, NativeChatContextUsage>()
  private readonly contextRefreshes = new Map<string, Promise<void>>()
  private closed = false

  constructor(private readonly options: OpenClawAcpOptions = {}) {}

  inspectExecutionState = (binding: NativeSessionBinding) =>
    inspectOpenClawExecutionState(binding, this.options, this.bridges, this.closed)

  async getSessionControls(binding: NativeSessionBinding) {
    const resolved = await resolveOpenClawNativeSessionBinding(
      binding,
      this.options.stateDir ? join(this.options.stateDir, 'agents') : undefined
    )
    await this.resume(resolved)
    const bridge = this.getBridge(resolved)
    return withOpenClawGatewayPermissions(bridge.controls.read(), resolved, this.options)
  }

  async setSessionControl(binding: NativeSessionBinding, id: string, value: SessionOptionValue) {
    const resolved = await resolveOpenClawNativeSessionBinding(
      binding,
      this.options.stateDir ? join(this.options.stateDir, 'agents') : undefined
    )
    await this.resume(resolved)
    const bridge = this.getBridge(resolved)
    if (id === 'permissionMode') {
      await setOpenClawGatewayPermission(resolved, value, this.options, bridge.isBusy())
      this.listeners.forEach((listener) => listener({ binding: resolved, controlsChanged: true }))
      return withOpenClawGatewayPermissions(bridge.controls.read(), resolved, this.options)
    }
    return bridge.controls.set(id, value)
  }

  async runSessionCommand(binding: NativeSessionBinding, command: string, arg?: string) {
    const resolved = await resolveOpenClawNativeSessionBinding(
      binding,
      this.options.stateDir ? join(this.options.stateDir, 'agents') : undefined
    )
    await this.resume(resolved)
    const bridge = this.getBridge(resolved)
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
    const resolved = await resolveOpenClawNativeSessionBinding(
      binding,
      this.options.stateDir ? join(this.options.stateDir, 'agents') : undefined
    )
    const bridge = this.getBridge(resolved)
    bridge.controls.approvals.respond(binding, requestId, optionId)
  }

  getNativeSessionOwner(binding: NativeSessionBinding): NativeSessionOwner | null {
    return binding.agent === 'openclaw'
      ? { provider: 'openclaw', home: nativeSessionHome('openclaw'), profile: null }
      : null
  }

  onEvent(listener: (event: NativeSessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getContext(binding: NativeSessionBinding): ReturnType<OpenClawAcpBridge['getContext']> {
    const live = this.bridges.get(binding.sessionId)?.getContext() ?? {}
    const cached = this.contextSnapshots.get(binding.sessionId)
    return cached && (!live.contextUsage || cached.updatedAt > live.contextUsage.updatedAt)
      ? { ...live, contextUsage: cached }
      : live
  }

  getRuntimeFacts(sessionId: string): NativeSessionRuntimeFacts | null {
    return this.bridges.get(sessionId)?.getRuntimeFacts() ?? null
  }

  async requestContextSnapshot(binding: NativeSessionBinding): Promise<void> {
    if (binding.agent !== 'openclaw' || this.closed) {
      return
    }
    const existing = this.contextRefreshes.get(binding.sessionId)
    if (existing) {
      return existing
    }
    const refresh = (async () => {
      const resolved = await resolveOpenClawNativeSessionBinding(
        binding,
        this.options.stateDir ? join(this.options.stateDir, 'agents') : undefined
      )
      const contextUsage = await readOpenClawContextSnapshot(
        resolved,
        this.options.stateDir,
        this.options.command
      )
      if (contextUsage && !this.closed) {
        this.contextSnapshots.set(binding.sessionId, contextUsage)
        for (const listener of this.listeners) {
          listener({ binding, contextUsage })
        }
      }
    })()
    this.contextRefreshes.set(binding.sessionId, refresh)
    try {
      await refresh
    } finally {
      this.contextRefreshes.delete(binding.sessionId)
    }
  }

  async resume(
    binding: NativeSessionBinding
  ): Promise<{ runtimeSessionId: string; messages: NativeChatMessage[] }> {
    const resolvedBinding = await resolveOpenClawNativeSessionBinding(
      binding,
      this.options.stateDir ? join(this.options.stateDir, 'agents') : undefined
    )
    const bridge = this.getBridge(resolvedBinding)
    try {
      return await bridge.resume()
    } catch (error) {
      // OpenClaw materializes a Gateway conversation only on its first prompt.
      // A Studio-created Agent can therefore survive an app restart with a
      // durable *reservation* but no Gateway session yet. Rebind only that
      // exact, namespaced key when ACP explicitly says it is missing. All
      // discovered/user-selected keys and every other failure stay fail-closed.
      if (!canRecreateUnmaterializedStudioSession(resolvedBinding, error)) {
        throw error
      }
      this.bridges.delete(resolvedBinding.sessionId)
      await bridge.close()
      const rebound = await this.getBridge(resolvedBinding).create()
      return { ...rebound, messages: [] }
    }
  }

  async readHistory(binding: NativeSessionBinding, limit: number) {
    const resolvedBinding = await resolveOpenClawNativeSessionBinding(
      binding,
      this.options.stateDir ? join(this.options.stateDir, 'agents') : undefined
    )
    return readOpenClawSqliteNativeChatHistory(
      this.options.stateDir ?? join(homedir(), '.openclaw'),
      resolvedBinding.sessionId,
      limit
    )
  }

  /** Return a durable Gateway key for the calling conversation owner to persist. */
  async createSession(
    binding: NativeSessionBinding
  ): Promise<{ runtimeSessionId: string; messages: NativeChatMessage[] }> {
    if (!binding.managedAgentId?.trim()) {
      throw new Error('OpenClaw session create requires a managedAgentId')
    }
    const createBinding: NativeSessionBinding = {
      ...binding,
      sessionId: resolveOpenClawCreateGatewayKey(binding)
    }
    const gatewayKey = createBinding.sessionId
    const bridge = this.getBridge(createBinding)
    let runtimeSessionId: string
    try {
      ;({ runtimeSessionId } = await bridge.create())
      if (runtimeSessionId !== gatewayKey) {
        throw new Error('OpenClaw session create lost the Gateway session key')
      }
      await bridge.setModel(createBinding.model)
      this.options.onSessionCreated?.(createBinding)
    } catch (error) {
      this.bridges.delete(gatewayKey)
      await bridge.close()
      throw error
    }
    return { runtimeSessionId: gatewayKey, messages: [] }
  }

  async send(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    return this.promptWithRoleContext(binding, text, options)
  }

  async sendWithReceipt(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    return this.promptWithRoleContext(binding, text, options)
  }

  private async promptWithRoleContext(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    const context = this.options.resolveRoleContext?.(binding) ?? null
    const resolvedBinding = await resolveOpenClawNativeSessionBinding(
      binding,
      this.options.stateDir ? join(this.options.stateDir, 'agents') : undefined
    )
    const bridge = this.getBridge(resolvedBinding)
    if (resolvedBinding.model) {
      options?.beforeMutation?.()
    }
    await bridge.setModel(resolvedBinding.model)
    const result = await bridge.prompt(managedAgentRolePrompt(text, context), options)
    const receipt = nativeSessionTerminalReceipt('openclaw', result)
    if (context) {
      try {
        this.options.recordRoleContext?.(binding, context, result.turnId)
      } catch (error) {
        recordNativeSessionEvent({
          binding,
          error: studioDiagnosticErrorCode(error, 'openclaw_role_context_record_failed')
        })
      }
    }
    void this.requestContextSnapshot(binding).catch((error) =>
      recordNativeSessionEvent({
        binding,
        error: studioDiagnosticErrorCode(error, 'openclaw_context_refresh_failed')
      })
    )
    // OpenClaw ACP v1 resolves session/prompt only after this prompt's final
    // response. The bridge-local token is therefore the exact Studio turn
    // identity; do not guess a provider id from the latest SQLite row.
    return receipt
  }

  async abort(binding: NativeSessionBinding): Promise<void> {
    const resolvedBinding = await resolveOpenClawNativeSessionBinding(
      binding,
      this.options.stateDir ? join(this.options.stateDir, 'agents') : undefined
    )
    await this.getBridge(resolvedBinding).abort()
  }

  async close(): Promise<void> {
    this.closed = true
    await Promise.all([...this.bridges.values()].map((bridge) => bridge.close()))
    this.bridges.clear()
    this.contextSnapshots.clear()
  }

  private getBridge(binding: NativeSessionBinding): OpenClawAcpBridge {
    const existing = this.bridges.get(binding.sessionId)
    if (existing && !existing.isQuarantined()) {
      return existing
    }
    if (existing) {
      this.bridges.delete(binding.sessionId)
      void existing.close()
    }
    const bridge = new OpenClawAcpBridge(binding, this.options, (event) => {
      for (const listener of this.listeners) {
        listener(event)
      }
    })
    this.bridges.set(binding.sessionId, bridge)
    return bridge
  }
}

function canRecreateUnmaterializedStudioSession(
  binding: NativeSessionBinding,
  error: unknown
): boolean {
  if (!isStudioManagedOpenClawGatewaySessionKey(binding.sessionId)) {
    return false
  }
  const message = error instanceof Error ? error.message : String(error)
  return (
    message.includes(`No session found: ${binding.sessionId}`) ||
    message.includes(`Session ${binding.sessionId} not found`)
  )
}
