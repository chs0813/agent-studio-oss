import { openClawStudioChildEnv } from './openclaw-studio-browser'
import { sealStructuredSessionChild } from './structured-session-child-env'
import { openClawThoughtOptions } from './openclaw-thought-options'
import { AcpSessionControls } from './acp-session-controls'
import { clearOpenClawGatewayThinking } from './openclaw-gateway-session-model'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { spawnNativeSessionProcess, type NativeSessionChildProcess } from './native-session-process'
import { OpenClawAcpEventState } from './openclaw-acp-event-state'
import {
  openClawAcpErrorMessage,
  resolveOpenClawLaunch,
  type JsonRpcFrame,
  type OpenClawAcpEventEmitter,
  type OpenClawAcpOptions,
  type PendingRequest
} from './openclaw-acp-support'

export class OpenClawAcpTransport {
  readonly controls: AcpSessionControls

  protected readonly pending = new Map<string, PendingRequest>()

  protected child: NativeSessionChildProcess | null = null

  protected stdoutBuffer = ''

  protected initialized = false

  protected resumed = false

  protected resumeInFlight: Promise<{
    runtimeSessionId: string
    messages: NativeChatMessage[]
  }> | null = null

  protected nextRequestId = 0

  protected stderr = ''

  protected promptInFlight = false

  protected quarantined = false

  protected readonly eventState: OpenClawAcpEventState

  /**
   * Process-local ACP session id returned by session/new. Prompt/cancel address
   * this id; the durable Gateway key stays on `binding.sessionId`.
   */
  protected acpSessionId: string | null = null

  protected appliedModel: string | null = null

  constructor(
    protected readonly binding: NativeSessionBinding,
    protected readonly options: OpenClawAcpOptions,
    emit: OpenClawAcpEventEmitter
  ) {
    this.eventState = new OpenClawAcpEventState(binding, emit)
    this.controls = new AcpSessionControls(binding, {
      request: (method, params) => this.request(method, params),
      sessionId: () => this.liveSessionId(),
      ready: () => this.acpSessionId !== null,
      busy: () => this.promptInFlight,
      changed: (awaitingApproval) => emit({ binding, controlsChanged: true, awaitingApproval }),
      normalizeOptions: openClawThoughtOptions,
      setOverride: async (id, value) => {
        if (id !== 'thought_level' || value !== 'adaptive') {
          return false
        }
        const launch = resolveOpenClawLaunch(this.options.command)
        await clearOpenClawGatewayThinking({
          command: launch.command,
          argsPrefix: launch.argsPrefix,
          cwd: this.options.cwd ?? this.binding.cwd ?? process.cwd(),
          sessionKey: binding.sessionId,
          timeoutMs: 30_000
        })
        this.controls.remember(
          await this.request('session/load', this.sessionSetupParams(this.liveSessionId()))
        )
        return true
      }
    })
  }

  protected async ensureInitialized(): Promise<void> {
    if (this.initialized) {
      return
    }
    await this.request('initialize', {
      protocolVersion: 1,
      clientInfo: {
        name: 'agent-studio',
        version: '1.0.0'
      },
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false
      }
    })
    this.initialized = true
  }

  protected sessionCwd(): string {
    return this.binding.cwd ?? this.options.cwd ?? process.cwd()
  }

  protected liveSessionId(): string {
    return this.acpSessionId ?? this.binding.sessionId
  }

  protected sessionSetupParams(sessionId?: string): Record<string, unknown> {
    return {
      cwd: this.sessionCwd(),
      mcpServers: [],
      ...(sessionId ? { sessionId } : {})
    }
  }

  protected async ensureProcess(opts: { allowCreate?: boolean } = {}): Promise<void> {
    if (this.child) {
      return
    }
    // Why: --require-existing makes resume fail closed against a stale binding,
    // but create must be allowed to mint a brand-new Gateway session.
    const requireExisting = opts.allowCreate ? [] : ['--require-existing']
    const launch = resolveOpenClawLaunch(this.options.command)
    const child = (this.options.spawnProcess ?? spawnNativeSessionProcess)(
      launch.command,
      [
        ...launch.argsPrefix,
        'acp',
        '--session',
        this.binding.sessionId,
        ...requireExisting,
        '--provenance',
        'meta'
      ],
      {
        cwd: this.binding.cwd ?? this.options.cwd ?? process.cwd(),
        env: sealStructuredSessionChild(openClawStudioChildEnv(process.env), this.binding),
        stdio: ['pipe', 'pipe', 'pipe']
      }
    )
    this.child = child
    child.stdout.on('data', (chunk: Buffer) => this.onStdout(chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = `${this.stderr}${chunk.toString()}`.slice(-4_000)
    })
    child.once('error', (error) => this.rejectPending(error))
    child.once('exit', (code, signal) => {
      this.child = null
      this.rejectPending(
        new Error(this.stderr.trim() || `OpenClaw ACP exited with ${signal ?? code}`)
      )
      const active = this.eventState.getActivePrompt()
      if (active && !active.aborted) {
        this.eventState.finishPrompt(active, this.stderr.trim() || 'OpenClaw ACP bridge exited')
      }
    })
  }

  protected request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const child = this.child
    if (!child) {
      return Promise.reject(new Error('OpenClaw ACP bridge is not connected'))
    }
    const id = `agent-studio-${++this.nextRequestId}`
    return new Promise((resolve, reject) => {
      const timeoutMs =
        method === 'session/prompt' ? 0 : (this.options.requestTimeoutMs ?? 1_800_000)
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              if (this.pending.delete(id)) {
                reject(new Error(`OpenClaw ACP request timed out: ${method}`))
              }
            }, timeoutMs)
          : null
      this.pending.set(id, { resolve, reject, timer })
      try {
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      } catch (error) {
        this.pending.delete(id)
        if (timer) {
          clearTimeout(timer)
        }
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  protected onStdout(chunk: string): void {
    this.stdoutBuffer += chunk
    for (;;) {
      const newline = this.stdoutBuffer.indexOf('\n')
      if (newline === -1) {
        return
      }
      const raw = this.stdoutBuffer.slice(0, newline).trim()
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1)
      if (!raw) {
        continue
      }
      let frame: JsonRpcFrame
      try {
        frame = JSON.parse(raw) as JsonRpcFrame
      } catch {
        continue
      }
      if (frame.id !== undefined && frame.method) {
        const id = frame.id
        if (frame.method === 'session/request_permission') {
          void this.controls.requestApproval(frame.params).then((optionId) => {
            this.child?.stdin.write(
              `${JSON.stringify({ jsonrpc: '2.0', id, result: { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } } })}\n`
            )
          })
        } else {
          this.child?.stdin.write(
            `${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } })}\n`
          )
        }
        continue
      }
      if (frame.id !== undefined) {
        const pending = this.pending.get(String(frame.id))
        if (!pending) {
          continue
        }
        this.pending.delete(String(frame.id))
        if (pending.timer) {
          clearTimeout(pending.timer)
        }
        if (frame.error) {
          pending.reject(new Error(openClawAcpErrorMessage(frame.error)))
        } else {
          pending.resolve(frame.result)
        }
        continue
      }
      if (frame.method === 'session/update') {
        this.controls.update(frame.params)
        this.eventState.onSessionUpdate(frame.params)
      }
    }
  }

  protected rejectPending(error: Error): void {
    this.controls.approvals.cancel()
    for (const pending of this.pending.values()) {
      if (pending.timer) {
        clearTimeout(pending.timer)
      }
      pending.reject(error)
    }
    this.pending.clear()
  }
}
