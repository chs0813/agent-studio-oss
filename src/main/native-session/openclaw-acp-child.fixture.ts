import { EventEmitter } from 'node:events'
import { vi } from 'vitest'

export class OpenClawAcpTestChild extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  killed = false
  requests: { method: string; params: Record<string, unknown> }[] = []
  constructor(
    private readonly behavior: {
      emptySessionNew?: boolean
      missingOnResume?: boolean
      replayHistoryOnLoad?: boolean
      emitContextOnLoad?: boolean
      promptRunId?: string
      promptStopReason?: string
      deferPrompt?: boolean
      loadResult?: Record<string, unknown>
    } = {}
  ) {
    super()
  }
  stdin = {
    write: (value: string) => {
      const frame = JSON.parse(value) as {
        id: string
        method: string
        params: Record<string, unknown>
      }
      this.requests.push({ method: frame.method, params: frame.params })
      if (frame.method === 'session/prompt') {
        if (this.behavior.deferPrompt) {
          return true
        }
        queueMicrotask(() => {
          this.stdout.emit(
            'data',
            `${JSON.stringify({
              jsonrpc: '2.0',
              method: 'session/update',
              params: {
                ...(this.behavior.promptRunId ? { runId: this.behavior.promptRunId } : {}),
                sessionUpdate: 'agent_message_chunk',
                content: { type: 'text', text: '收到' }
              }
            })}\n`
          )
          this.stdout.emit(
            'data',
            `${JSON.stringify({
              jsonrpc: '2.0',
              id: frame.id,
              result: { stopReason: this.behavior.promptStopReason ?? 'end_turn' }
            })}\n`
          )
        })
        return true
      }
      if (frame.method === 'session/new') {
        const sessionId = this.behavior.emptySessionNew ? null : 'agent:main:created-1'
        queueMicrotask(() => {
          this.stdout.emit(
            'data',
            `${JSON.stringify({
              jsonrpc: '2.0',
              id: frame.id,
              result: sessionId ? { sessionId } : {}
            })}\n`
          )
        })
        return true
      }
      if (frame.method === 'session/load' && this.behavior.missingOnResume) {
        queueMicrotask(() => {
          this.stdout.emit(
            'data',
            `${JSON.stringify({
              jsonrpc: '2.0',
              id: frame.id,
              error: {
                code: -32603,
                message: 'Internal error',
                data: { details: `No session found: ${String(frame.params.sessionId)}` }
              }
            })}\n`
          )
        })
        return true
      }
      if (frame.method === 'session/load' && this.behavior.replayHistoryOnLoad) {
        queueMicrotask(() => {
          this.stdout.emit(
            'data',
            `${JSON.stringify({
              jsonrpc: '2.0',
              method: 'session/update',
              params: {
                update: {
                  sessionUpdate: 'user_message_chunk',
                  text: '历史问题'
                }
              }
            })}\n`
          )
          this.stdout.emit(
            'data',
            `${JSON.stringify({
              jsonrpc: '2.0',
              method: 'session/update',
              params: {
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  text: '历史回答'
                }
              }
            })}\n`
          )
          this.stdout.emit(
            'data',
            `${JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: {} })}\n`
          )
        })
        return true
      }
      if (frame.method === 'session/load' && this.behavior.emitContextOnLoad) {
        queueMicrotask(() => {
          this.stdout.emit(
            'data',
            `${JSON.stringify({
              jsonrpc: '2.0',
              method: 'session/update',
              params: { update: { sessionUpdate: 'usage_update', used: 37_348, size: 200_000 } }
            })}\n`
          )
          this.stdout.emit(
            'data',
            `${JSON.stringify({ jsonrpc: '2.0', id: frame.id, result: {} })}\n`
          )
        })
        return true
      }
      const result =
        frame.method === 'session/load' && this.behavior.loadResult ? this.behavior.loadResult : {}
      queueMicrotask(() => {
        this.stdout.emit('data', `${JSON.stringify({ jsonrpc: '2.0', id: frame.id, result })}\n`)
      })
      return true
    }
  }

  kill = vi.fn((signal?: NodeJS.Signals) => {
    this.killed = true
    if (signal) {
      this.emit('exit', null, signal)
      this.emit('close', null, signal)
    }
  })
}
