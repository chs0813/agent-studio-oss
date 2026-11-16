import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { vi, type Mock } from 'vitest'

type Frame = {
  id?: number | string
  method?: string
  params?: Record<string, unknown>
  result?: unknown
}

/** A byte-level app-server peer, not a replacement for provider acceptance. */
export class CodexToolProtocolPeer extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  writes: Frame[] = []
  currentTurns = new Map<string, string>()
  onRequest?: (frame: Frame) => boolean
  private sessions = 0
  private turns = 0
  private calls = 0
  stdin = Object.assign(new PassThrough(), {
    write: vi.fn((raw: string) => {
      const frame = JSON.parse(raw) as Frame
      this.writes.push(frame)
      if (!frame.method || frame.id === undefined || this.onRequest?.(frame)) {
        return true
      }
      let result: unknown = {}
      if (frame.method === 'thread/start') {
        result = { thread: { id: `thread-${++this.sessions}` } }
      }
      if (frame.method === 'turn/start') {
        const turnId = `turn-${++this.turns}`
        this.currentTurns.set(frame.params!.threadId as string, turnId)
        result = { turn: { id: turnId } }
      }
      queueMicrotask(() => this.emitFrame({ id: frame.id, result }))
      return true
    })
  })
  constructor() {
    super()
    this.stdin.once('finish', () => this.emit('exit', 0))
  }
  kill: Mock<() => void> = vi.fn(() => {
    this.emit('exit', 0)
    this.emit('close', 0)
  })

  emitFrame(frame: Frame): void {
    this.stdout.emit('data', `${JSON.stringify(frame)}\n`)
  }

  async call(
    threadId: string,
    tool: string,
    args: unknown,
    overrides: Record<string, unknown> = {}
  ) {
    const id = `server-call-${++this.calls}`
    this.emitFrame({
      id,
      method: 'item/tool/call',
      params: {
        threadId,
        turnId: this.currentTurns.get(threadId),
        callId: id,
        namespace: null,
        tool,
        arguments: args,
        ...overrides
      }
    })
    await vi.waitFor(() => {
      if (!this.writes.some((frame) => frame.id === id && !frame.method)) {
        throw new Error('tool response pending')
      }
    })
    return this.writes.find((frame) => frame.id === id && !frame.method)!.result as {
      success: boolean
      contentItems: { type: string; text: string }[]
    }
  }

  complete(threadId: string, text = 'done'): void {
    const turnId = this.currentTurns.get(threadId)!
    if (text) {
      this.emitFrame({
        method: 'item/agentMessage/delta',
        params: {
          threadId,
          turnId,
          itemId: `${turnId}-answer`,
          delta: text
        }
      })
    }
    this.emitFrame({
      method: 'turn/completed',
      params: { threadId, turn: { id: turnId, status: 'completed' } }
    })
  }
}
