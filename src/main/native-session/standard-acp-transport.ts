import { watchBackgroundWork } from './native-session-background-registry'
import { sealStructuredSessionChild } from './structured-session-child-env'
import { homedir } from 'node:os'
import { AcpSlashSteer } from './acp-slash-steer'
import { z } from 'zod'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import { AcpJsonRpcConnection, type AcpJsonRpcFrame } from './acp-json-rpc-connection'
import { AcpSessionControls } from './acp-session-controls'
import { AcpAutoApproveMode } from './acp-auto-approve-mode'
import { AcpSessionEventState } from './acp-session-event-state'
import {
  closeNativeSessionProcess,
  spawnNativeSessionProcess,
  type NativeSessionChildProcess
} from './native-session-process'
import { trackAcpProcess } from './acp-process-ledger'
import type { RoomMcpHttpServerSpec } from './room-mcp-http-endpoint'
import type { StandardAcpOptions, StandardAcpProfile } from './standard-acp-profile'
import type { AcpAdditionalMcpServer } from './native-mcp-session-config'

const acpToolUpdateSchema = z.looseObject({ sessionUpdate: z.string(), toolCallId: z.string() })

/**
 * One ACP CLI process serving one session: spawn, JSON-RPC over stdio, permission requests
 * routed to the approval inbox, and teardown that waits for the process to really exit.
 */
export class StandardAcpTransport {
  readonly controls: AcpSessionControls
  protected readonly boundBinding: NativeSessionBinding
  private readonly launchSessionId: string
  protected readonly events: AcpSessionEventState
  protected readonly connection: AcpJsonRpcConnection
  protected runtimeSessionId: string | null = null
  protected child: NativeSessionChildProcess | null = null
  /** Sent with session/new and session/load; a session's MCP servers are fixed by them. */
  protected mcpServers: (RoomMcpHttpServerSpec | AcpAdditionalMcpServer)[] = []
  protected mcpInitialize: unknown
  private readonly shadowCalls = new Set<string>()
  protected readonly slashSteer = new AcpSlashSteer()
  protected initialized = false
  protected resumed = false
  protected busy = false
  protected quarantined = false
  private closing: Promise<void> | null = null
  private readonly autoApprove: AcpAutoApproveMode | null

  constructor(
    binding: NativeSessionBinding,
    protected readonly profile: StandardAcpProfile,
    protected readonly options: StandardAcpOptions,
    emit: (event: NativeSessionEvent) => void
  ) {
    if (binding.agent !== profile.agent) {
      throw new Error(`${profile.agent}_session_binding_invalid`)
    }
    // Reading a session's history names no directory; the CLI only needs one to start in.
    this.launchSessionId = binding.sessionId
    this.boundBinding = { ...binding, cwd: binding.cwd?.trim() ? binding.cwd : homedir() }
    const runState = profile.runState
    this.events = new AcpSessionEventState(
      this.boundBinding,
      emit,
      runState ? () => runState(this.runtimeSessionId ?? this.boundBinding.sessionId) : undefined
    )
    watchBackgroundWork(this, () => ({
      ...this.boundBinding,
      sessionId: this.runtimeSessionId ?? this.boundBinding.sessionId
    }))
    this.connection = new AcpJsonRpcConnection({
      provider: profile.label,
      timeoutMs: options.requestTimeoutMs,
      write: (chunk) => {
        if (!this.child) {
          throw new Error(`${profile.agent}_process_disconnected`)
        }
        this.child.stdin.write(chunk)
      },
      onServerRequest: (frame) => {
        void this.serverRequest(frame)
      },
      onNotification: (frame) => {
        if (
          frame.method === 'session/update' &&
          !this.quarantined &&
          frame.params?.sessionId === (this.runtimeSessionId ?? this.boundBinding.sessionId) &&
          !this.isShadowUpdate(frame.params.update) &&
          !this.slashSteer.absorbs(frame.params)
        ) {
          this.controls.update(frame.params)
          this.events.onSessionUpdate(frame.params)
        }
      }
    })
    const mode = profile.autoApproveMode
    const autoApprove = mode
      ? new AcpAutoApproveMode(mode, (modeId) => {
          const sessionId = this.runtimeSessionId ?? this.boundBinding.sessionId
          return mode.modeOptionId
            ? this.connection.request('session/set_config_option', {
                sessionId,
                configId: mode.modeOptionId,
                value: modeId
              })
            : this.connection.request('session/set_mode', { sessionId, modeId })
        })
      : null
    this.autoApprove = autoApprove
    this.controls = new AcpSessionControls(this.boundBinding, {
      request: (method, params) => this.connection.request(method, params),
      sessionId: () => this.runtimeSessionId ?? this.boundBinding.sessionId,
      ready: () => this.runtimeSessionId !== null,
      busy: () => this.busy,
      exposeModes: true,
      ...(autoApprove
        ? {
            normalizeOptions: (options) => autoApprove.normalize(options),
            setOverride: (id, value) => autoApprove.select(id, value)
          }
        : {}),
      changed: (awaitingApproval) =>
        emit({ binding: this.binding, controlsChanged: true, awaitingApproval })
    })
  }

  private isShadowUpdate(update: unknown): boolean {
    const shadow = this.profile.isApprovalShadowCall
    const parsed = acpToolUpdateSchema.safeParse(update)
    if (!shadow || !parsed.success) {
      return false
    }
    const callId = parsed.data.toolCallId
    if (this.shadowCalls.has(callId)) {
      return true
    }
    if (parsed.data.sessionUpdate === 'tool_call' && shadow(parsed.data)) {
      this.shadowCalls.add(callId)
      return true
    }
    return false
  }

  hasBrowserIdentity(binding: NativeSessionBinding): boolean {
    return (
      this.launchSessionId === binding.sessionId &&
      (!binding.workspaceId || binding.workspaceId === this.boundBinding.workspaceId)
    )
  }

  get binding(): NativeSessionBinding {
    return { ...this.boundBinding }
  }

  protected async initialize(): Promise<void> {
    if (this.initialized) {
      return
    }
    if (this.quarantined) {
      throw new Error(`${this.profile.agent}_bridge_quarantined`)
    }
    const launch = this.profile.launch(this.boundBinding)
    const child = (this.options.spawnProcess ?? spawnNativeSessionProcess)(
      launch.program,
      launch.args,
      {
        cwd: this.boundBinding.cwd ?? undefined,
        env: sealStructuredSessionChild(launch.env ?? process.env, this.boundBinding),
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe']
      }
    )
    this.child = child
    trackAcpProcess(this.boundBinding, child)
    child.stdout.on('data', (chunk: Buffer) => this.connection.receive(chunk.toString()))
    let stderrTail = ''
    child.stderr.on('data', (chunk: Buffer) => {
      // Why: keep only the last diagnostic lines so an early exit explains itself.
      stderrTail = (stderrTail + chunk.toString()).slice(-4000)
    })
    const disconnected = (error: Error) => {
      this.quarantined = true
      this.controls.approvals.cancel()
      this.connection.rejectPending(error)
    }
    child.stdin.on('error', disconnected)
    child.stdout.on('error', disconnected)
    child.stderr.on('error', disconnected)
    child.once('error', (error) => {
      if (child.pid === undefined) {
        this.child = null
      }
      disconnected(error)
    })
    // Root exit can precede buffered terminal frames; close proves stdio has drained.
    child.once('close', (code, signal) => {
      this.child = null
      this.quarantined = true
      this.controls.approvals.cancel()
      const error = new Error(acpExitMessage(this.profile.label, signal ?? code, stderrTail))
      this.connection.rejectPending(error)
      const active = this.events.getActivePrompt()
      if (active && !active.aborted) {
        this.events.finishPrompt(active, error.message)
      }
    })
    this.mcpInitialize = await this.connection.request('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'agent-studio', version: '1.0.0' },
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }
    })
    this.initialized = true
  }

  protected setup(sessionId?: string): Record<string, unknown> {
    return {
      cwd: this.boundBinding.cwd,
      mcpServers: this.mcpServers,
      ...(sessionId ? { sessionId } : {})
    }
  }

  protected respond(frame: Record<string, unknown>): void {
    this.child?.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`)
  }

  private async serverRequest(frame: AcpJsonRpcFrame): Promise<void> {
    try {
      if (frame.method === 'session/request_permission') {
        const optionId =
          this.autoApprove?.allowOption(frame.params) ??
          (await this.controls.requestApproval(frame.params))
        this.respond({
          id: frame.id,
          result: {
            outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' }
          }
        })
      } else {
        this.respond({ id: frame.id, error: { code: -32601, message: 'Method not found' } })
      }
    } catch {
      this.respond({ id: frame.id, error: { code: -32603, message: 'Native request failed' } })
    }
  }

  close(): Promise<void> {
    this.closing ??= this.closeOwner().finally(() => {
      this.closing = null
    })
    return this.closing
  }

  private async closeOwner(): Promise<void> {
    this.quarantined = true
    this.controls.approvals.cancel()
    const active = this.events.getActivePrompt()
    if (active) {
      active.aborted = true
      this.events.interruptPrompt(active)
    }
    this.connection.rejectPending(new Error(`${this.profile.agent}_bridge_closed`))
    const child = this.child
    if (child) {
      await closeNativeSessionProcess(child, `${this.profile.agent}_process_exit_unverifiable`)
    }
    this.events.clear()
    this.initialized = false
    this.resumed = false
  }

  isBusy(): boolean {
    return this.busy
  }

  /** The agent still works after its turn (a background command); closing would cancel it. */
  hasBackgroundWork(): boolean {
    return !this.busy && !this.quarantined && this.events.hasBackgroundWork()
  }

  isQuarantined(): boolean {
    return this.quarantined
  }

  getContext(): ReturnType<AcpSessionEventState['getContext']> {
    return this.events.getContext()
  }
}

function acpExitMessage(label: string, status: unknown, stderr: string): string {
  const detail = stderr
    .split('\n')
    .filter(
      (line) =>
        line.trim() &&
        !/\[(?:INFO|DEBUG)\]|token|secret|password|authorization|api[_-]?key/i.test(line)
    )
    .slice(-3)
    .join(' | ')
    .slice(-600)
  return `${label} ACP exited with ${String(status)}${detail ? `: ${detail}` : ''}`
}
