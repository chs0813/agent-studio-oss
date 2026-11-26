import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionRequestOrigin } from '../../shared/native-session-request-origin'
import { AcpStreamActivity } from './acp-stream-activity'
import { AcpOpenToolCalls } from './acp-open-tool-calls'
import { AcpContinuationTurns, isAcpAgentWorkUpdate } from './acp-continuation-turn'
import type { AcpRunState } from './acp-continuation-turn'
import { cleanReplay, nativeMessage, sessionUpdateText } from './acp-session-update-text'
import { stripStudioPromptDecorations } from '../../shared/studio-prompt-decorations'
import { AcpAgentRounds, markRound } from './acp-agent-round'
import {
  parseAcpContextUsage,
  parseContextCompaction,
  type NativeChatContextCompaction,
  type NativeChatContextUsage
} from '../../shared/native-chat-context-usage'

export type AcpActivePrompt = {
  turnId: string
  requestOrigin?: NativeSessionRequestOrigin
  assistantText: string
  aborted: boolean
  /** Agent work after a Studio prompt settled; no Studio request owns it. */
  continuation?: true
  /** The continuation's first row, marked as the start of an agent round. */
  roundStartId?: string
}

/** Owns native ACP replay and live-turn projection independently from the transport. */
export class AcpSessionEventState {
  private activePrompt: AcpActivePrompt | null = null
  private readonly activity = new AcpStreamActivity()
  private readonly continuations: AcpContinuationTurns
  private readonly openCalls = new AcpOpenToolCalls()
  private replaying = false
  /** A Studio prompt ended since the last load, so stray text belongs to that closed turn. */
  private promptSettled = false
  private replayMessages: NativeChatMessage[] = []
  private readonly replayMessageIds = new WeakMap<NativeChatMessage, string>()
  private contextUsage: NativeChatContextUsage | undefined
  private contextCompaction: NativeChatContextCompaction | undefined
  private readonly rounds: AcpAgentRounds

  constructor(
    private readonly binding: NativeSessionBinding,
    private readonly emit: (event: NativeSessionEvent) => void,
    runState?: AcpRunState
  ) {
    this.continuations = new AcpContinuationTurns(undefined, undefined, undefined, runState)
    this.rounds = new AcpAgentRounds(binding.agent)
  }

  beginReplay(): void {
    this.activity.reset()
    this.openCalls.clear()
    this.replayMessages = []
    this.replaying = true
    this.promptSettled = false
  }

  finishReplay(): NativeChatMessage[] {
    this.replaying = false
    cleanReplay(this.replayMessages)
    return [...this.replayMessages]
  }

  replaySnapshot(): NativeChatMessage[] {
    return [...this.replayMessages]
  }

  startPrompt(
    turnId: string,
    prompt?: string,
    requestOrigin?: NativeSessionRequestOrigin
  ): AcpActivePrompt {
    if (this.activePrompt?.continuation) {
      this.finishPrompt(this.activePrompt)
    }
    this.continuations.promptStarted(turnId)
    this.activity.reset()
    const active = {
      turnId,
      assistantText: '',
      aborted: false,
      ...(requestOrigin ? { requestOrigin: { ...requestOrigin } } : {})
    }
    this.activePrompt = active
    // The agent does not echo a live prompt back, so the session's history records it here;
    // without it a reopened chat showed the reply with no question above it.
    const words = prompt ? stripStudioPromptDecorations(prompt).trim() : ''
    const question = words ? { ...nativeMessage(`${turnId}:user`, 'user', words), turnId } : null
    if (question) {
      // History rows carry no provider time; one stamped row would make the reader
      // sort the whole replay by id.
      this.replayMessages.push({ ...question, timestamp: null })
    }
    // The live chat needs the question too: until it lands, the sent bubble stays at the
    // bottom and the streamed reply renders above it.
    this.emit({
      binding: this.binding,
      ...(question ? { message: question } : {}),
      lifecycle: { state: 'working', turnId, timestamp: Date.now() }
    })
    return active
  }

  getActivePrompt(): AcpActivePrompt | null {
    return this.activePrompt
  }

  /** Agent work no Studio prompt owns: a continuation, or calls left running when one settled. */
  hasBackgroundWork(): boolean {
    return this.activePrompt ? this.activePrompt.continuation === true : this.openCalls.running()
  }

  getContext(): {
    contextUsage?: NativeChatContextUsage
    contextCompaction?: NativeChatContextCompaction
  } {
    return {
      ...(this.contextUsage ? { contextUsage: this.contextUsage } : {}),
      ...(this.contextCompaction ? { contextCompaction: this.contextCompaction } : {})
    }
  }

  interruptPrompt(active: AcpActivePrompt): void {
    if (this.activePrompt !== active) {
      return
    }
    this.activePrompt = null
    this.promptSettled = true
    this.continuations.promptSettled()
    this.openCalls.clear()
    this.emit({
      binding: this.binding,
      lifecycle: { state: 'interrupted', turnId: active.turnId, timestamp: Date.now() }
    })
  }

  finishPrompt(active: AcpActivePrompt, error?: string, terminalFailure?: true): void {
    if (this.activePrompt !== active) {
      return
    }
    this.activePrompt = null
    this.promptSettled = true
    this.rounds.settled(active.assistantText, error)
    this.continuations.promptSettled()
    if (!error && !active.continuation) {
      this.continuations.checkRunAfterSettle((turnId) => this.openContinuation(turnId))
    }
    this.emit({
      binding: this.binding,
      ...(error ? { error } : {}),
      ...(terminalFailure ? { terminalFailure } : {}),
      lifecycle: {
        state: error ? 'interrupted' : 'completed',
        turnId: active.turnId,
        timestamp: Date.now()
      }
    })
  }

  onSessionUpdate(params: Record<string, unknown> | undefined): void {
    const updatedAt = new Date().toISOString()
    const contextUsage = parseAcpContextUsage(params, updatedAt)
    const contextCompaction = parseContextCompaction(params, updatedAt)
    if (contextUsage || contextCompaction) {
      this.contextUsage = contextUsage ?? this.contextUsage
      this.contextCompaction = contextCompaction ?? this.contextCompaction
      this.emit({
        binding: this.binding,
        ...(contextUsage ? { contextUsage } : {}),
        ...(contextCompaction ? { contextCompaction } : {})
      })
    }
    if (!this.replaying) {
      this.openCalls.observe(params)
    }
    this.rounds.observe(params)
    this.continueSettledTurn(params)
    const active = this.activePrompt
    const segment = this.activity.segment
    const received = this.activity.receive(
      params,
      active?.turnId ?? `${this.binding.agent}-history`
    )
    const activity = received && active && !this.replaying ? markRound(active, received) : received
    if (activity) {
      if (this.replaying || !active) {
        // Replay carries no provider time; the load time would claim a "Worked for 0s" turn.
        activity.timestamp = null
      }
      const index = this.replayMessages.findIndex((row) => row.id === activity.id)
      if (index === -1) {
        this.replayMessages.push(activity)
      } else {
        this.replayMessages[index] = activity
      }
      if (active && !this.replaying) {
        if (segment !== this.activity.segment) {
          active.assistantText = ''
        }
        this.emit({
          binding: this.binding,
          message: activity,
          lifecycle: { state: 'working', turnId: active.turnId, timestamp: Date.now() }
        })
      }
      return
    }
    const update = sessionUpdateText(params)
    if (!update.role || !update.text) {
      return
    }
    const role = update.role
    if (this.replaying || (!active && !this.promptSettled)) {
      // Why: an agent can flush the tail of session/load after answering it; dropping that text
      // while keeping the turn's tools left a reopened chat with "Worked for 0s" and no answer.
      this.appendReplay({ ...update, role })
      if (!this.replaying && role === 'user') {
        cleanReplay(this.replayMessages)
      }
      return
    }
    if (!active || update.role !== 'assistant') {
      return
    }
    active.assistantText = update.replace ? update.text : `${active.assistantText}${update.text}`
    const message = markRound(active, {
      ...nativeMessage(
        `${active.turnId}:assistant${this.activity.segment ? `:${this.activity.segment}` : ''}`,
        'assistant',
        active.assistantText
      ),
      turnId: active.turnId
    })
    const index = this.replayMessages.findIndex((row) => row.id === message.id)
    if (index === -1) {
      this.replayMessages.push(message)
    } else {
      this.replayMessages[index] = message
    }
    this.emit({
      binding: this.binding,
      message,
      lifecycle: { state: 'working', turnId: active.turnId, timestamp: Date.now() }
    })
  }

  clear(): void {
    this.continuations.clear()
    this.openCalls.clear()
    this.activity.reset()
    this.activePrompt = null
    this.replaying = false
    this.promptSettled = false
    this.replayMessages = []
    this.contextUsage = undefined
    this.contextCompaction = undefined
  }

  private openContinuation(turnId: string): void {
    if (this.activePrompt || !this.promptSettled || this.replaying) {
      return
    }
    this.activity.reset()
    const active = { turnId, assistantText: '', aborted: false, continuation: true as const }
    this.activePrompt = active
    this.rounds.opened(this.binding.sessionId)
    this.emit({
      binding: this.binding,
      lifecycle: { state: 'working', turnId, timestamp: Date.now() }
    })
    this.continuations.touch(() => this.finishPrompt(active))
  }

  /** Agent work after the prompt settled runs as its own turn until the agent goes quiet. */
  private continueSettledTurn(params: Record<string, unknown> | undefined): void {
    if (this.replaying) {
      return
    }
    const turnId =
      !this.activePrompt && this.promptSettled ? this.continuations.openFor(params) : null
    if (turnId) {
      this.openContinuation(turnId)
    }
    const active = this.activePrompt
    if (active?.continuation && isAcpAgentWorkUpdate(params)) {
      this.continuations.touch(() => this.finishPrompt(active))
    }
  }

  private appendReplay(update: {
    text: string
    replace: boolean
    role: NativeChatMessage['role']
    messageId?: string
  }): void {
    const previous = this.replayMessages.at(-1)
    const previousId = previous ? this.replayMessageIds.get(previous) : undefined
    // Chunks continue one message only when they say so (same messageId). Without ids, a
    // user message replays whole, so consecutive user rows are separate prompts.
    const continues =
      previous?.role === update.role &&
      (update.messageId || previousId ? update.messageId === previousId : update.role !== 'user')
    if (previous && continues) {
      const text = previous.blocks
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('')
      previous.blocks = [
        { type: 'text', text: update.replace ? update.text : `${text}${update.text}` }
      ]
      return
    }
    const row = {
      ...nativeMessage(
        `${this.binding.agent}-history:${this.replayMessages.length}`,
        update.role,
        update.text
      ),
      timestamp: null
    }
    this.replayMessages.push(row)
    if (update.messageId) {
      this.replayMessageIds.set(row, update.messageId)
    }
  }
}
