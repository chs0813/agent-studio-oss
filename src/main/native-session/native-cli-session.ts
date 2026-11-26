import { readClaudeQuotaIdentity } from './claude-quota-identity'
import { isClaudeCompactCommand } from './claude-compact-command'
import { verifyClaudeCompactCommand } from './claude-compact-recovery'
import { ClaudeSessionCompactions } from './claude-session-compactions'
import { ClaudeIdleCompactionStore } from './claude-idle-compaction-store'
import { nativeCliEnvironment } from './native-cli-session-launch'
import { managedAgentRolePrompt } from './managed-agent-role-context'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import { randomUUID } from 'node:crypto'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionCommandReceiptRequest,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import { nativeCliArgs, type NativeCliAgent } from './native-cli-session-args'
import { prepareClaudeNativeTurn, type PreparedClaudeTurn } from './native-cli-session-launch'
import { preserveNativeMcpProjectOverrides } from '../studio-tools/native-mcp-project-overrides'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { resolveSessionFilePath } from '../native-chat/session-file-resolver'
import { NativeCliSessionLifecycle } from './native-cli-session-lifecycle'
import { appendClaudeTurn } from './claude-turn-append'
import { verifyClaudeCliTurn } from './claude-cli-durable-turn'
import { prepareNativeCliTurnInput } from './native-cli-turn-input'
import { nativeSessionHome, type NativeSessionOwner } from './native-session-owner'

/**
 * Native one-turn adapters for providers whose public CLI contract is a headless command rather
 * than a long-lived JSON-RPC server. Opening a cached session never starts one of these processes;
 * a provider process is created only when the user sends a turn, and the provider-owned session id
 * carries the durable context across turns.
 */
export class NativeCliSessionAdapter
  extends NativeCliSessionLifecycle
  implements NativeSessionAdapter
{
  private readonly compactions = new ClaudeSessionCompactions({
    resolvers: () => ({
      resolveCompactWindow: this.options.resolveCompactWindow,
      resolveClaudeAiConnectors: this.options.resolveClaudeAiConnectors
    }),
    prepare: (binding) => this.controls.withRecordedModel(binding),
    store: new ClaudeIdleCompactionStore(() => this.options.idleCompactionsFile?.())
  })

  /** Each finished turn restarts the wait before an idle session is compacted while its cache is warm. */
  protected readonly idleCompaction = this.onEvent(({ binding, lifecycle }) => {
    if (lifecycle && lifecycle.state !== 'working' && this.studioCompacts(binding)) {
      this.compactions.scheduleIdle(binding, () => this.sessionBusy(binding.sessionId))
    }
  })

  protected readonly idleRestore =
    this.options.idleCompactionsFile && this.compactions.restoreIdle((id) => this.sessionBusy(id))

  private readonly sessionBusy = (id: string): boolean =>
    this.closed || this.active.has(id) || this.preparing.has(id)

  async getQuotaIdentity(binding: NativeSessionBinding) {
    if (binding.agent !== 'claude' || this.options.command) {
      return null
    }
    return readClaudeQuotaIdentity(nativeCliEnvironment('claude'))
  }
  async getSessionControls(binding: NativeSessionBinding) {
    return this.controls.snapshot(binding)
  }

  async listModelChoices(): Promise<{ value: string; label: string }[]> {
    if (this.agent !== 'claude') {
      return []
    }
    return (await this.controls.models.list()).map(({ id, label }) => ({ value: id, label }))
  }

  async refreshSessionControls(binding: NativeSessionBinding) {
    return this.controls.snapshot(binding, true)
  }

  async setSessionControl(binding: NativeSessionBinding, id: string, value: SessionOptionValue) {
    if (this.controls.isModelControl(id)) {
      return this.controls.pick(binding, id, value)
    }
    const turn = this.active.get(binding.sessionId)
    if (turn) {
      await this.controls.setLive(binding, turn.child, id, value)
    } else {
      this.assertSessionIdle(binding)
      this.controls.set(binding, id, value)
    }
    // A mode change must not drop the model and effort pickers from the returned snapshot.
    return this.controls.snapshot(binding)
  }

  async respondSessionApproval(
    binding: NativeSessionBinding,
    id: string,
    option: string
  ): Promise<void> {
    this.controls.approvals.respond(binding, id, option)
  }

  async runSessionCommand(binding: NativeSessionBinding, command: string, arg?: string) {
    if (command === 'plan') {
      await this.setSessionControl(binding, 'permissionMode', 'plan')
    } else if (command === 'compact') {
      await this.sendTurn(binding, '/compact', true)
    } else if (!this.controls.runDirectoryCommand(this.agent, binding, command, arg)) {
      throw new Error('native_session_command_unsupported')
    }
  }

  readonly attachmentInput = {
    image: 'provider_content',
    file: 'local_path_reference',
    directory: 'local_path_reference'
  } as const
  readonly turnCorrelation = 'provider' as const

  getNativeSessionOwner(binding: NativeSessionBinding): NativeSessionOwner | null {
    return binding.agent === this.agent
      ? { provider: this.agent, home: nativeSessionHome(this.agent), profile: null }
      : null
  }

  async isSessionLost(binding: NativeSessionBinding): Promise<boolean> {
    // A minted session has no transcript until its first turn; only Claude is checked.
    if (
      this.agent !== 'claude' ||
      !binding.sessionId ||
      this.pendingCreates.has(binding.sessionId)
    ) {
      return false
    }
    const path = await resolveSessionFilePath(
      'claude',
      binding.sessionId,
      binding.transcriptPath ? { transcriptPath: binding.transcriptPath } : {}
    ).catch(() => 'unknown')
    return path === null
  }

  async verifyDurableTurn(binding: NativeSessionBinding, turnId: string, text: string) {
    return this.agent === 'claude' ? verifyClaudeCliTurn(binding, turnId, text) : null
  }

  async verifyDurableCommand(
    binding: NativeSessionBinding,
    request: NativeSessionCommandReceiptRequest
  ) {
    return this.agent === 'claude' ? verifyClaudeCompactCommand(binding, request) : null
  }

  /** Claude serves Room tools to its turns as an SDK-hosted MCP server. */
  get supportsTools(): true | undefined {
    return this.agent === 'claude' && !this.options.roomBrief ? true : undefined
  }

  async resume(
    binding: NativeSessionBinding,
    tools?: NativeSessionToolSet
  ): Promise<{ runtimeSessionId: string; messages: never[] }> {
    this.roomTools.bind(binding.sessionId, tools)
    return { runtimeSessionId: binding.sessionId, messages: [] }
  }

  async createSession(
    _binding: NativeSessionBinding,
    tools?: NativeSessionToolSet
  ): Promise<{ runtimeSessionId: string }> {
    const sessionId = (this.options.sessionIdFactory ?? randomUUID)()
    this.pendingCreates.add(sessionId)
    this.roomTools.bind(sessionId, tools)
    return { runtimeSessionId: sessionId }
  }

  async send(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    return this.sendTurn(binding, text, false, options)
  }

  async sendWithReceipt(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    return this.sendTurn(binding, text, true, options)
  }

  /** Only a Claude turn takes input mid-turn; appendClaudeTurn refuses other agents. */
  appendInput: NativeSessionAdapter['appendInput'] = (binding, text, input) =>
    appendClaudeTurn(this.active.get(binding.sessionId), binding, text, input)

  private async sendTurn(
    binding: NativeSessionBinding,
    text: string,
    waitForReceipt: boolean,
    options?: NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    const before = this.executionEvidence.stopping.before(binding.sessionId, this.contextRefreshes)
    if (before) {
      await before
    }
    this.assertSessionIdle(binding)
    binding = this.controls.takePick(binding)
    // Like the launch preparation below, an injected test launch skips the native read.
    if (!this.options.spawnProcess && !this.options.command) {
      binding = await this.controls.withRecordedModel(binding)
    }
    const roleContext =
      this.options.roomBrief || (this.agent === 'claude' && isClaudeCompactCommand(text))
        ? null
        : (this.options.resolveRoleContext?.(binding) ?? null)
    const outboundText = managedAgentRolePrompt(text, roleContext)
    let finishPreparation: (() => void) | undefined
    const pending = {
      cancelled: false,
      done: new Promise<void>((resolve) => {
        finishPreparation = resolve
      })
    }
    this.preparing.set(binding.sessionId, pending)
    try {
      // Marked preparing first: a compaction starting now sees the turn and leaves the session.
      const compaction = this.compactions.pending(binding.sessionId)
      const onCompact = (): void => options?.onPreparing?.('compacting')
      if (compaction) {
        onCompact()
        await compaction
      }
      if (this.studioCompacts(binding)) {
        await this.compactions.beforeTurn(binding, text, onCompact)
      }
      const inputPreparation = prepareNativeCliTurnInput(
        this.agent,
        outboundText,
        options,
        this.agent === 'claude'
      )
      const input = inputPreparation instanceof Promise ? await inputPreparation : inputPreparation
      const preparation = this.prepareClaudeTurn(binding, outboundText, Boolean(input))
      const prepared = preparation ? await preparation : null
      const additionalMcp = this.options.roomBrief
        ? []
        : preserveNativeMcpProjectOverrides(
            { ...binding, cwd: binding.cwd ?? process.cwd() },
            this.options.resolveMcpServers ? await this.options.resolveMcpServers(binding) : [],
            prepared?.env
          )
      if (!waitForReceipt) {
        return {
          turnId: this.startTurn(
            binding,
            outboundText,
            false,
            undefined,
            prepared,
            options,
            input?.stdin,
            roleContext,
            additionalMcp
          ).turnId
        }
      }
      return new Promise<{ turnId: string }>((resolve, reject) => {
        this.startTurn(
          binding,
          outboundText,
          true,
          { resolve, reject },
          prepared,
          options,
          input?.stdin,
          roleContext,
          additionalMcp
        )
      })
    } finally {
      this.preparing.delete(binding.sessionId)
      finishPreparation?.()
    }
  }

  /** Studio-launched Claude sessions only: not a Room brief, a test launch or a session not yet created. */
  private studioCompacts(binding: NativeSessionBinding): boolean {
    return (
      this.agent === 'claude' &&
      !this.options.roomBrief &&
      !this.options.spawnProcess &&
      !this.options.command &&
      !this.pendingCreates.has(binding.sessionId)
    )
  }

  private assertSessionIdle(binding: NativeSessionBinding): void {
    if (this.closed) {
      throw new Error('native_cli_adapter_closed')
    }
    if (this.active.has(binding.sessionId) || this.preparing.has(binding.sessionId)) {
      throw new Error(`${this.agent} session is already processing a turn`)
    }
  }

  private prepareClaudeTurn(
    binding: NativeSessionBinding,
    text: string,
    streamJsonInput: boolean
  ): Promise<PreparedClaudeTurn> | null {
    return prepareClaudeNativeTurn({
      binding,
      text,
      initialTurn: this.pendingCreates.has(binding.sessionId),
      streamJsonInput,
      hasLaunchOverride: Boolean(this.options.spawnProcess || this.options.command),
      resolveCompactWindow: this.options.resolveCompactWindow,
      resolveClaudeAiConnectors: this.options.resolveClaudeAiConnectors,
      roomBrief: this.options.roomBrief
    })
  }
}

export function nativeCliArgsForTests(
  agent: NativeCliAgent,
  sessionId: string,
  text: string
): string[] {
  return nativeCliArgs(agent, sessionId, text)
}

export function nativeCliCreateArgsForTests(
  agent: NativeCliAgent,
  sessionId: string,
  text: string,
  model?: string
): string[] {
  return nativeCliArgs(agent, sessionId, text, true, model)
}
