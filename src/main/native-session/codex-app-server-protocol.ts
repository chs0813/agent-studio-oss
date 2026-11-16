import type { NativeChatMessage } from '../../shared/native-chat-types'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import { codexFileChangeArtifactRefs } from './codex-file-change-artifacts'
import { codexMessageFileArtifactRefs } from './codex-message-file-artifacts'
import { codexStreamItem } from './codex-stream-items'
import type { NativeSessionSpawn } from './native-session-process'
import type { ManagedAgentRoleContext } from '../../shared/managed-agent-role-template-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { StudioMcpResolver } from '../../shared/studio-mcp'
import type { ManagedAgentModelSettings } from './claude-agent-session-settings'
import {
  parseCodexContextUsage,
  parseContextCompaction
} from '../../shared/native-chat-context-usage'

export type JsonRpcFrame = {
  id?: number | string
  method?: string
  params?: Record<string, unknown>
  result?: unknown
  error?: { message?: string }
}

export type CodexAppServerOptions = {
  resolveMcpServers?: StudioMcpResolver
  command?: string
  sandboxMode?: 'read-only'
  resolveSandboxMode?: (binding: NativeSessionBinding) => 'read-only' | undefined
  resolveTools?: (binding: NativeSessionBinding) => NativeSessionToolSet | undefined
  spawnProcess?: NativeSessionSpawn
  beforeTurnStart?: (binding: NativeSessionBinding) => void
  afterTurnAccepted?: (binding: NativeSessionBinding) => void
  resolveRoleContext?: (binding: NativeSessionBinding) => ManagedAgentRoleContext | null
  recordRoleContext?: (
    binding: NativeSessionBinding,
    context: ManagedAgentRoleContext | null,
    turnId: string
  ) => void
  /** Saved model and thinking level, the same store Claude uses. */
  agentModelSettings?: ManagedAgentModelSettings
}

export function codexTurnStartId(result: unknown): string | null {
  const turn =
    typeof result === 'object' && result !== null && 'turn' in result ? result.turn : null
  return typeof turn === 'object' && turn !== null && 'id' in turn && typeof turn.id === 'string'
    ? turn.id
    : null
}

export function codexTextMessage(id: string, text: string, turnId: string): NativeChatMessage {
  return {
    id,
    role: 'assistant',
    blocks: [{ type: 'text', text }],
    timestamp: Date.now(),
    source: 'hook',
    turnId
  }
}

export function codexNotificationEvent(
  frame: JsonRpcFrame,
  binding: NativeSessionBinding,
  activeTurnId: string | undefined,
  assistantText: Map<string, string>
): NativeSessionEvent | null {
  const params = frame.params!
  const threadId = binding.sessionId
  const updatedAt = new Date().toISOString()
  const contextUsage =
    frame.method === 'thread/tokenUsage/updated' ? parseCodexContextUsage(params, updatedAt) : null
  const contextCompaction = parseContextCompaction({ method: frame.method, params }, updatedAt)
  if (contextUsage || contextCompaction) {
    return {
      binding,
      ...(contextUsage ? { contextUsage } : {}),
      ...(contextCompaction ? { contextCompaction } : {})
    }
  }
  if (frame.method === 'item/completed') {
    const artifactRefs = [
      ...codexFileChangeArtifactRefs(binding, params.item),
      ...codexMessageFileArtifactRefs(binding, params.item)
    ]
    const turnId = typeof params.turnId === 'string' ? params.turnId : (activeTurnId ?? threadId)
    const message = codexStreamItem(frame.method, params, threadId, turnId, assistantText)
    if (message || artifactRefs.length) {
      return {
        binding,
        ...(message ? { message } : {}),
        ...(artifactRefs.length ? { artifactRefs } : {}),
        lifecycle: { state: 'working', turnId, timestamp: Date.now() }
      }
    }
    return null
  }
  if (frame.method?.startsWith('item/') && frame.method !== 'item/agentMessage/delta') {
    const turnId = typeof params.turnId === 'string' ? params.turnId : (activeTurnId ?? threadId)
    const message = codexStreamItem(frame.method, params, threadId, turnId, assistantText)
    return message
      ? { binding, message, lifecycle: { state: 'working', turnId, timestamp: Date.now() } }
      : null
  }
  if (frame.method === 'item/agentMessage/delta') {
    const itemId = typeof params.itemId === 'string' ? params.itemId : 'assistant'
    const turnKey = typeof params.turnId === 'string' ? params.turnId : ''
    const key = `${threadId}:${turnKey}:${itemId}`
    const delta = typeof params.delta === 'string' ? params.delta : ''
    const text = `${assistantText.get(key) ?? ''}${delta}`
    assistantText.set(key, text)
    const turnId = typeof params.turnId === 'string' ? params.turnId : itemId
    const phase = assistantText.get(`${key}:phase`)
    return {
      binding,
      message: {
        ...codexTextMessage(itemId, text, turnId),
        ...(phase === 'commentary' || phase === 'final_answer' ? { phase } : {})
      },
      lifecycle: { state: 'working', turnId, timestamp: Date.now() }
    }
  }
  if (frame.method === 'turn/completed') {
    const turn = params.turn as Record<string, unknown> | undefined
    const turnId = typeof turn?.id === 'string' ? turn.id : (activeTurnId ?? threadId)
    const status =
      turn?.status === 'interrupted' || turn?.status === 'failed' ? 'interrupted' : 'completed'
    const providerError = turn?.error
    const errorMessage =
      providerError && typeof providerError === 'object' && 'message' in providerError
        ? providerError.message
        : null
    return {
      binding,
      ...(turn?.status === 'failed' ||
      (status === 'interrupted' && turn?.error && typeof turn.error === 'object')
        ? {
            error:
              typeof errorMessage === 'string' && errorMessage.trim().length > 0
                ? errorMessage
                : 'Codex turn failed'
          }
        : {}),
      ...(turn?.status === 'failed' && typeof turn.id === 'string' && turn.id.length > 0
        ? { terminalFailure: true }
        : {}),
      lifecycle: { state: status, turnId, timestamp: Date.now() }
    }
  }
  return null
}
