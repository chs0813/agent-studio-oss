import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseHermesContextUsage } from '../../shared/native-chat-context-usage'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import { textFromPayload } from './hermes-history-messages'
import {
  hermesStreamActivity,
  publishHermesActivity,
  hermesAssistantMessage,
  publishHermesInterim,
  completeHermesStream,
  HERMES_STREAM_EVENTS
} from './hermes-stream-activity'
import type { HermesServerApprovals } from './hermes-server-approvals'
import { interruptActiveHermesTurns, interruptHermesTurn } from './hermes-turn-ownership'
import type { NativeSessionChildProcess } from './native-session-process'

export type JsonRpcFrame = {
  id?: number | string | null
  method?: string
  params?: { type?: string; session_id?: string; payload?: Record<string, unknown> }
  result?: unknown
  error?: { message?: string }
}

export type PendingRequest = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | null
}

export type GatewaySocket = {
  readyState: number
  send(data: string): void
  close(): void
  on(event: 'open' | 'message' | 'close' | 'error', listener: (...args: any[]) => void): void
  off(event: 'open' | 'message' | 'close' | 'error', listener: (...args: any[]) => void): void
}

export const READY_RE = /^HERMES_(?:BACKEND|DASHBOARD)_READY port=(\d+)/
export const SOCKET_OPEN = 1
export const DEFAULT_REQUEST_TIMEOUT_MS = 120_000
export const DEFAULT_PORT_TIMEOUT_MS = 90_000
export const HERMES_HISTORY_CACHE_TTL_MS = 15_000

export function resolveHermesCommand(explicit?: string): string {
  const candidates = [
    explicit,
    process.env.HERMES_STUDIO_HERMES_COMMAND,
    join(homedir(), '.local', 'bin', 'hermes'),
    join(homedir(), '.hermes', 'hermes-agent', 'venv', 'bin', 'hermes'),
    'hermes'
  ]
  return (
    candidates.find(
      (candidate) => candidate && (candidate === 'hermes' || existsSync(candidate))
    ) ?? 'hermes'
  )
}

export type HermesGatewayState = {
  serverApprovals?: HermesServerApprovals
  socket: GatewaySocket | null
  sessionYolo?: Map<string, boolean>
  pending: Map<number | string, PendingRequest>
  runtimeIds: Map<string, string>
  turnIds: Map<string, string>
  hasReceiptTurn: (sessionId?: string) => boolean
  acceptPersistedTurn?: (sessionId: string, runtimeId: string, payload: unknown) => void
  assistantText: Map<string, string>
  emit: (event: NativeSessionEvent) => void
  appendHistory: (binding: NativeSessionBinding, next: NativeChatMessage) => void
  requestTimeoutMs: number
}

export function request(
  state: HermesGatewayState,
  method: string,
  params: Record<string, unknown>,
  timeoutMs = state.requestTimeoutMs
): Promise<unknown> {
  const socket = state.socket
  if (!socket || socket.readyState !== SOCKET_OPEN) {
    return Promise.reject(new Error('Hermes gateway is not connected'))
  }
  const id = `${Date.now()}-${Math.random()}`
  return new Promise((resolve, reject) => {
    const pending: PendingRequest = { resolve, reject, timer: null }
    if (timeoutMs > 0) {
      pending.timer = setTimeout(() => {
        if (state.pending.delete(id)) {
          reject(new Error(`Hermes request timed out: ${method}`))
        }
      }, timeoutMs)
    }
    state.pending.set(id, pending)
    try {
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    } catch (error) {
      state.pending.delete(id)
      if (pending.timer) {
        clearTimeout(pending.timer)
      }
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

export function handleFrame(state: HermesGatewayState, raw: unknown): void {
  let frame: JsonRpcFrame
  try {
    frame = JSON.parse(Buffer.isBuffer(raw) ? raw.toString() : String(raw)) as JsonRpcFrame
  } catch {
    return
  }
  if (state.serverApprovals?.receive(frame, state.runtimeIds)) {
    return
  }
  if (frame.method && frame.id !== undefined && frame.id !== null) {
    const runtimeId = frame.params?.session_id
    const providerId = runtimeId
      ? [...state.runtimeIds].find(([, id]) => id === runtimeId)?.[0]
      : undefined
    if (frame.method === 'approval' && providerId) {
      state.emit({ binding: { agent: 'hermes', sessionId: providerId }, controlsChanged: true })
    } else {
      state.socket?.send(
        JSON.stringify({
          jsonrpc: '2.0',
          id: frame.id,
          error: { code: -32601, message: 'Unsupported client request' }
        })
      )
    }
    return
  }
  if (frame.id !== undefined && frame.id !== null) {
    const pending = state.pending.get(frame.id)
    if (!pending) {
      return
    }
    state.pending.delete(frame.id)
    if (pending.timer) {
      clearTimeout(pending.timer)
    }
    if (frame.error) {
      pending.reject(new Error(frame.error.message ?? 'Hermes RPC failed'))
    } else {
      pending.resolve(frame.result)
    }
    return
  }
  if (frame.method !== 'event' || !frame.params?.type) {
    return
  }
  if (
    frame.params.type === 'request.cancel' ||
    frame.params.type === 'approval.cancelled' ||
    frame.params.type === 'session.info'
  ) {
    const providerId = [...state.runtimeIds].find(([, id]) => id === frame.params?.session_id)?.[0]
    if (
      providerId &&
      frame.params.type === 'session.info' &&
      typeof frame.params.payload?.yolo === 'boolean'
    ) {
      state.sessionYolo?.set(providerId, frame.params.payload.yolo)
    }
    if (providerId) {
      state.emit({ binding: { agent: 'hermes', sessionId: providerId }, controlsChanged: true })
    }
  }
  // Untagged events belong only to a unique active turn, never a past session.
  if (!HERMES_STREAM_EVENTS.includes(frame.params.type)) {
    return
  }
  const explicitRuntimeId = frame.params.session_id as string | undefined
  const binding = explicitRuntimeId
    ? [...state.runtimeIds.entries()].find(([, value]) => value === explicitRuntimeId)?.[0]
    : state.turnIds.size === 1
      ? state.turnIds.keys().next().value
      : undefined
  if (
    !explicitRuntimeId &&
    (state.turnIds.size > 1 || (state.turnIds.size === 1 && state.hasReceiptTurn()))
  ) {
    interruptActiveHermesTurns(state, 'Hermes event did not identify its session')
    return
  }
  if (!binding) {
    return
  }
  const sessionBinding: NativeSessionBinding = { agent: 'hermes', sessionId: binding }
  const { type, payload } = frame.params
  const contextUsage = parseHermesContextUsage(payload, new Date().toISOString())
  if (frame.params.type === 'session.usage') {
    if (contextUsage) {
      state.emit({ binding: sessionBinding, contextUsage })
    }
    return
  }
  if (type === 'message.complete' && explicitRuntimeId && state.hasReceiptTurn(binding)) {
    state.acceptPersistedTurn?.(binding, explicitRuntimeId, payload)
  }
  const turnId = state.turnIds.get(binding)
  if (!turnId) {
    if (contextUsage) {
      state.emit({ binding: sessionBinding, contextUsage })
    }
    return
  }
  const activity = hermesStreamActivity(frame.params.type, payload, turnId, state.assistantText)
  if (activity) {
    publishHermesActivity(state, sessionBinding, activity, turnId)
    return
  }
  if (frame.params.type === 'message.delta') {
    const next = `${state.assistantText.get(binding) ?? ''}${textFromPayload(payload)}`
    state.assistantText.set(binding, next)
    const assistant = hermesAssistantMessage(state, turnId, next)
    state.appendHistory(sessionBinding, assistant)
    state.emit({
      binding: sessionBinding,
      message: assistant,
      lifecycle: { state: 'working', turnId, timestamp: Date.now() }
    })
  } else if (frame.params.type === 'message.interim') {
    publishHermesInterim(state, sessionBinding, turnId, textFromPayload(payload))
  } else if (frame.params.type === 'message.complete') {
    completeHermesStream(state, sessionBinding, turnId, payload, contextUsage ?? undefined)
  } else if (frame.params.type === 'error') {
    interruptHermesTurn(
      state,
      binding,
      turnId,
      textFromPayload(payload) || 'Hermes reported an error'
    )
  }
}

export function rejectPending(state: HermesGatewayState, error: Error): void {
  interruptActiveHermesTurns(state, error.message)
  for (const [id, pending] of state.pending) {
    if (pending.timer) {
      clearTimeout(pending.timer)
    }
    pending.reject(error)
    state.pending.delete(id)
  }
}

export function waitForHermesPort(
  child: NativeSessionChildProcess,
  timeoutMs: number
): Promise<number> {
  return new Promise((resolve, reject) => {
    let buffer = ''
    const timer = setTimeout(
      () => cleanup(new Error('Timed out waiting for Hermes Gateway')),
      timeoutMs
    )
    const cleanup = (error?: Error) => {
      clearTimeout(timer)
      child.stdout.off('data', onData)
      child.off('exit', onExit)
      child.off('error', onError)
      if (error) {
        reject(error)
      }
    }
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString()
      for (;;) {
        const newline = buffer.indexOf('\n')
        if (newline === -1) {
          return
        }
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        const match = READY_RE.exec(line)
        if (match) {
          cleanup()
          resolve(Number(match[1]))
          return
        }
      }
    }
    const onExit = (code: number | null, signal: string | null) =>
      cleanup(new Error(`Hermes exited before ready (${signal ?? code})`))
    const onError = (error: Error) => cleanup(error)
    child.stdout.on('data', onData)
    child.once('exit', onExit)
    child.once('error', onError)
  })
}

export {
  appendCachedHistory,
  historyMessages,
  message,
  textFromPayload
} from './hermes-history-messages'

export type { HermesHistoryCacheEntry } from './hermes-history-messages'
