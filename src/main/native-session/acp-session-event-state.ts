import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionRequestOrigin } from '../../shared/native-session-request-origin'
import { AcpStreamActivity } from './acp-stream-activity'
import { stripStudioPromptDecorations } from '../../shared/studio-prompt-decorations'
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
}

/** Owns native ACP replay and live-turn projection independently from the transport. */
export class AcpSessionEventState {
  private activePrompt: AcpActivePrompt | null = null
  private readonly activity = new AcpStreamActivity()
  private replaying = false
  /** A Studio prompt ended since the last load, so stray text belongs to that closed turn. */
  private promptSettled = false
  private replayMessages: NativeChatMessage[] = []
  private readonly replayMessageIds = new WeakMap<NativeChatMessage, string>()
  private contextUsage: NativeChatContextUsage | undefined
  private contextCompaction: NativeChatContextCompaction | undefined

  constructor(
    private readonly binding: NativeSessionBinding,
    private readonly emit: (event: NativeSessionEvent) => void
  ) {}

  beginReplay(): void {
    this.activity.reset()
    this.replayMessages = []
    this.replaying = true
    this.promptSettled = false
  }

  finishReplay(): NativeChatMessage[] {
    this.replaying = false
    this.cleanReplay()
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
    const active = this.activePrompt
    const segment = this.activity.segment
    const activity = this.activity.receive(
      params,
      active?.turnId ?? `${this.binding.agent}-history`
    )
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
        this.cleanReplay()
      }
      return
    }
    if (!active || update.role !== 'assistant') {
      return
    }
    active.assistantText = update.replace ? update.text : `${active.assistantText}${update.text}`
    const message = {
      ...nativeMessage(
        `${active.turnId}:assistant${this.activity.segment ? `:${this.activity.segment}` : ''}`,
        'assistant',
        active.assistantText
      ),
      turnId: active.turnId
    }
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
    this.activity.reset()
    this.activePrompt = null
    this.replaying = false
    this.promptSettled = false
    this.replayMessages = []
    this.contextUsage = undefined
    this.contextCompaction = undefined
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

  /** Replayed user rows show the user's words, not what Studio added for the Agent. */
  private cleanReplay(): void {
    for (const message of this.replayMessages) {
      if (message.role === 'user') {
        message.blocks = message.blocks.map((block) =>
          block.type === 'text'
            ? { ...block, text: stripStudioPromptDecorations(block.text) }
            : block
        )
      }
    }
  }
}

function nativeMessage(
  id: string,
  role: NativeChatMessage['role'],
  text: string
): NativeChatMessage {
  return {
    id,
    role,
    blocks: [{ type: 'text', text }],
    timestamp: Date.now(),
    source: 'hook'
  }
}

function sessionUpdateText(params: Record<string, unknown> | undefined): {
  text: string
  replace: boolean
  role: NativeChatMessage['role'] | null
  messageId?: string
} {
  const value = params?.update ?? params?.sessionUpdate
  const update = isAcpObject(value) ? value : params
  const kind = String(update?.sessionUpdate ?? update?.type ?? '')
  if (
    !['agent_message_chunk', 'agent_message', 'user_message_chunk', 'user_message'].includes(kind)
  ) {
    return { text: '', replace: false, role: null }
  }
  const content = update?.content ?? update?.message ?? update?.text
  const text = textFromValue(content)
  const role = kind.startsWith('user_') ? 'user' : 'assistant'
  const messageId = typeof update?.messageId === 'string' ? update.messageId : undefined
  return {
    text,
    replace: kind === 'agent_message' || kind === 'user_message',
    role,
    ...(messageId ? { messageId } : {})
  }
}

function textFromValue(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map(textFromValue).filter(Boolean).join('')
  }
  if (!isAcpObject(value)) {
    return ''
  }
  return textFromValue(value.text ?? value.content ?? value.value)
}

function isAcpObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}
