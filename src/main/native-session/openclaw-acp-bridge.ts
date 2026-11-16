import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionSendOptions } from '../../shared/native-session-adapter-types'
import { runOpenClawAcpPrompt, type OpenClawAcpPromptResult } from './openclaw-acp-bridge-prompt'
import type { OpenClawAcpEventState } from './openclaw-acp-event-state'
import { resolveOpenClawLaunch } from './openclaw-acp-support'
import { OpenClawAcpTransport } from './openclaw-acp-transport'
import { patchOpenClawGatewaySessionModel } from './openclaw-gateway-session-model'
import type { NativeSessionRuntimeFacts } from '../../shared/native-session-runtime-facts'

export class OpenClawAcpBridge extends OpenClawAcpTransport {
  private runtimeFacts: NativeSessionRuntimeFacts | null = null

  getRuntimeFacts(): NativeSessionRuntimeFacts | null {
    return this.runtimeFacts ? structuredClone(this.runtimeFacts) : null
  }

  async resume(): Promise<{ runtimeSessionId: string; messages: NativeChatMessage[] }> {
    if (this.resumeInFlight) {
      return this.resumeInFlight
    }
    const pending = this.resumeFresh().finally(() => {
      this.resumeInFlight = null
    })
    this.resumeInFlight = pending
    return pending
  }

  private async resumeFresh(): Promise<{
    runtimeSessionId: string
    messages: NativeChatMessage[]
  }> {
    await this.ensureProcess()
    await this.ensureInitialized()
    if (!this.resumed) {
      // `session/load` rebinds the key and replays bounded Gateway text.
      this.eventState.beginHistoryReplay()
      try {
        this.controls.remember(
          await this.request('session/load', this.sessionSetupParams(this.liveSessionId()))
        )
      } finally {
        this.eventState.finishHistoryReplay()
      }
      this.resumed = true
    }
    return {
      runtimeSessionId: this.binding.sessionId,
      messages: [...this.eventState.finishHistoryReplay()]
    }
  }

  /**
   * Bind this ACP process to a Gateway-owned session. `session/new` returns a
   * disposable ACP UUID; the durable identity remains the `--session` Gateway
   * key on `binding.sessionId`.
   */
  async create(): Promise<{ runtimeSessionId: string }> {
    await this.ensureProcess({ allowCreate: true })
    await this.ensureInitialized()
    const result = (await this.request('session/new', this.sessionSetupParams())) as {
      sessionId?: string
    } | null
    const sessionId = typeof result?.sessionId === 'string' ? result.sessionId.trim() : ''
    if (!sessionId) {
      throw new Error('OpenClaw session/new returned no session id')
    }
    this.controls.remember(result)
    this.acpSessionId = sessionId
    // The new session is already live; a subsequent resume must reuse this
    // process instead of issuing session/resume against a just-created id.
    this.resumed = true
    return { runtimeSessionId: this.binding.sessionId }
  }

  async prompt(text: string, options?: NativeSessionSendOptions): Promise<OpenClawAcpPromptResult> {
    return runOpenClawAcpPrompt(
      {
        binding: this.binding,
        eventState: this.eventState,
        resume: () => this.resume(),
        request: (method, params) => this.request(method, params),
        liveSessionId: () => this.liveSessionId(),
        isQuarantined: () => this.quarantined,
        quarantine: () => {
          this.quarantined = true
        },
        isPromptInFlight: () => this.promptInFlight,
        setPromptInFlight: (value) => {
          if (!value) {
            this.controls.approvals.cancel()
          }
          this.promptInFlight = value
        }
      },
      text,
      options
    )
  }

  async setModel(model: string | null | undefined): Promise<void> {
    const next = model?.trim()
    if (!next || this.appliedModel === next) {
      return
    }
    const launch = resolveOpenClawLaunch(this.options.command)
    const resolved = await (this.options.patchSessionModel ?? patchOpenClawGatewaySessionModel)({
      command: launch.command,
      argsPrefix: launch.argsPrefix,
      cwd: this.sessionCwd(),
      sessionKey: this.binding.sessionId,
      model: next,
      timeoutMs: Math.min(this.options.requestTimeoutMs ?? 30_000, 30_000)
    })
    this.runtimeFacts = resolved
      ? {
          sessionId: this.binding.sessionId,
          source: 'sessions.patch',
          observedAt: new Date().toISOString(),
          model: resolved.model,
          modelProvider: resolved.modelProvider,
          approvalPolicy: null,
          sandbox: null
        }
      : null
    this.appliedModel = next
  }

  async abort(): Promise<void> {
    this.controls.approvals.cancel()
    const active = this.eventState.getActivePrompt()
    if (!active) {
      if (this.promptInFlight) {
        this.quarantined = true
      }
      return
    }
    // ACP v1 has no wire run id. Once cancellation is requested, a late
    // session/update cannot be safely attributed to a future prompt.
    this.quarantined = true
    active.aborted = true
    try {
      this.child?.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: this.liveSessionId() } })}\n`
      )
    } finally {
      this.eventState.interruptPrompt(active)
    }
  }

  async close(): Promise<void> {
    this.runtimeFacts = null
    this.quarantined = true
    const active = this.eventState.getActivePrompt()
    if (active) {
      active.aborted = true
    }
    for (const pending of this.pending.values()) {
      if (pending.timer) {
        clearTimeout(pending.timer)
      }
      pending.reject(new Error('OpenClaw ACP bridge closed'))
    }
    this.pending.clear()
    this.child?.kill('SIGTERM')
    this.child = null
    this.eventState.clear()
    this.initialized = false
    this.resumed = false
    this.acpSessionId = null
    this.appliedModel = null
  }

  isBusy(): boolean {
    return this.promptInFlight
  }

  isQuarantined(): boolean {
    return this.quarantined
  }

  getContext(): ReturnType<OpenClawAcpEventState['getContext']> {
    return this.eventState.getContext()
  }
}
