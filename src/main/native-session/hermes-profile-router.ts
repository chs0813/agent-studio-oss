import { StandardAcpAdapter } from './standard-acp-adapter'
import { assertHermesMcpTransport, hermesAcpProfile } from './hermes-acp-profile'
import type { StandardAcpOptions } from './standard-acp-profile'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionDurableTurnReceipt,
  NativeSessionEvent,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import {
  hermesProfileFromTranscriptPath,
  normalizeHermesProfileName
} from '../../shared/hermes-profile-identity'
import { HermesGatewayAdapter } from './hermes-gateway'
import { hermesBackendState } from './hermes-profile-execution-state'
import type { HermesGatewayOptions } from './hermes-gateway-options'
import {
  nativeSessionHome,
  readNativeSessionOwner,
  type NativeSessionOwner
} from './native-session-owner'

type HermesProfileRouterOptions = Pick<
  HermesGatewayOptions,
  'resolveRoleContext' | 'recordRoleContext'
> & {
  createAdapter?: (profile: string | null) => NativeSessionAdapter
  /** `acp` runs Hermes as a CLI agent (`hermes acp`); `gateway` uses the desktop backend. */
  transport?: 'gateway' | 'acp'
  /** Tools for a session no Room bound any to; only the ACP transport serves tools. */
  resolveTools?: StandardAcpOptions['resolveTools']
  resolveMcpServers?: StandardAcpOptions['resolveMcpServers']
}

const DEFAULT_PROFILE_KEY = '\u0000default'

function profileKey(profile: string | null): string {
  return profile ?? DEFAULT_PROFILE_KEY
}

function profileFromKey(key: string): string | null {
  return key === DEFAULT_PROFILE_KEY ? null : key
}

/** Profile-aware lazy backend pool, matching Hermes Desktop's ownership model. */
export class HermesProfileRouterAdapter implements NativeSessionAdapter {
  readonly historySource = 'adapter' as const
  readonly attachmentInput = {
    image: 'provider_content',
    file: 'provider_content',
    directory: 'local_path_reference'
  } as const
  readonly turnCorrelation: 'durable_history' | 'session'
  readonly exactSessionTurn?: true
  readonly supportsTools?: true
  readonly supportsSendGuard = true as const
  readonly capabilities:
    | typeof NATIVE_SESSION_CAPABILITY_PROFILES.hermesGateway
    | typeof NATIVE_SESSION_CAPABILITY_PROFILES.standardAcp
  private readonly createAdapter: (profile: string | null) => NativeSessionAdapter
  private readonly customFactory: boolean
  private readonly adapters = new Map<string, NativeSessionAdapter>()
  private readonly removeAdapterListeners = new Map<string, () => void>()
  private readonly listeners = new Set<(event: NativeSessionEvent) => void>()
  private readonly sessionProfiles = new Map<string, Set<string>>()

  constructor(private readonly options: HermesProfileRouterOptions = {}) {
    const acp = options.transport === 'acp'
    this.customFactory = options.createAdapter !== undefined
    this.createAdapter =
      options.createAdapter ??
      (acp
        ? (profile) =>
            new StandardAcpAdapter(hermesAcpProfile(profile), {
              resolveRoleContext: options.resolveRoleContext,
              resolveTools: options.resolveTools,
              resolveMcpServers: options.resolveMcpServers,
              recordRoleContext: (binding, context, turnId) => {
                if (context) {
                  options.recordRoleContext?.(binding, context, turnId)
                }
              }
            })
        : (profile) => new HermesGatewayAdapter({ ...options, profile }))
    // A prompt on the ACP CLI resolves on its terminal result, so the turn is exact.
    this.turnCorrelation = acp ? 'session' : 'durable_history'
    this.capabilities = acp
      ? NATIVE_SESSION_CAPABILITY_PROFILES.standardAcp
      : NATIVE_SESSION_CAPABILITY_PROFILES.hermesGateway
    if (acp) {
      this.exactSessionTurn = true
      this.supportsTools = true
    }
  }

  getNativeSessionOwner(binding: NativeSessionBinding): NativeSessionOwner | null {
    if (binding.agent !== 'hermes') {
      return null
    }
    const profile = this.resolveProfile(binding)
    const existing = this.adapters.get(profileKey(profile))
    if (existing) {
      return readNativeSessionOwner(existing, binding)
    }
    // Preflight must not launch a backend or guess the owner of a custom factory.
    return this.customFactory
      ? null
      : { provider: 'hermes', home: nativeSessionHome('hermes'), profile }
  }

  onEvent(listener: (event: NativeSessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getContext(
    binding: NativeSessionBinding
  ): ReturnType<NonNullable<NativeSessionAdapter['getContext']>> {
    const profile = this.resolveProfile(binding)
    return this.adapters.get(profileKey(profile))?.getContext?.(binding) ?? {}
  }

  inspectExecutionState = (binding: NativeSessionBinding, turnId?: string) =>
    hermesBackendState(this.adapters, (b) => profileKey(this.resolveProfile(b)), binding, turnId)

  getRuntimeFacts(
    sessionId: string
  ): ReturnType<NonNullable<NativeSessionAdapter['getRuntimeFacts']>> {
    const profiles = this.sessionProfiles.get(sessionId)
    const key = profiles?.size === 1 ? [...profiles][0] : undefined
    return key === undefined ? null : (this.adapters.get(key)?.getRuntimeFacts?.(sessionId) ?? null)
  }

  getSessionControls(binding: NativeSessionBinding) {
    const adapter = this.adapter(this.resolveProfile(binding))
    if (!adapter.getSessionControls) {
      throw new Error('native_session_control_unsupported')
    }
    return adapter.getSessionControls(binding)
  }
  setSessionControl(binding: NativeSessionBinding, id: string, value: SessionOptionValue) {
    const adapter = this.adapter(this.resolveProfile(binding))
    if (!adapter.setSessionControl) {
      throw new Error('native_session_control_unsupported')
    }
    return adapter.setSessionControl(binding, id, value)
  }
  runSessionCommand(binding: NativeSessionBinding, command: string, argument?: string) {
    const adapter = this.adapter(this.resolveProfile(binding))
    if (!adapter.runSessionCommand) {
      throw new Error('native_session_command_unsupported')
    }
    return adapter.runSessionCommand(binding, command, argument)
  }
  async acknowledgeSessionApproval(
    binding: NativeSessionBinding,
    requestId: string
  ): Promise<void> {
    await this.adapter(this.resolveProfile(binding)).acknowledgeSessionApproval?.(
      binding,
      requestId
    )
  }
  respondSessionApproval(binding: NativeSessionBinding, requestId: string, optionId: string) {
    const adapter = this.adapter(this.resolveProfile(binding))
    if (!adapter.respondSessionApproval) {
      throw new Error('native_approval_request_unavailable')
    }
    return adapter.respondSessionApproval(binding, requestId, optionId)
  }

  async readHistory(
    binding: NativeSessionBinding,
    limit: number
  ): Promise<NativeChatMessage[] | null> {
    const profile = this.resolveProfile(binding)
    const history = await (this.adapter(profile).readHistory?.(binding, limit) ?? null)
    if (history !== null) {
      this.rememberProfile(binding.sessionId, profile)
    }
    return history
  }

  async verifyDurableTurn(
    binding: NativeSessionBinding,
    turnId: string,
    text: string,
    messageId?: string
  ): Promise<NativeSessionDurableTurnReceipt | null> {
    const adapter = this.adapter(this.resolveProfile(binding))
    return (await adapter.verifyDurableTurn?.(binding, turnId, text, messageId)) ?? null
  }

  async resume(
    binding: NativeSessionBinding,
    tools?: NativeSessionToolSet
  ): Promise<{ runtimeSessionId: string; messages: NativeChatMessage[] }> {
    const profile = this.resolveProfile(binding)
    this.rememberProfile(binding.sessionId, profile)
    return this.adapter(profile).resume(binding, tools)
  }

  async createSession(
    binding: NativeSessionBinding,
    tools?: NativeSessionToolSet
  ): Promise<{
    runtimeSessionId: string
    providerSessionId?: string
    transcriptPath?: string
    messages?: NativeChatMessage[]
  }> {
    await assertHermesMcpTransport(this.options, binding)
    const profile = this.resolveProfile(binding)
    const adapter = this.adapter(profile)
    if (!adapter.createSession) {
      throw new Error('Hermes session creation is unavailable')
    }
    const created = await adapter.createSession(binding, tools)
    this.rememberProfile(created.providerSessionId ?? created.runtimeSessionId, profile)
    return created
  }

  async send(binding: NativeSessionBinding, text: string, options?: NativeSessionSendOptions) {
    await assertHermesMcpTransport(this.options, binding)
    const profile = this.resolveProfile(binding)
    this.rememberProfile(binding.sessionId, profile)
    const adapter = this.adapter(profile)
    if (options && !adapter.supportsSendGuard) {
      throw new Error('hermes_send_guard_unsupported')
    }
    return adapter.send(binding, text, ...(options ? [options] : []))
  }

  async abort(binding: NativeSessionBinding): Promise<void> {
    await this.adapter(this.resolveProfile(binding)).abort(binding)
  }

  async sendWithReceipt(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    await assertHermesMcpTransport(this.options, binding)
    const profile = this.resolveProfile(binding)
    const adapter = this.adapter(profile)
    if (options && !adapter.supportsSendGuard) {
      throw new Error('hermes_send_guard_unsupported')
    }
    if (!adapter.sendWithReceipt) {
      throw new Error('Hermes verified receipt is unavailable')
    }
    this.rememberProfile(binding.sessionId, profile)
    return adapter.sendWithReceipt(binding, text, ...(options ? [options] : []))
  }

  async close(): Promise<void> {
    for (const remove of this.removeAdapterListeners.values()) {
      remove()
    }
    this.removeAdapterListeners.clear()
    await Promise.all([...this.adapters.values()].map((adapter) => adapter.close()))
    this.adapters.clear()
    this.sessionProfiles.clear()
  }

  private explicitProfile(binding: NativeSessionBinding): string | null | undefined {
    if (binding.agentInstanceId != null) {
      const normalized = normalizeHermesProfileName(binding.agentInstanceId)
      if (!normalized) {
        throw new Error('Hermes profile identity is invalid')
      }
      return normalized
    }
    const transcriptProfile = hermesProfileFromTranscriptPath(binding.transcriptPath)
    return transcriptProfile ?? undefined
  }

  private resolveProfile(binding: NativeSessionBinding): string | null {
    const explicit = this.explicitProfile(binding)
    if (explicit !== undefined) {
      return explicit
    }
    const known = this.sessionProfiles.get(binding.sessionId)
    if (!known || known.size === 0) {
      return null
    }
    if (known.size > 1) {
      throw new Error('Hermes session id is ambiguous across profiles')
    }
    return profileFromKey([...known][0]!)
  }

  private rememberProfile(sessionId: string, profile: string | null): void {
    const known = this.sessionProfiles.get(sessionId) ?? new Set<string>()
    known.add(profileKey(profile))
    this.sessionProfiles.set(sessionId, known)
  }

  private adapter(profile: string | null): NativeSessionAdapter {
    const key = profileKey(profile)
    const existing = this.adapters.get(key)
    if (existing) {
      return existing
    }
    const created = this.createAdapter(profile)
    this.adapters.set(key, created)
    this.removeAdapterListeners.set(
      key,
      created.onEvent((event) => {
        // Exact receipts already carry their original queue binding/profile locator.
        // Adding a redundant instance id would change its persisted queue scope key.
        const exactReceipt = event.lifecycle?.turnId.startsWith('hermes-receipt:')
        const enriched =
          profile && !exactReceipt
            ? { ...event, binding: { ...event.binding, agentInstanceId: profile } }
            : event
        for (const listener of this.listeners) {
          listener(enriched)
        }
      })
    )
    return created
  }
}

export { hermesProfileFromTranscriptPath }
