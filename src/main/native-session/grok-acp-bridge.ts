import { watchBackgroundWork } from './native-session-background-registry'
import { AcpRequestError } from './acp-json-rpc-connection'
import { randomUUID } from 'node:crypto'
import { acpPromptRefusalReason } from './acp-prompt-refusal'
import { acpModelUnavailableFailure } from './acp-model-unavailable'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type {
  NativeSessionBinding,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { AcpSessionEventState } from './acp-session-event-state'
import { grokAcpBindingsMatch } from './grok-acp-support'
import { GrokAcpTransport } from './grok-acp-transport'
import { compileAcpPromptBlocks } from './native-session-attachment-codec'
import { acpAdditionalMcpServers } from './native-mcp-session-config'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
import { closeNativeSessionProcess } from './native-session-process'
import { normalizeGrokUserQueryBlock } from '../native-chat/transcript-line-decoders-grok'
import { normalizeGrokSessionModel } from './grok-session-cwd'

export type GrokAcpPromptResult = { turnId: string; aborted: boolean }

export class GrokAcpBridge extends GrokAcpTransport {
  executionState: 'live' | 'exited' | 'unverifiable' = 'unverifiable'

  private selectedMcp: StudioMcpResolvedServer[] = []
  private closing: Promise<void> | null = null

  constructor(...args: ConstructorParameters<typeof GrokAcpTransport>) {
    super(...args)
    watchBackgroundWork(this, () => this.binding)
  }

  servesMcp(values: StudioMcpResolvedServer[]): boolean {
    return JSON.stringify(values) === JSON.stringify(this.selectedMcp)
  }
  configureMcp(values: StudioMcpResolvedServer[]): void {
    if (this.child || this.resumed || this.promptInFlight) {
      throw new Error('native_session_busy')
    }
    this.selectedMcp = values
  }
  accepts(binding: NativeSessionBinding, tools: NativeSessionToolSet | undefined): boolean {
    return (
      (tools ? Boolean(this.mcp?.serves(tools)) : !this.mcp) &&
      grokAcpBindingsMatch(this.binding, binding)
    )
  }

  /**
   * Reading the pickers needs only the same session and selection, not the same folder or Agent.
   * Why: two views of one session with different bindings each reopened it for the other.
   */
  answersControlsRead(binding: NativeSessionBinding): boolean {
    const { cwd, managedAgentId, agentInstanceId } = this.binding
    return grokAcpBindingsMatch(this.binding, { ...binding, cwd, managedAgentId, agentInstanceId })
  }

  async resume(
    beforeMutation?: () => void
  ): Promise<{ runtimeSessionId: string; messages: NativeChatMessage[] }> {
    if (!this.binding.sessionId.trim()) {
      throw new Error('Grok ACP resume requires a provider session id')
    }
    await this.ensureProcess()
    await this.ensureInitialized()
    this.additionalMcp = acpAdditionalMcpServers(this.selectedMcp, this.mcpInitialize)
    let messages: NativeChatMessage[] = this.eventState.replaySnapshot()
    if (!this.resumed) {
      if (this.selectedMcp.length) {
        beforeMutation?.()
      }
      this.eventState.beginReplay()
      try {
        this.controls.remember(
          await this.request('session/load', this.sessionSetupParams(this.binding.sessionId))
        )
      } finally {
        messages = this.eventState.finishReplay()
      }
      this.acpSessionId = this.binding.sessionId
      if (this.options.sessionModel) {
        await this.controls.set('model', this.options.sessionModel)
      }
      this.resumed = true
    }
    return {
      runtimeSessionId: this.binding.sessionId,
      messages: this.normalizeHistory(messages)
    }
  }

  readHistorySnapshot(
    binding: NativeSessionBinding,
    tools: NativeSessionToolSet | undefined,
    limit: number
  ): NativeChatMessage[] | null {
    const requested = {
      ...binding,
      model: normalizeGrokSessionModel(binding.model) ?? this.binding.model
    }
    if (!this.child || !this.resumed || this.quarantined || !this.accepts(requested, tools)) {
      return null
    }
    const count = Math.max(0, limit)
    return count === 0 ? [] : this.normalizeHistory(this.eventState.replaySnapshot().slice(-count))
  }

  private normalizeHistory(messages: NativeChatMessage[]): NativeChatMessage[] {
    return messages.map((message) =>
      message.role === 'user'
        ? { ...message, blocks: message.blocks.flatMap(normalizeGrokUserQueryBlock) }
        : message
    )
  }

  async create(): Promise<{ runtimeSessionId: string }> {
    await this.ensureProcess()
    await this.ensureInitialized()
    this.additionalMcp = acpAdditionalMcpServers(this.selectedMcp, this.mcpInitialize)
    const result = (await this.request('session/new', this.sessionSetupParams())) as {
      sessionId?: unknown
    } | null
    const sessionId = typeof result?.sessionId === 'string' ? result.sessionId.trim() : ''
    if (!sessionId) {
      throw new Error('Grok session/new returned no session id')
    }
    this.acpSessionId = sessionId
    this.resumed = true
    return { runtimeSessionId: sessionId }
  }

  async prompt(text: string, options?: NativeSessionSendOptions): Promise<GrokAcpPromptResult> {
    await this.resume(options?.beforeMutation)
    if (this.quarantined) {
      throw new Error('Grok ACP bridge is quarantined after an interrupted turn')
    }
    if (this.promptInFlight) {
      throw new Error('Grok session is already processing a turn')
    }
    options?.beforeSend()
    const active = this.eventState.startPrompt(`grok-acp:${randomUUID()}`, text)
    this.promptInFlight = true
    this.executionState = 'live'
    this.mcp?.begin(active.turnId, options?.requestOrigin)
    try {
      const result = await this.request('session/prompt', {
        sessionId: this.liveSessionId(),
        prompt: await compileAcpPromptBlocks(text, options?.attachments)
      })
      if (
        result &&
        typeof result === 'object' &&
        'stopReason' in result &&
        result.stopReason === 'cancelled'
      ) {
        active.aborted = true
        this.eventState.interruptPrompt(active)
      }
      this.executionState = 'exited'
      const refusal = acpPromptRefusalReason(result)
      if (refusal && !active.aborted) {
        this.eventState.finishPrompt(active, refusal, true)
        throw new AcpRequestError(refusal)
      }
      if (!active.aborted) {
        this.eventState.finishPrompt(active)
      }
      return { turnId: active.turnId, aborted: active.aborted }
    } catch (error) {
      if (this.executionState !== 'exited') {
        this.executionState = 'unverifiable'
      }
      // A process that lost the session's model fails every later turn; the next send reopens it.
      const failure = acpModelUnavailableFailure(error, 'Grok')
      if (failure) {
        this.quarantined = true
      }
      const reported = failure ?? error
      if (!active.aborted) {
        const message = reported instanceof Error ? reported.message : String(reported)
        this.eventState.finishPrompt(active, message)
      }
      throw reported
    } finally {
      this.controls.approvals.cancel()
      this.promptInFlight = false
      this.mcp?.end(active.turnId)
    }
  }

  async abort(): Promise<void> {
    this.controls.approvals.cancel()
    const active = this.eventState.getActivePrompt()
    if (!active) {
      if (this.promptInFlight) {
        this.quarantined = true
      }
      return
    }
    this.quarantined = true
    active.aborted = true
    try {
      this.respond({
        jsonrpc: '2.0',
        method: 'session/cancel',
        params: { sessionId: this.liveSessionId() }
      })
    } finally {
      this.eventState.interruptPrompt(active)
      this.mcp?.end(active.turnId)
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
    this.mcp?.end()
    this.rejectPending(new Error('Grok ACP bridge closed'))
    if (this.child) {
      await closeNativeSessionProcess(this.child, 'grok_process_exit_unverifiable')
    }
    this.child = null
    this.eventState.clear()
    this.initialized = false
    this.resumed = false
    this.acpSessionId = null
  }

  isBusy(): boolean {
    return this.promptInFlight
  }

  /** The agent still works after its turn (a background command); closing would cancel it. */
  hasBackgroundWork(): boolean {
    return !this.promptInFlight && !this.quarantined && this.eventState.hasBackgroundWork()
  }

  isQuarantined(): boolean {
    return this.quarantined
  }

  getContext(): ReturnType<AcpSessionEventState['getContext']> {
    return this.eventState.getContext()
  }
}
