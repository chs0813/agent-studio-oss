import { NativeSessionApprovals } from './native-session-approvals'
import { clearCodexTurnStream, emitCodexReasoningSnapshots } from './codex-stream-items'
import { homedir } from 'node:os'
import type { NativeSessionRuntimeFacts } from '../../shared/native-session-runtime-facts'
import { rememberCodexRuntimeFacts } from './codex-runtime-facts'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  NativeChatContextCompaction,
  NativeChatContextUsage
} from '../../shared/native-chat-context-usage'
import type {
  NativeSessionBinding,
  NativeSessionEvent,
  NativeSessionHostPolicyFacts
} from '../../shared/native-session-adapter-types'
import { resolveCodexAppServerCommand } from './codex-app-server-command'
import * as codexProtocol from './codex-app-server-protocol'
import { NativeSessionDynamicTools } from './native-session-dynamic-tools'
import {
  CODEX_GENERAL_APPROVAL_DECISION,
  handleCodexNativeServerRequest
} from './codex-server-request'
import { CodexTerminalReceiptTracker } from './codex-terminal-receipt'
import { nativeSessionHome, type NativeSessionOwner } from './native-session-owner'
import {
  openCodexAppServerConnection,
  type CodexAppServerConnection as SharedCodexAppServerConnection
} from '../codex/codex-app-server-connection'
import { isCodexAppServerHandshakeExitUnprovenError } from '../codex/codex-app-server-handshake-exit-proof'
import { isAppServerRecord } from '../codex/codex-app-server-jsonl'
import { codexRequestError, isCodexActiveWriterError } from './codex-app-server-errors'
import { codexAppServerProcessEnv } from './codex-thread-browser-env'
import { codexCompactArgs } from './codex-compact-settings'

export class CodexAppServerConnection {
  readonly attachmentInput = {
    image: 'provider_content',
    file: 'local_path_reference',
    directory: 'local_path_reference'
  } as const

  readonly turnCorrelation = 'provider' as const

  readonly supportsTools = true as const

  readonly supportsSendGuard = true as const
  readonly supportsTurnStartReceipt = true as const

  readonly capabilities = NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer

  protected readonly listeners = new Set<(event: NativeSessionEvent) => void>()

  protected readonly resumed = new Set<string>()

  private readonly runtimeFacts = new Map<string, NativeSessionRuntimeFacts>()

  protected readonly readOnlyThreads = new Set<string>()
  /** Archived threads seen read-only; the next send unarchives before resuming. */
  protected readonly archivedThreads = new Set<string>()

  protected readonly assistantText = new Map<string, string>()

  protected readonly reasoningEfforts = new Map<string, string>()
  protected readonly bindings = new Map<string, NativeSessionBinding>()

  protected readonly context = new Map<
    string,
    { contextUsage?: NativeChatContextUsage; contextCompaction?: NativeChatContextCompaction }
  >()

  protected readonly tools = new NativeSessionDynamicTools()

  protected connection: SharedCodexAppServerConnection | null = null

  protected nativeHome: string | null = null

  protected connectPromise: Promise<void> | null = null
  protected closePromise: Promise<void> | null = null

  protected readonly turnIds = new Map<string, string>()

  protected readonly receipts = new CodexTerminalReceiptTracker()

  protected readonly interactiveSessions = new Set<string>()
  protected readonly approvals = new NativeSessionApprovals((binding, awaitingApproval) =>
    this.emit({ binding, controlsChanged: true, awaitingApproval })
  )

  constructor(protected readonly options: codexProtocol.CodexAppServerOptions = {}) {}

  get hostPolicy(): NativeSessionHostPolicyFacts {
    return {
      generalApproval: CODEX_GENERAL_APPROVAL_DECISION,
      toolBridge: 'thread-scoped',
      sandboxOverride: this.options.sandboxMode ?? null
    }
  }

  getRuntimeFacts(sessionId: string): NativeSessionRuntimeFacts | null {
    const facts = this.runtimeFacts.get(sessionId)
    return facts ? structuredClone(facts) : null
  }

  protected rememberRuntimeFacts(
    sessionId: string,
    source: NativeSessionRuntimeFacts['source'],
    response: unknown
  ): void {
    rememberCodexRuntimeFacts(this.runtimeFacts, this.reasoningEfforts, sessionId, source, response)
  }

  getNativeSessionOwner(binding: NativeSessionBinding): NativeSessionOwner | null {
    return binding.agent === 'codex'
      ? {
          provider: 'codex',
          home: this.connection ? this.nativeHome! : nativeSessionHome('codex'),
          profile: null
        }
      : null
  }

  onEvent(listener: (event: NativeSessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getContext(binding: NativeSessionBinding): {
    contextUsage?: NativeChatContextUsage
    contextCompaction?: NativeChatContextCompaction
  } {
    return this.context.get(binding.sessionId) ?? {}
  }

  protected async ensureConnected(): Promise<void> {
    if (this.closePromise) {
      throw new Error('Codex app-server connection is closing')
    }
    if (this.connection?.closed) {
      // Why: an exit seen during a close whose proof failed never reaches `onExit`, which kept the
      // dead connection until Studio restarted. A new app-server starts only once the old exited.
      if (!this.connection.exitObserved) {
        throw new Error('Codex app-server connection is closed')
      }
      this.rejectAll(new Error('Codex app-server connection closed'))
    }
    if (this.connection) {
      return
    }
    this.connectPromise ??= this.connect()
    await this.connectPromise
    if (this.closePromise) {
      throw new Error('Codex app-server connection is closing')
    }
  }

  protected async connect(): Promise<void> {
    this.nativeHome = nativeSessionHome('codex', process.env)
    const spawn = this.options.spawnProcess
    const command = this.options.command ?? (spawn ? 'codex' : await resolveCodexAppServerCommand())
    const args = [
      'app-server',
      '--stdio',
      ...(this.options.sandboxMode
        ? ['-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="on-request"']
        : []),
      ...codexCompactArgs(this.nativeHome)
    ]
    let connection: SharedCodexAppServerConnection | null = null
    try {
      connection = await openCodexAppServerConnection(
        { command, args, cwd: homedir(), ...codexAppServerProcessEnv(this.nativeHome) },
        {
          onNotification: (method, params) => {
            if (
              !this.closePromise &&
              (!connection || this.connection === connection) &&
              !connection?.closed
            ) {
              this.handleFrame({ method, params: isAppServerRecord(params) ? params : undefined })
            }
          },
          onServerRequest: (request) => {
            const deliver = () => {
              if (this.closePromise || this.connection !== connection || connection?.closed) {
                return
              }
              if (isAppServerRecord(request.params)) {
                this.handleFrame({ ...request, params: request.params })
              } else {
                connection?.respondWithError(request.id, -32602, 'Invalid request params')
              }
            }
            if (connection) {
              deliver()
            } else {
              // Initialize and the first request can arrive in one stdout chunk.
              void this.ensureConnected()
                .then(deliver)
                .catch(() => {
                  connection?.respondWithError(request.id, -32603, 'native_server_request_failed')
                })
            }
          },
          onTransportFailure: () => {
            if (!connection || this.connection === connection) {
              this.tools.clear()
              this.approvals.cancel()
            }
          },
          onExit: (error) => {
            if (!connection || this.connection === connection) {
              this.rejectAll(error)
            }
          }
        },
        // The injected provider seam retains its original command/argument contract.
        spawn
          ? (spec) =>
              spawn(command, args, {
                cwd: spec.cwd,
                env: spec.env,
                stdio: spec.stdio ?? ['pipe', 'pipe', 'pipe'],
                detached: spec.detached,
                windowsVerbatimArguments: spec.windowsVerbatimArguments
              })
          : undefined
      )
      this.connection = connection
    } catch (error) {
      if (isCodexAppServerHandshakeExitUnprovenError(error)) {
        connection = error.connection
        this.connection = connection
      } else if (!this.connection) {
        this.connectPromise = null
      }
      throw error
    }
  }

  protected handleFrame(frame: codexProtocol.JsonRpcFrame): void {
    if (!frame.method || !frame.params) {
      return
    }
    if (frame.id !== undefined) {
      handleCodexNativeServerRequest(frame, {
        connection: this.connection,
        isCurrentConnection: (connection) => this.connection === connection,
        tools: this.tools,
        interactiveSessions: this.interactiveSessions,
        bindings: this.bindings,
        approvals: this.approvals
      })
      return
    }
    const params = frame.params
    const threadId = typeof params.threadId === 'string' ? params.threadId : null
    if (!threadId) {
      return
    }
    const binding =
      this.bindings.get(threadId) ?? ({ agent: 'codex', sessionId: threadId } as const)
    emitCodexReasoningSnapshots(params, this.turnIds.get(threadId) ?? threadId, binding, (event) =>
      this.emit(event)
    )
    const event = codexProtocol.codexNotificationEvent(
      frame,
      binding,
      this.turnIds.get(threadId),
      this.assistantText
    )
    if (!event) {
      return
    }
    if (frame.method === 'turn/completed') {
      this.approvals.cancel(threadId)
      const turnId = event.lifecycle!.turnId
      clearCodexTurnStream(this.assistantText, threadId, turnId)
      if (this.turnIds.get(threadId) === turnId) {
        this.turnIds.delete(threadId)
      }
      this.tools.end(threadId, turnId)
      this.receipts.complete(threadId, event)
    }
    this.emit(event)
  }

  protected request(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (!this.connection) {
      return Promise.reject(new Error('Codex app-server is not connected'))
    }
    return this.connection.request(method, params).catch((error: unknown) => {
      if (isCodexActiveWriterError(error)) {
        throw codexRequestError(error.message)
      }
      throw error
    })
  }

  protected notify(method: string, params: Record<string, unknown>): void {
    this.connection?.notify(method, params)
  }

  protected rejectAll(error: Error): void {
    this.approvals.cancel()
    this.tools.clear()
    this.resumed.clear()
    this.runtimeFacts.clear()
    this.reasoningEfforts.clear()
    this.readOnlyThreads.clear()
    this.archivedThreads.clear()
    this.assistantText.clear()
    this.receipts.rejectAll(error)
    for (const [threadId, turnId] of this.turnIds) {
      this.turnIds.delete(threadId)
      this.emit({
        binding: this.bindings.get(threadId) ?? { agent: 'codex', sessionId: threadId },
        error: error.message,
        lifecycle: { state: 'interrupted', turnId, timestamp: Date.now() }
      })
    }
    this.bindings.clear()
    this.connection = null
    this.connectPromise = null
  }

  protected emit(event: NativeSessionEvent): void {
    if (event.contextUsage || event.contextCompaction) {
      this.context.set(event.binding.sessionId, {
        ...this.context.get(event.binding.sessionId),
        ...(event.contextUsage ? { contextUsage: event.contextUsage } : {}),
        ...(event.contextCompaction ? { contextCompaction: event.contextCompaction } : {})
      })
    }
    for (const listener of this.listeners) {
      listener(event)
    }
  }
}
