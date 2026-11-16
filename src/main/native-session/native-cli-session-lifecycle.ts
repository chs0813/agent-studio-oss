import { interruptNativeCliTurn } from './native-cli-interrupt'
import { refreshNativeToolSet } from './studio-session-tool-binding'
import {
  NativeCliExecutionEvidence,
  recordCompletedCliRoleContext
} from './native-cli-execution-evidence'
import { isClaudeCompactCommand } from './claude-compact-command'
import { ClaudeNativeControls } from './claude-native-controls'
import { ClaudePendingSessionCreates } from './claude-pending-session-creates'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeChatContextUsage } from '../../shared/native-chat-context-usage'
import type {
  NativeSessionBinding,
  NativeSessionEvent,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import { studioDiagnosticErrorCode } from '../observability/studio-diagnostic-fields'
import { isFreshClaudeContextCommand, readClaudeContextCommand } from './claude-context-command'
import { recordClaudeRuntimeFacts } from './claude-runtime-facts'
import { nativeCliArgs, type NativeCliAgent } from './native-cli-session-args'
import {
  nativeCliEnvironment,
  resolveNativeCliCommand,
  type PreparedClaudeTurn
} from './native-cli-session-launch'
import {
  consumeNativeCliStdout,
  finishNativeCliTurn,
  nativeCliExitError,
  type ActiveNativeCliTurn
} from './native-cli-session-turn'
import { spawnNativeSessionProcess } from './native-session-process'
import type { ManagedAgentRoleContext } from '../../shared/managed-agent-role-template-types'
import type { NativeCliSessionOptions } from './native-cli-session-options'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
import type { NativeSessionRuntimeFacts } from '../../shared/native-session-runtime-facts'
import { ClaudeCliRoomTools, claudeRoomMcpArgs, handleClaudeCliFrame } from './claude-cli-room-mcp'

export class NativeCliSessionLifecycle {
  readonly capabilities = NATIVE_SESSION_CAPABILITY_PROFILES.nativeCli

  readonly supportsSendGuard = true as const

  protected readonly listeners = new Set<(event: NativeSessionEvent) => void>()

  protected readonly active = new Map<string, ActiveNativeCliTurn>()

  protected readonly executionEvidence = new NativeCliExecutionEvidence(() => this.options)

  protected readonly preparing = new Map<string, { cancelled: boolean; done: Promise<void> }>()

  protected readonly pendingCreates: ClaudePendingSessionCreates

  protected readonly context = new Map<string, NativeChatContextUsage>()
  protected readonly runtimeFacts = new Map<string, NativeSessionRuntimeFacts>()

  protected readonly contextRefreshes = new Map<string, Promise<void>>()

  /** Room tool sets bound when a Room conversation creates or resumes this session. */
  protected readonly roomTools = new ClaudeCliRoomTools()

  protected readonly controls = new ClaudeNativeControls((binding, awaitingApproval) =>
    this.emit({ binding, controlsChanged: true, awaitingApproval })
  )

  protected closed = false

  constructor(
    protected readonly agent: NativeCliAgent,
    protected readonly options: NativeCliSessionOptions = {}
  ) {
    this.pendingCreates = new ClaudePendingSessionCreates(options.pendingCreatesDirectory)
    if (options.permissionModesFile) {
      this.controls.persistModesTo(options.permissionModesFile, options.agentModelSettings)
    }
  }

  getRuntimeFacts(sessionId: string): NativeSessionRuntimeFacts | null {
    return structuredClone(this.runtimeFacts.get(sessionId) ?? null)
  }

  inspectExecutionState = async (binding: NativeSessionBinding, turnId?: string) =>
    this.executionEvidence.inspect(
      this.agent,
      binding,
      this.preparing.has(binding.sessionId),
      turnId
    )

  onEvent(listener: (event: NativeSessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getContext(binding: NativeSessionBinding): { contextUsage?: NativeChatContextUsage } {
    const contextUsage = this.context.get(binding.sessionId)
    return contextUsage ? { contextUsage } : {}
  }

  async requestContextSnapshot(binding: NativeSessionBinding): Promise<void> {
    if (this.closed || !binding.cwd) {
      return
    }
    const ongoing = this.contextRefreshes.get(binding.sessionId)
    if (ongoing) {
      return ongoing
    }
    if (this.active.has(binding.sessionId) || this.preparing.has(binding.sessionId)) {
      return
    }
    if (isFreshClaudeContextCommand(this.context.get(binding.sessionId))) {
      return
    }
    const refresh = (async () => {
      const read = this.options.readClaudeContext ?? readClaudeContextCommand
      const usage = await read(binding, this.options)
      if (!this.closed && !this.active.has(binding.sessionId) && usage) {
        this.emit({ binding, contextUsage: usage })
      }
    })()
    this.contextRefreshes.set(binding.sessionId, refresh)
    try {
      await refresh
    } finally {
      this.contextRefreshes.delete(binding.sessionId)
    }
  }

  protected startTurn(
    binding: NativeSessionBinding,
    text: string,
    waitForReceipt: boolean,
    completion?: ActiveNativeCliTurn['completion'],
    prepared?: PreparedClaudeTurn | null,
    options?: NativeSessionSendOptions,
    stdinPayload?: string,
    roleContext?: ManagedAgentRoleContext | null,
    additionalMcp: StudioMcpResolvedServer[] = []
  ): ActiveNativeCliTurn {
    if (this.closed || this.preparing.get(binding.sessionId)?.cancelled) {
      throw new Error(this.closed ? 'native_cli_adapter_closed' : 'native_cli_turn_interrupted')
    }
    const existing = this.active.get(binding.sessionId)
    if (existing) {
      throw new Error(`${this.agent} session is already processing a turn`)
    }
    const turnId = `native-turn:${binding.sessionId}:${Date.now()}`
    const tools = this.options.roomBrief
      ? undefined
      : refreshNativeToolSet(
          this.roomTools.forTurn(this.agent, binding.sessionId, Boolean(stdinPayload)) ??
            (this.agent === 'claude' && stdinPayload
              ? this.options.resolveTools?.(binding)
              : undefined),
          binding
        )
    if (prepared?.quotaIdentity) {
      options?.beforeSend(prepared.quotaIdentity)
    } else {
      options?.beforeSend()
    }
    const initialTurn = this.pendingCreates.has(binding.sessionId)
    if (initialTurn && !this.pendingCreates.delete(binding.sessionId)) {
      throw new Error('native_cli_initial_turn_changed')
    }
    const child = (this.options.spawnProcess ?? spawnNativeSessionProcess)(
      resolveNativeCliCommand(this.agent, this.options.command),
      this.controls.args(binding, [
        ...(prepared?.args ??
          nativeCliArgs(
            this.agent,
            binding.sessionId,
            text,
            initialTurn,
            binding.model,
            binding.effort,
            stdinPayload ? 'stream-json' : 'text',
            this.options.roomBrief
          )),
        ...claudeRoomMcpArgs(tools, additionalMcp)
      ]),
      {
        cwd: binding.cwd ?? process.cwd(),
        env: prepared?.env ?? nativeCliEnvironment(this.agent, binding, this.options),
        stdio: [stdinPayload ? 'pipe' : 'ignore', 'pipe', 'pipe']
      }
    )
    const turn: ActiveNativeCliTurn = {
      binding,
      requestOrigin: options?.requestOrigin && { ...options.requestOrigin },
      ...(this.agent === 'claude' && isClaudeCompactCommand(text)
        ? { command: 'compact' as const }
        : {}),
      ...(prepared?.quotaIdentity ? { quotaIdentity: prepared.quotaIdentity } : {}),
      child,
      turnId,
      waitForReceipt,
      aborted: false,
      stderr: '',
      stdoutBuffer: '',
      assistantText: '',
      completion,
      roleContext
    }
    this.active.set(binding.sessionId, turn)
    this.executionEvidence.observe(turn)
    const reportRuntimeFacts = (facts: NativeSessionRuntimeFacts) => {
      if (this.active.get(binding.sessionId) === turn) {
        recordClaudeRuntimeFacts(this.runtimeFacts, binding.sessionId, facts)
      }
    }
    // Receipt consumers correlate on the provider id. Publishing a provisional
    // id here leaves a second, unfinished task behind when the receipt arrives.
    if (!waitForReceipt) {
      this.emit({
        binding,
        lifecycle: { state: 'working', turnId, timestamp: Date.now() }
      })
    }
    const onFrame = (frame: unknown) => {
      this.options.onRoomBriefFrame?.(frame)
      return handleClaudeCliFrame(frame, turn, tools, this.active, () =>
        this.controls.frame(binding, child, frame)
      )
    }
    const emit = (event: NativeSessionEvent) => this.emit(event)
    const consume = (text: string) =>
      consumeNativeCliStdout(turn, text, emit, reportRuntimeFacts, onFrame)
    child.stdout.on('data', (chunk: Buffer) => consume(chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => {
      turn.stderr = `${turn.stderr}${chunk.toString()}`.slice(-4_000)
    })
    child.once('error', (error) => this.finish(turn, error.message))
    this.roomTools.start(child.stdin, turnId, tools)
    if (stdinPayload) {
      this.controls.writeInput(binding, child, stdinPayload, (error) =>
        this.finish(turn, error.message)
      )
    }
    child.once('exit', (code, signal) => {
      if (turn.aborted) {
        return
      }
      if (turn.stdoutBuffer.trim()) {
        consume('\n')
      }
      this.finish(turn, nativeCliExitError(turn, code, signal))
    })
    return turn
  }

  async abort(binding: NativeSessionBinding): Promise<void> {
    this.controls.modeControl.cancel(binding.sessionId)
    this.controls.approvals.cancel(binding.sessionId)
    const pending = this.preparing.get(binding.sessionId)
    if (pending) {
      pending.cancelled = true
    }
    const turn = this.active.get(binding.sessionId)
    if (!turn) {
      return
    }
    turn.aborted = true
    const stopped = interruptNativeCliTurn(turn.child)
    this.active.delete(binding.sessionId)
    turn.completion?.reject(new Error('native_cli_turn_interrupted'))
    this.emit({
      binding,
      lifecycle: { state: 'interrupted', turnId: turn.turnId, timestamp: Date.now() }
    })
    await stopped
  }

  async close(): Promise<void> {
    this.controls.modeControl.cancel()
    this.controls.approvals.cancel()
    this.context.clear()
    this.runtimeFacts.clear()
    this.closed = true
    for (const pending of this.preparing.values()) {
      pending.cancelled = true
    }
    for (const turn of this.active.values()) {
      turn.aborted = true
      turn.child.kill('SIGTERM')
      turn.completion?.reject(new Error('native_cli_adapter_closed'))
    }
    this.active.clear()
    this.pendingCreates.close()
    await Promise.allSettled([
      ...this.contextRefreshes.values(),
      ...Array.from(this.preparing.values(), (pending) => pending.done)
    ])
  }

  protected finish(turn: ActiveNativeCliTurn, error?: string): void {
    this.controls.modeControl.cancel(turn.binding.sessionId)
    this.controls.approvals.cancel(turn.binding.sessionId)
    const completed = !error && this.active.get(turn.binding.sessionId) === turn
    if (completed) {
      recordCompletedCliRoleContext(turn, this.options.recordRoleContext)
    }
    finishNativeCliTurn(turn, error, {
      isCurrent: (current) => this.active.get(current.binding.sessionId) === current,
      remove: (current) => this.active.delete(current.binding.sessionId),
      removePendingCreate: (sessionId) => this.pendingCreates.delete(sessionId),
      emit: (event) => this.emit(event)
    })
    if (completed && this.agent === 'claude') {
      void Promise.resolve()
        .then(() => this.requestContextSnapshot(turn.binding))
        .catch((cause) => {
          console.warn(studioDiagnosticErrorCode(cause, 'claude_context_refresh_failed'))
        })
    }
  }

  protected emit(event: NativeSessionEvent): void {
    if (event.contextUsage) {
      this.context.set(event.binding.sessionId, event.contextUsage)
    }
    for (const listener of this.listeners) {
      listener(event)
    }
  }
}
