import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import {
  message,
  providerTurnIdFromSessionUpdate,
  type ActivePrompt,
  sessionUpdateText,
  type OpenClawAcpEventEmitter
} from './openclaw-acp-support'
import { OpenClawAcpHistoryReplay } from './openclaw-acp-history'
import { AcpStreamActivity } from './acp-stream-activity'
import { AcpContinuationTurns, isAcpAgentWorkUpdate } from './acp-continuation-turn'
import { AcpAgentRounds, markRound } from './acp-agent-round'
import {
  parseAcpContextUsage,
  parseContextCompaction,
  type NativeChatContextCompaction,
  type NativeChatContextUsage
} from '../../shared/native-chat-context-usage'

/** Owns ACP replay/live-turn state independently from the stdio bridge. */
export class OpenClawAcpEventState {
  private activePrompt: ActivePrompt | null = null
  private readonly activity = new AcpStreamActivity()
  private readonly continuations = new AcpContinuationTurns()
  private promptSettled = false
  private readonly historyReplay: OpenClawAcpHistoryReplay
  private contextUsage: NativeChatContextUsage | undefined
  private contextCompaction: NativeChatContextCompaction | undefined
  private readonly rounds: AcpAgentRounds

  constructor(
    private readonly binding: NativeSessionBinding,
    private readonly emit: OpenClawAcpEventEmitter
  ) {
    this.historyReplay = new OpenClawAcpHistoryReplay(binding.sessionId)
    this.rounds = new AcpAgentRounds(binding.agent)
  }

  beginHistoryReplay(): void {
    this.activity.reset()
    this.historyReplay.begin()
  }

  finishHistoryReplay() {
    return this.historyReplay.finish()
  }

  startPrompt(binding: NativeSessionBinding, turnId: string, text?: string): ActivePrompt {
    if (this.activePrompt?.continuation) {
      this.finishPrompt(this.activePrompt)
    }
    this.continuations.promptStarted(turnId)
    this.activity.reset()
    const active = { binding, turnId, assistantText: '', aborted: false }
    this.activePrompt = active
    this.emit({
      binding,
      ...(text ? { message: message(`${turnId}:user`, 'user', text) } : {}),
      lifecycle: { state: 'working', turnId, timestamp: Date.now() }
    })
    return active
  }

  getActivePrompt(): ActivePrompt | null {
    return this.activePrompt
  }

  /** The Studio prompt running now; a continuation turn does not hold the session. */
  getStudioPrompt(): ActivePrompt | null {
    return this.activePrompt?.continuation ? null : this.activePrompt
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

  getProviderTurnId(active: ActivePrompt): string | null {
    return active.providerTurnId ?? null
  }

  interruptPrompt(active: ActivePrompt): void {
    if (this.activePrompt !== active) {
      return
    }
    this.activePrompt = null
    this.settle()
    this.emit({
      binding: active.binding,
      lifecycle: { state: 'interrupted', turnId: active.turnId, timestamp: Date.now() }
    })
  }

  finishPrompt(active: ActivePrompt, error?: string, terminalFailure?: true): void {
    if (this.activePrompt !== active) {
      return
    }
    this.activePrompt = null
    this.rounds.settled(active.assistantText, error)
    this.settle()
    this.emit({
      binding: active.binding,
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
    this.continueSettledTurn(params)
    const active = this.activePrompt
    const providerTurnId = providerTurnIdFromSessionUpdate(params)
    if (active && providerTurnId) {
      if (!active.providerTurnId) {
        active.providerTurnId = providerTurnId
        active.turnId = providerTurnId
      } else if (active.providerTurnId !== providerTurnId) {
        // Keep the first provider run as the owner. A later run cannot close
        // this prompt and will be filtered by the Room turn gate.
        return
      }
    }
    const segment = this.activity.segment
    const activity = this.activity.receive(
      params,
      active?.turnId ?? `openclaw-history:${this.binding.sessionId}`
    )
    if (activity) {
      if (this.historyReplay.isReplaying()) {
        this.historyReplay.appendActivity(activity)
      } else if (active) {
        if (segment !== this.activity.segment) {
          active.assistantText = ''
        }
        this.emit({
          binding: active.binding,
          message: markRound(active, activity),
          lifecycle: { state: 'working', turnId: active.turnId, timestamp: Date.now() }
        })
      }
      return
    }
    const update = sessionUpdateText(params)
    if (!update.text || !update.role) {
      return
    }
    if (this.historyReplay.isReplaying()) {
      this.historyReplay.append(update.role, update.text, update.replace)
      return
    }
    if (!active || update.role !== 'assistant') {
      return
    }
    const next = update.replace ? update.text : `${active.assistantText}${update.text}`
    active.assistantText = next
    this.emit({
      binding: active.binding,
      message: markRound(
        active,
        message(
          `${active.turnId}:assistant${this.activity.segment ? `:${this.activity.segment}` : ''}`,
          'assistant',
          next
        )
      ),
      lifecycle: { state: 'working', turnId: active.turnId, timestamp: Date.now() }
    })
  }

  clear(): void {
    this.continuations.clear()
    this.promptSettled = false
    this.activity.reset()
    this.activePrompt = null
    this.historyReplay.clear()
    this.contextUsage = undefined
    this.contextCompaction = undefined
  }

  private settle(): void {
    this.promptSettled = true
    this.continuations.promptSettled()
  }

  /** Agent work after the prompt settled runs as its own turn until the agent goes quiet. */
  private continueSettledTurn(params: Record<string, unknown> | undefined): void {
    if (this.historyReplay.isReplaying()) {
      return
    }
    const turnId =
      !this.activePrompt && this.promptSettled ? this.continuations.openFor(params) : null
    if (turnId) {
      // A Gateway run id names the turn from the start, so its id never changes mid-turn.
      const providerTurnId = providerTurnIdFromSessionUpdate(params)
      this.activity.reset()
      this.activePrompt = {
        binding: this.binding,
        turnId: providerTurnId ?? turnId,
        ...(providerTurnId ? { providerTurnId } : {}),
        assistantText: '',
        aborted: false,
        continuation: true
      }
      // OpenClaw history is read by the binding's session key, not the bridge's ACP id.
      this.rounds.opened(
        typeof params?.sessionId === 'string' ? params.sessionId : '',
        this.binding.sessionId
      )
      this.emit({
        binding: this.binding,
        lifecycle: { state: 'working', turnId: this.activePrompt.turnId, timestamp: Date.now() }
      })
    }
    const active = this.activePrompt
    if (active?.continuation && isAcpAgentWorkUpdate(params)) {
      this.continuations.touch(() => this.finishPrompt(active))
    }
  }
}
