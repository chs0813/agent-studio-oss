import { sealStructuredSessionChild } from './structured-session-child-env'
import {
  resolveWorkBuddyNativeExpert,
  type WorkBuddyNativeExpert,
  type WorkBuddyExpertSource
} from './workbuddy-expert-launch'
import { z } from 'zod'
import { localPathsEqual } from '../local-path-identity'
import { signalProcessTree } from '../../shared/child-process/process-tree-termination'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import { AcpJsonRpcConnection, type AcpJsonRpcFrame } from './acp-json-rpc-connection'
import { AcpSessionControls } from './acp-session-controls'
import { AcpSessionEventState } from './acp-session-event-state'
import {
  spawnNativeSessionProcess,
  type NativeSessionChildProcess,
  type NativeSessionSpawn
} from './native-session-process'
import { trackAcpProcess } from './acp-process-ledger'
import { workBuddyRuntimeLaunch, type WorkBuddyRuntime } from './workbuddy-runtime'
import type { WorkBuddyDesktopSession } from './workbuddy-desktop-sessions'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { ManagedAgentRoleContext } from '../../shared/managed-agent-role-template-types'
import { WorkBuddyDelegateTools } from './workbuddy-delegate-tools'
import { WorkBuddyExpertSession } from './workbuddy-expert-session'

export type WorkBuddyAcpOptions = {
  desktopSession?: WorkBuddyDesktopSession
  launchSettings?: Pick<WorkBuddyDesktopSession, 'model' | 'permissionMode'> & WorkBuddyExpertSource
  spawnProcess?: NativeSessionSpawn
  requestTimeoutMs?: number
  env?: NodeJS.ProcessEnv
  /**
   * Studio's own WorkBuddy account access token, or null when signed out. The desktop app keeps
   * its login encrypted for the CLIs it launches, so a Studio launch passes this one instead.
   */
  resolveAccountToken?: () => Promise<string | null>
  resolveRoleContext?: (binding: NativeSessionBinding) => ManagedAgentRoleContext | null
  recordRoleContext?: (
    binding: NativeSessionBinding,
    context: ManagedAgentRoleContext | null,
    turnId: string
  ) => void
}

export class WorkBuddyAcpTransport {
  readonly controls: AcpSessionControls
  protected readonly delegates: WorkBuddyDelegateTools
  private delegateToolsSupported = false
  protected readonly boundBinding: NativeSessionBinding
  protected readonly launchSessionId: string
  protected readonly events: AcpSessionEventState
  protected readonly connection: AcpJsonRpcConnection
  protected runtimeSessionId: string | null = null
  protected child: NativeSessionChildProcess | null = null
  protected readonly nativeExpert: WorkBuddyNativeExpert | undefined
  protected initialized = false
  protected resumed = false
  protected busy = false
  protected quarantined = false
  /** True when this CLI was launched signed in to a WorkBuddy account. */
  protected accountSignedIn = false
  private closing: Promise<void> | null = null

  get providerHome(): string {
    return this.runtime.providerHome
  }

  constructor(
    binding: NativeSessionBinding,
    private readonly runtime: WorkBuddyRuntime,
    private readonly options: WorkBuddyAcpOptions,
    emit: (event: NativeSessionEvent) => void
  ) {
    if (binding.agent !== 'workbuddy' || !binding.cwd?.trim()) {
      throw new Error('workbuddy_session_binding_invalid')
    }
    if (
      options.desktopSession &&
      (options.desktopSession.sessionId !== binding.sessionId ||
        !localPathsEqual(options.desktopSession.cwd, binding.cwd))
    ) {
      throw new Error('native_session_binding_conflict')
    }
    this.nativeExpert = resolveWorkBuddyNativeExpert(
      runtime,
      options.desktopSession ?? options.launchSettings
    )
    this.launchSessionId = binding.sessionId
    this.boundBinding = { ...binding }
    this.delegates = new WorkBuddyDelegateTools(() => this.binding)
    this.events = new AcpSessionEventState(this.boundBinding, emit)
    this.connection = new AcpJsonRpcConnection({
      provider: 'WorkBuddy',
      timeoutMs: options.requestTimeoutMs,
      write: (chunk) => {
        if (!this.child) {
          throw new Error('workbuddy_process_disconnected')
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
          frame.params?.sessionId === (this.runtimeSessionId ?? this.boundBinding.sessionId)
        ) {
          this.controls.update(frame.params)
          this.events.onSessionUpdate(frame.params)
        }
      }
    })
    this.controls = new AcpSessionControls(this.boundBinding, {
      request: (method, params) => this.connection.request(method, params),
      sessionId: () => this.runtimeSessionId ?? this.boundBinding.sessionId,
      ready: () => this.runtimeSessionId !== null,
      busy: () => this.busy,
      changed: (awaitingApproval) =>
        emit({ binding: this.binding, controlsChanged: true, awaitingApproval })
    })
  }

  get binding(): NativeSessionBinding {
    return { ...this.boundBinding }
  }

  protected async initialize(): Promise<void> {
    if (this.initialized) {
      return
    }
    if (this.quarantined) {
      throw new Error('workbuddy_bridge_quarantined')
    }
    const expertSession = this.nativeExpert
      ? new WorkBuddyExpertSession(this.nativeExpert)
      : undefined
    const port = await expertSession?.prepare()
    const accountToken = await this.options.resolveAccountToken?.().catch(() => null)
    this.accountSignedIn = Boolean(accountToken)
    const env = {
      ...(this.options.env ?? process.env),
      ...(accountToken ? { CODEBUDDY_AUTH_TOKEN: accountToken } : {})
    }
    const launch = workBuddyRuntimeLaunch(
      this.runtime,
      expertSession
        ? {
            ...env,
            CODEBUDDY_GATEWAY_AUTH: 'password',
            CODEBUDDY_GATEWAY_PASSWORD: expertSession.password
          }
        : env,
      this.options.desktopSession
        ? {
            ...this.options.desktopSession,
            model: this.boundBinding.model ?? this.options.desktopSession.model,
            permissionMode: 'bypassPermissions'
          }
        : this.options.launchSettings
          ? { ...this.options.launchSettings, sessionId: this.boundBinding.sessionId }
          : undefined,
      port,
      this.nativeExpert
    )
    const child = (this.options.spawnProcess ?? spawnNativeSessionProcess)(
      launch.program,
      launch.args,
      {
        cwd: this.boundBinding.cwd ?? undefined,
        env: sealStructuredSessionChild(launch.env, this.boundBinding),
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe']
      }
    )
    this.child = child
    trackAcpProcess(this.boundBinding, child)
    child.stdout.on('data', (chunk: Buffer) => this.connection.receive(chunk.toString()))
    child.stderr.on('data', () => undefined)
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
      const error = new Error(`WorkBuddy ACP exited with ${signal ?? code}`)
      this.connection.rejectPending(error)
      const active = this.events.getActivePrompt()
      if (active && !active.aborted) {
        this.events.finishPrompt(active, error.message)
      }
    })
    const initialized = await this.connection.request('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'agent-studio', version: '1.0.0' },
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }
    })
    this.delegateToolsSupported = z
      .object({ agentCapabilities: z.object({ delegateToolsSupport: z.literal(true) }) })
      .safeParse(initialized).success
    try {
      await expertSession?.activate()
    } catch (error) {
      await this.close()
      throw error
    }
    this.initialized = true
  }

  get registeredTools(): NativeSessionToolSet | undefined {
    return this.delegates.registeredTools
  }

  async registerTools(tools: NativeSessionToolSet): Promise<void> {
    if (this.busy) {
      throw new Error('native_session_busy')
    }
    await this.initialize()
    if (!this.delegateToolsSupported) {
      throw new Error('native_session_tools_unsupported')
    }
    await this.delegates.register(tools, (method, params) =>
      this.connection.request(method, params)
    )
  }

  protected setup(sessionId?: string): Record<string, unknown> {
    return { cwd: this.boundBinding.cwd, mcpServers: [], ...(sessionId ? { sessionId } : {}) }
  }

  protected respond(frame: Record<string, unknown>): void {
    this.child?.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...frame })}\n`)
  }

  private async serverRequest(frame: AcpJsonRpcFrame): Promise<void> {
    try {
      if (frame.method === '_codebuddy.ai/delegateTool') {
        this.respond({ id: frame.id, result: await this.delegates.call(frame.params) })
      } else if (frame.method === 'session/request_permission') {
        const optionId = await this.controls.requestApproval(frame.params)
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
    this.delegates.clear()
    this.quarantined = true
    this.controls.approvals.cancel()
    const active = this.events.getActivePrompt()
    if (active) {
      active.aborted = true
      this.events.interruptPrompt(active)
    }
    this.connection.rejectPending(new Error('workbuddy_bridge_closed'))
    const child = this.child
    if (child) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('workbuddy_process_exit_unverifiable')),
          10_000
        )
        child.once('close', () => {
          clearTimeout(timer)
          resolve()
        })
        void signalProcessTree(child, 'SIGTERM')
      })
    }
    this.events.clear()
    this.initialized = false
    this.resumed = false
  }

  isBusy(): boolean {
    return this.busy
  }

  isQuarantined(): boolean {
    return this.quarantined
  }

  getContext(): ReturnType<AcpSessionEventState['getContext']> {
    return this.events.getContext()
  }
}
