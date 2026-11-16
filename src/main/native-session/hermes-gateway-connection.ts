import type { NativeChatMessage } from '../../shared/native-chat-types'
import { readHermesHistoryPage } from './hermes-history-http'
import type { NativeSessionRuntimeFacts } from '../../shared/native-session-runtime-facts'
import WebSocket from 'ws'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  NativeChatContextCompaction,
  NativeChatContextUsage
} from '../../shared/native-chat-context-usage'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import { hermesReceiptDatabasePath, readHermesDurableReceipt } from './hermes-durable-receipt'
import type { HermesGatewayOptions } from './hermes-gateway-options'
import { waitForHermesSocket } from './hermes-gateway-socket'
import { spawnHermesGateway } from './hermes-gateway-process'
import { HermesServerApprovals } from './hermes-server-approvals'
import {
  appendCachedHistory,
  DEFAULT_PORT_TIMEOUT_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  handleFrame,
  rejectPending,
  request,
  SOCKET_OPEN,
  waitForHermesPort,
  type GatewaySocket,
  type HermesGatewayState,
  type HermesHistoryCacheEntry,
  type PendingRequest
} from './hermes-gateway-support'
import type { HermesResumedSession } from './hermes-resume-response'
import { HermesVerifiedTurns } from './hermes-verified-turns'
import { hermesModelSelectionCommand } from './hermes-model-selection'
import {
  hermesNativeSessionOwner,
  nativeSessionHome,
  type NativeSessionOwner
} from './native-session-owner'
import type { NativeSessionChildProcess } from './native-session-process'

export class HermesGatewayConnection {
  protected readonly serverApprovals = new HermesServerApprovals(
    (frame) => this.socket?.send(JSON.stringify(frame)),
    (binding) => this.emitApprovalControlsChanged(binding)
  )
  protected emitApprovalControlsChanged(binding: NativeSessionBinding): void {
    this.emit({ binding, controlsChanged: true, awaitingApproval: this.approvalWaiting(binding) })
  }
  protected approvalWaiting(binding: NativeSessionBinding): boolean {
    return this.serverApprovals.list(binding).length > 0
  }
  readonly attachmentInput = {
    image: 'provider_content',
    file: 'provider_content',
    directory: 'local_path_reference'
  } as const

  readonly turnCorrelation = 'durable_history' as const

  readonly supportsSendGuard = true as const

  readonly capabilities = NATIVE_SESSION_CAPABILITY_PROFILES.hermesGateway

  protected readonly options: Required<
    Pick<HermesGatewayOptions, 'portTimeoutMs' | 'requestTimeoutMs'>
  > &
    HermesGatewayOptions

  protected child: NativeSessionChildProcess | null = null

  protected nativeHome: string | null = null

  protected socket: GatewaySocket | null = null

  protected readonly sessionYolo = new Map<string, boolean>()

  protected historyEndpoint: { port: number; token: string } | null = null

  protected readonly pending = new Map<number | string, PendingRequest>()

  protected readonly listeners = new Set<(event: NativeSessionEvent) => void>()

  protected readonly runtimeIds = new Map<string, string>()

  protected readonly historyCache = new Map<string, HermesHistoryCacheEntry>()

  protected readonly resumeRequests = new Map<string, Promise<HermesResumedSession>>()

  protected readonly assistantText = new Map<string, string>()

  protected readonly turnIds = new Map<string, string>()

  protected readonly appliedModels = new Map<string, string>()
  protected readonly runtimeFacts = new Map<string, NativeSessionRuntimeFacts>()

  protected readonly contexts = new Map<
    string,
    { contextUsage?: NativeChatContextUsage; contextCompaction?: NativeChatContextCompaction }
  >()

  protected connectPromise: Promise<void> | null = null

  protected readonly verifiedTurns = new HermesVerifiedTurns({
    request: (method, params) => this.request(method, params),
    prepare: async (binding) => {
      await this.applyWorkspace(binding)
      await this.applyModel(binding)
    },
    emit: (event) => this.emit(event),
    read: (binding, prompt, scope, address) => {
      const database = hermesReceiptDatabasePath(this.executionHome(), this.options.profile ?? null)
      return readHermesDurableReceipt(database, binding.sessionId, prompt, scope, address)
    }
  })

  constructor(options: HermesGatewayOptions = {}) {
    this.options = {
      ...options,
      portTimeoutMs: options.portTimeoutMs ?? DEFAULT_PORT_TIMEOUT_MS,
      requestTimeoutMs: options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    }
  }

  getNativeSessionOwner(binding: NativeSessionBinding): NativeSessionOwner | null {
    return hermesNativeSessionOwner(this.executionHome(), this.options.profile ?? null, binding)
  }

  getRuntimeFacts(sessionId: string): NativeSessionRuntimeFacts | null {
    const facts = this.runtimeFacts.get(sessionId)
    return facts ? structuredClone(facts) : null
  }

  protected recordRuntimeModel(
    sessionId: string,
    source: 'session.create' | 'session.resume',
    model: string | null
  ): void {
    this.runtimeFacts.set(sessionId, {
      sessionId,
      source,
      observedAt: new Date().toISOString(),
      model: model || null,
      modelProvider: null,
      approvalPolicy: null,
      sandbox: null
    })
  }

  protected executionHome(): string {
    // The live receipt reader must follow the child's spawn snapshot, not mutable parent env.
    return this.child ? this.nativeHome! : (this.options.hermesHome ?? nativeSessionHome('hermes'))
  }

  onEvent(listener: (event: NativeSessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getContext(binding: NativeSessionBinding): {
    contextUsage?: NativeChatContextUsage
    contextCompaction?: NativeChatContextCompaction
  } {
    return this.contexts.get(binding.sessionId) ?? {}
  }

  protected async applyWorkspace(binding: NativeSessionBinding): Promise<void> {
    if (binding.cwd) {
      await this.request('session.cwd.set', {
        session_id: this.runtimeIds.get(binding.sessionId) ?? binding.sessionId,
        cwd: binding.cwd
      })
    }
  }

  protected async applyModel(binding: NativeSessionBinding): Promise<void> {
    if (binding.model && this.appliedModels.get(binding.sessionId) !== binding.model) {
      await this.request('slash.exec', {
        session_id: this.runtimeIds.get(binding.sessionId),
        command: `/model ${hermesModelSelectionCommand(binding.model)}`
      })
      this.appliedModels.set(binding.sessionId, binding.model)
    }
  }

  async close(): Promise<void> {
    this.serverApprovals.clear()
    this.verifiedTurns.close()
    rejectPending(this.protocolState(), new Error('Hermes adapter closed'))
    this.connectPromise = null
    this.runtimeIds.clear()
    this.historyCache.clear()
    this.resumeRequests.clear()
    this.appliedModels.clear()
    this.runtimeFacts.clear()
    this.contexts.clear()
    this.assistantText.clear()
    this.socket?.close()
    this.socket = null
    this.historyEndpoint = null
    if (this.child && !this.child.killed) {
      this.child.kill('SIGTERM')
    }
    this.child = null
    this.nativeHome = null
  }

  protected emit(event: NativeSessionEvent): void {
    if (event.contextUsage || event.contextCompaction) {
      const previous = this.contexts.get(event.binding.sessionId)
      this.contexts.set(event.binding.sessionId, {
        ...(previous?.contextUsage ? { contextUsage: previous.contextUsage } : {}),
        ...(previous?.contextCompaction ? { contextCompaction: previous.contextCompaction } : {}),
        ...(event.contextUsage ? { contextUsage: event.contextUsage } : {}),
        ...(event.contextCompaction ? { contextCompaction: event.contextCompaction } : {})
      })
    }
    for (const listener of this.listeners) {
      listener(event)
    }
  }

  async readHistory(binding: NativeSessionBinding, limit: number): Promise<NativeChatMessage[]> {
    if (limit === 0) {
      return []
    }
    await this.ensureConnected()
    if (!this.historyEndpoint) {
      throw new Error('Hermes history endpoint is unavailable')
    }
    return readHermesHistoryPage(this.historyEndpoint, binding, limit, this.options.profile)
  }

  protected async ensureConnected(): Promise<void> {
    if (
      !this.connectPromise &&
      this.socket?.readyState === SOCKET_OPEN &&
      this.child?.exitCode == null &&
      this.child?.signalCode == null
    ) {
      return
    }
    if (!this.connectPromise) {
      const pending = this.connect().finally(() => {
        if (this.connectPromise === pending) {
          this.connectPromise = null
        }
      })
      this.connectPromise = pending
    }
    await this.connectPromise
  }

  protected async connect(): Promise<void> {
    if (this.child && (this.child.exitCode != null || this.child.signalCode != null)) {
      this.socket?.close()
      this.child = null
      this.historyEndpoint = null
      this.runtimeIds.clear()
      this.historyCache.clear()
      this.appliedModels.clear()
    }
    if (!this.child) {
      this.nativeHome ??= this.options.hermesHome ?? nativeSessionHome('hermes')
      const { child, token } = spawnHermesGateway(this.options, this.nativeHome)
      this.child = child
      const port = await waitForHermesPort(child, this.options.portTimeoutMs)
      if (this.child !== child) {
        throw new Error('Hermes adapter closed')
      }
      this.historyEndpoint = { port, token }
    }
    if (!this.historyEndpoint) {
      throw new Error('Hermes gateway readiness is unverifiable')
    }
    const { port, token } = this.historyEndpoint
    const socket = (
      this.options.createSocket ?? ((url: string) => new WebSocket(url) as unknown as GatewaySocket)
    )(`ws://127.0.0.1:${port}/api/ws?token=${encodeURIComponent(token)}`)
    this.socket = socket
    try {
      await waitForHermesSocket(
        socket,
        (raw) => {
          if (this.socket === socket) {
            handleFrame(this.protocolState(), raw)
          }
        },
        () => {
          if (this.socket !== socket) {
            return
          }
          this.serverApprovals.clear()
          rejectPending(this.protocolState(), new Error('Hermes gateway connection closed'))
        }
      )
      if (this.socket !== socket) {
        throw new Error('Hermes adapter closed')
      }
      await this.request('client.capabilities', { server_requests: true })
    } catch (error) {
      socket.close()
      if (this.socket === socket) {
        this.socket = null
      }
      throw error
    }
  }

  protected request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = this.options.requestTimeoutMs
  ): Promise<unknown> {
    return request(this.protocolState(), method, params, timeoutMs)
  }

  protected protocolState(): HermesGatewayState {
    return {
      serverApprovals: this.serverApprovals,
      socket: this.socket,
      sessionYolo: this.sessionYolo,
      pending: this.pending,
      runtimeIds: this.runtimeIds,
      turnIds: this.turnIds,
      hasReceiptTurn: (sessionId) => this.verifiedTurns.hasActiveTurn(sessionId),
      acceptPersistedTurn: (sessionId, runtimeId, payload) =>
        this.verifiedTurns.acceptPersistedTurn(sessionId, runtimeId, payload),
      assistantText: this.assistantText,
      emit: (event) => this.emit({ ...event, correlation: 'session' }),
      appendHistory: (binding, next) => appendCachedHistory(this.historyCache, binding, next),
      requestTimeoutMs: this.options.requestTimeoutMs
    }
  }
}
