import { AcpRequestError } from './acp-json-rpc-connection'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionSendOptions } from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { acpPromptRefusalReason } from './acp-prompt-refusal'
import { acpModelUnavailableFailure } from './acp-model-unavailable'
import { acpErrorReplyFailure } from './acp-error-reply'
import { compileAcpPromptBlocks } from './native-session-attachment-codec'
import { RoomMcpHttpEndpoint } from './room-mcp-http-endpoint'
import { StandardAcpTransport } from './standard-acp-transport'
import { acpAdditionalMcpServers } from './native-mcp-session-config'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'

const sharedEndpoint = new RoomMcpHttpEndpoint()

/** One session on a standard ACP CLI: load or create it, prompt it, interrupt it. */
export class StandardAcpBridge extends StandardAcpTransport {
  private loading: Promise<void> | null = null
  private creating = false
  private additionalMcp: StudioMcpResolvedServer[] = []
  /** The Room tool set this session was opened with; a session's MCP servers are fixed. */
  tools: NativeSessionToolSet | undefined

  /** Whether this open session already serves exactly these tools (or none of either). */
  serves(tools: NativeSessionToolSet | undefined): boolean {
    return this.tools === tools || (!tools && !this.tools)
  }

  servesMcp(values: StudioMcpResolvedServer[]): boolean {
    return JSON.stringify(values) === JSON.stringify(this.additionalMcp)
  }

  configureMcp(values: StudioMcpResolvedServer[]): void {
    if (this.resumed || this.busy || this.creating) {
      throw new Error('native_session_busy')
    }
    this.additionalMcp = values
  }

  canReconfigureMcp(): boolean {
    return !this.busy && !this.loading && !this.creating
  }

  async resume(
    tools?: NativeSessionToolSet,
    beforeMutation?: () => void
  ): Promise<{ runtimeSessionId: string; messages: NativeChatMessage[] }> {
    if (this.quarantined) {
      throw new Error(`${this.profile.agent}_bridge_quarantined`)
    }
    if (this.creating) {
      throw new Error('native_session_busy')
    }
    if (!this.boundBinding.sessionId.trim()) {
      throw new Error(`${this.profile.agent}_session_id_required`)
    }
    if (!this.resumed) {
      this.loading ??= this.load(tools, beforeMutation).finally(() => {
        this.loading = null
      })
      await this.loading
    }
    return { runtimeSessionId: this.boundBinding.sessionId, messages: this.events.replaySnapshot() }
  }

  private async load(tools?: NativeSessionToolSet, beforeMutation?: () => void): Promise<void> {
    await this.initialize()
    await this.offerTools(tools)
    this.events.beginReplay()
    try {
      this.controls.remember(
        await this.connection.request('session/load', this.setup(this.boundBinding.sessionId))
      )
    } finally {
      this.events.finishReplay()
    }
    this.runtimeSessionId = this.boundBinding.sessionId
    await this.reselectModel(beforeMutation)
    await this.applySelection(beforeMutation)
    this.resumed = true
  }

  private async reselectModel(beforeMutation?: () => void): Promise<void> {
    const model = this.controls.read().options.find((option) => option.id === 'model')
    const current = model?.kind.type === 'select' ? model.kind.currentValue : undefined
    if (this.profile.reselectModelOnLoad && typeof current === 'string' && current) {
      beforeMutation?.()
      await this.controls.set('model', current).catch(() => undefined)
    }
  }

  async create(tools?: NativeSessionToolSet): Promise<{ runtimeSessionId: string }> {
    if (this.resumed || this.loading || this.busy || this.creating) {
      throw new Error('native_session_busy')
    }
    this.creating = true
    try {
      await this.initialize()
      await this.offerTools(tools)
      const result = await this.connection.request('session/new', this.setup())
      const { sessionId } = z.object({ sessionId: z.string().trim().min(1) }).parse(result)
      this.boundBinding.sessionId = sessionId
      this.runtimeSessionId = sessionId
      this.controls.remember(result)
      await this.applySelection()
      this.resumed = true
      return { runtimeSessionId: sessionId }
    } finally {
      this.creating = false
    }
  }

  /** Room tools ride in session/new or session/load as a loopback MCP server. */
  private async offerTools(tools: NativeSessionToolSet | undefined): Promise<void> {
    this.tools = tools && !tools.signal?.aborted ? tools : undefined
    if (!this.tools) {
      this.mcpServers = acpAdditionalMcpServers(this.additionalMcp, this.mcpInitialize)
      return
    }
    const { spec } = await (this.options.endpoint ?? sharedEndpoint).register({
      serverName: 'studio_room',
      tools: this.tools,
      binding: () => this.binding,
      currentTurnId: () => this.events.getActivePrompt()?.turnId ?? null,
      currentRequestOrigin: () => this.events.getActivePrompt()?.requestOrigin
    })
    this.mcpServers = [...acpAdditionalMcpServers(this.additionalMcp, this.mcpInitialize), spec]
  }

  /**
   * The model, thinking level and mode last set on this session, else the ones the binding names
   * and the unattended mode a tool session needs. Why: the ACP server forgets them when its
   * process restarts, so Antigravity came back on its defaults (Turbo off) after every restart.
   * Every Studio change goes through setSessionControl, so the remembered value is the latest.
   */
  async applySelection(
    beforeMutation?: () => void,
    selection: { model?: string | null; effort?: string | null } = this.boundBinding
  ): Promise<void> {
    const remembered = this.boundBinding.sessionId
      ? this.options.selections?.read(this.profile.agent, this.boundBinding.sessionId)
      : undefined
    const effortId = this.controls
      .read()
      .options.find((option) => option.category === 'thought_level')?.id
    for (const [id, saved, named] of [
      ['model', remembered?.model, selection.model],
      [effortId ?? 'thought_level', remembered?.effort, selection.effort],
      [
        this.profile.autoApproveMode?.modeOptionId ?? 'acpMode',
        remembered?.mode,
        this.tools ? this.profile.toolSessionMode : undefined
      ]
    ] as const) {
      const desired = (saved || named)?.trim()
      const option = this.controls.read().options.find((entry) => entry.id === id)
      if (
        !desired ||
        !option ||
        (option.kind.type === 'select' && option.kind.currentValue === desired)
      ) {
        continue
      }
      beforeMutation?.()
      // A remembered value the server no longer offers must not block the turn.
      await this.controls.set(id, desired).catch((error: unknown) => {
        if (!saved) {
          throw error
        }
      })
    }
  }

  async prompt(
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<{ turnId: string; aborted: boolean }> {
    await this.resume(this.tools, options?.beforeMutation)
    if (this.busy) {
      throw new Error('native_session_busy')
    }
    options?.beforeSend()
    const active = this.events.startPrompt(
      `${this.profile.agent}-acp:${randomUUID()}`,
      text,
      options?.requestOrigin
    )
    this.busy = true
    try {
      const result = await this.connection.request('session/prompt', {
        sessionId: this.runtimeSessionId,
        prompt: await compileAcpPromptBlocks(text, options?.attachments)
      })
      const stop = z.object({ stopReason: z.string() }).safeParse(result)
      if (!stop.success || !stop.data.stopReason.trim()) {
        throw new Error(`${this.profile.agent}_terminal_result_invalid`)
      }
      const refusal = acpPromptRefusalReason(result)
      if (refusal && !active.aborted) {
        this.events.finishPrompt(active, refusal, true)
        throw new AcpRequestError(refusal)
      }
      const errorReply =
        stop.data.stopReason === 'cancelled'
          ? null
          : acpErrorReplyFailure(active.assistantText, this.profile.label)
      if (errorReply && !active.aborted) {
        // The process may keep using the credential that failed; the next send starts a new one.
        this.quarantined = true
        throw errorReply
      }
      if (stop.data.stopReason === 'cancelled') {
        this.quarantined = true
        active.aborted = true
        this.events.interruptPrompt(active)
      } else if (!active.aborted) {
        this.events.finishPrompt(active)
      }
      return { turnId: active.turnId, aborted: active.aborted }
    } catch (error) {
      if (active.aborted) {
        await this.close()
        return { turnId: active.turnId, aborted: true }
      }
      // A process that lost the session's model fails every later turn; the next send reopens it.
      const failure = acpModelUnavailableFailure(error, this.profile.label)
      if (failure) {
        this.quarantined = true
      }
      const reported = failure ?? error
      this.events.finishPrompt(
        active,
        reported instanceof Error ? reported.message : String(reported)
      )
      throw reported
    } finally {
      this.controls.approvals.cancel()
      this.busy = false
    }
  }

  /** Writes into the running turn with the system's own steer command; see `steerCommand`. */
  async appendInput(
    text: string,
    input: { expectedTurnId?: string; expectedAttemptId?: string }
  ): Promise<boolean> {
    if (!this.profile.steerCommand) {
      return false
    }
    return this.slashSteer.steer(text, input, {
      active: this.events.getActivePrompt(),
      live: this.busy && !this.quarantined && !!this.runtimeSessionId,
      request: (prompt) =>
        this.connection.request('session/prompt', { sessionId: this.runtimeSessionId, prompt })
    })
  }

  async abort(): Promise<void> {
    this.controls.approvals.cancel()
    const active = this.events.getActivePrompt()
    this.quarantined = true
    this.respond({ method: 'session/cancel', params: { sessionId: this.runtimeSessionId } })
    if (active) {
      active.aborted = true
      this.events.interruptPrompt(active)
    }
    // A native cancel can leave its prompt pending; stop the owner before permitting recovery.
    await this.close()
  }
}
