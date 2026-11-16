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
  private readonly historyReplay: OpenClawAcpHistoryReplay
  private contextUsage: NativeChatContextUsage | undefined
  private contextCompaction: NativeChatContextCompaction | undefined

  constructor(
    private readonly binding: NativeSessionBinding,
    private readonly emit: OpenClawAcpEventEmitter
  ) {
    this.historyReplay = new OpenClawAcpHistoryReplay(binding.sessionId)
  }

  beginHistoryReplay(): void {
    this.activity.reset()
    this.historyReplay.begin()
  }

  finishHistoryReplay() {
    return this.historyReplay.finish()
  }

  startPrompt(binding: NativeSessionBinding, turnId: string, text?: string): ActivePrompt {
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
          message: activity,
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
      message: message(
        `${active.turnId}:assistant${this.activity.segment ? `:${this.activity.segment}` : ''}`,
        'assistant',
        next
      ),
      lifecycle: { state: 'working', turnId: active.turnId, timestamp: Date.now() }
    })
  }

  clear(): void {
    this.activity.reset()
    this.activePrompt = null
    this.historyReplay.clear()
    this.contextUsage = undefined
    this.contextCompaction = undefined
  }
}
