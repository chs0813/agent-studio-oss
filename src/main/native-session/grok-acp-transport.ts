import { sealStructuredSessionChild } from './structured-session-child-env'
import { AcpSessionControls } from './acp-session-controls'
import { AcpJsonRpcConnection } from './acp-json-rpc-connection'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { resolveGrokHomeDir } from '../../shared/grok-session-paths'
import { AcpSessionEventState } from './acp-session-event-state'
import { GrokAcpMcpServer } from './grok-acp-mcp'
import { grokBypassAllowOptionId, respondToGrokAcpServerRequest } from './grok-acp-server-request'
import { grokAcpSessionCwd, resolveGrokCommand, type GrokAcpOptions } from './grok-acp-support'
import { spawnNativeSessionProcess, type NativeSessionChildProcess } from './native-session-process'
import { trackAcpProcess } from './acp-process-ledger'
import type { AcpAdditionalMcpServer } from './native-mcp-session-config'

export class GrokAcpTransport {
  readonly controls: AcpSessionControls

  protected readonly connection: AcpJsonRpcConnection

  protected readonly mcp: GrokAcpMcpServer | null

  protected child: NativeSessionChildProcess | null = null

  protected initialized = false
  protected mcpInitialize: unknown
  protected additionalMcp: AcpAdditionalMcpServer[] = []

  protected resumed = false

  protected stderr = ''

  protected promptInFlight = false

  protected quarantined = false

  protected acpSessionId: string | null = null

  protected readonly eventState: AcpSessionEventState

  constructor(
    protected readonly binding: NativeSessionBinding,
    protected readonly options: GrokAcpOptions,
    tools: NativeSessionToolSet | undefined,
    emit: (event: NativeSessionEvent) => void
  ) {
    this.mcp = tools ? new GrokAcpMcpServer(binding, tools, options.onMcpRequest) : null
    this.eventState = new AcpSessionEventState(binding, emit)
    this.connection = new AcpJsonRpcConnection({
      provider: 'Grok',
      timeoutMs: options.requestTimeoutMs,
      write: (chunk) => {
        if (!this.child) {
          throw new Error('Grok ACP bridge is not connected')
        }
        this.child.stdin.write(chunk)
      },
      onServerRequest: (frame) => {
        this.options.onAcpServerRequest?.(frame.method ?? '')
        void respondToGrokAcpServerRequest(
          frame,
          this.mcp,
          (response) => this.respond(response),
          async (params) =>
            (this.options.permissionMode === 'bypassPermissions' &&
              grokBypassAllowOptionId(params)) ||
            this.controls.requestApproval(params)
        )
      },
      onNotification: (frame) => {
        if (frame.method === 'session/update') {
          this.controls.update(frame.params)
          this.eventState.onSessionUpdate(frame.params)
        }
      }
    })
    this.controls = new AcpSessionControls(binding, {
      request: (method, params) => this.request(method, params),
      sessionId: () => this.liveSessionId(),
      ready: () => this.acpSessionId !== null,
      busy: () => this.promptInFlight,
      changed: (awaitingApproval) => emit({ binding, controlsChanged: true, awaitingApproval })
    })
  }

  protected async ensureInitialized(): Promise<void> {
    if (this.initialized) {
      return
    }
    this.mcpInitialize = await this.request('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'agent-studio', version: '1.0.0' },
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false
      }
    })
    this.initialized = true
  }

  protected liveSessionId(): string {
    const sessionId = this.acpSessionId ?? this.binding.sessionId
    if (!sessionId) {
      throw new Error('Grok ACP session is not initialized')
    }
    return sessionId
  }

  protected sessionSetupParams(sessionId?: string): Record<string, unknown> {
    return {
      cwd: grokAcpSessionCwd(this.binding, this.options),
      mcpServers: this.additionalMcp,
      ...(this.mcp ? { _meta: this.mcp.sessionMeta() } : {}),
      ...(sessionId ? { sessionId } : {})
    }
  }

  protected async ensureProcess(): Promise<void> {
    if (this.child) {
      return
    }
    const cwd = grokAcpSessionCwd(this.binding, this.options)
    // Inherit the native permission mode; ACP prompts are scoped to this connection.
    const args = [
      ...(this.options.permissionMode ? ['--permission-mode', this.options.permissionMode] : []),
      ...(this.options.sandboxProfile ? ['--sandbox', this.options.sandboxProfile] : []),
      ...(this.mcp ? ['--allow', this.mcp.permissionPattern()] : []),
      'agent',
      '--no-leader',
      ...(this.binding.model?.trim() ? ['--model', this.binding.model.trim()] : []),
      ...(this.binding.effort?.trim() ? ['--reasoning-effort', this.binding.effort.trim()] : []),
      'stdio'
    ]
    const child = (this.options.spawnProcess ?? spawnNativeSessionProcess)(
      resolveGrokCommand(this.options.command),
      args,
      {
        cwd,
        detached: process.platform !== 'win32',
        env: sealStructuredSessionChild(
          {
            ...process.env,
            ...(this.options.sandboxProfile ? { GROK_HOME: resolveGrokHomeDir() } : {}),
            GROK_WORKSPACE: cwd,
            GROK_PROJECT_ROOT: cwd
          },
          this.binding
        ),
        stdio: ['pipe', 'pipe', 'pipe']
      }
    )
    this.child = child
    trackAcpProcess(this.binding, child)
    child.stdout.on('data', (chunk: Buffer) => this.connection.receive(chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = `${this.stderr}${chunk.toString()}`.slice(-4_000)
    })
    child.once('error', (error) => this.rejectPending(error))
    child.once('exit', (code, signal) => {
      this.quarantined = true
      const error = new Error(this.stderr.trim() || `Grok ACP exited with ${signal ?? code}`)
      this.rejectPending(error)
      const active = this.eventState.getActivePrompt()
      if (active && !active.aborted) {
        this.eventState.finishPrompt(active, error.message)
      }
    })
    child.once('close', () => {
      if (this.child === child) {
        this.child = null
      }
    })
  }

  protected request(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (!this.child) {
      return Promise.reject(new Error('Grok ACP bridge is not connected'))
    }
    return this.connection.request(method, params)
  }

  protected respond(frame: Record<string, unknown>): void {
    this.child?.stdin.write(`${JSON.stringify(frame)}\n`)
  }

  protected rejectPending(error: Error): void {
    this.controls.approvals.cancel()
    this.connection.rejectPending(error)
  }
}
