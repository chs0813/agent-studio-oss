import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { vi } from 'vitest'
export class FakeChild extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  killed = false
  readonly writes: Record<string, unknown>[] = []

  constructor(
    private readonly resumeError?: string | (() => string | undefined),
    private readonly threadCwd?: string,
    private readonly turnTerminal?: {
      status: 'completed' | 'failed' | 'interrupted'
      error?: string
    }
  ) {
    super()
    this.stdin.once('finish', () => this.emit('exit', 0))
  }

  stdin = Object.assign(new PassThrough(), {
    write: vi.fn((raw: string) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: This byte peer decodes only JSON-RPC frames emitted by the tested adapter.
      const frame = JSON.parse(raw) as {
        id?: number
        method?: string
        params?: Record<string, unknown>
      }
      this.writes.push(frame)
      if (frame.id === undefined) {
        return true
      }
      const resumeError =
        frame.method === 'thread/resume'
          ? typeof this.resumeError === 'function'
            ? this.resumeError()
            : this.resumeError
          : undefined
      if (resumeError) {
        queueMicrotask(() =>
          this.stdout.emit(
            'data',
            `${JSON.stringify({ jsonrpc: '2.0', id: frame.id, error: { message: resumeError } })}\n`
          )
        )
        return true
      }
      const result =
        frame.method === 'config/read'
          ? { config: { mcp_servers: {} }, layers: [] }
          : frame.method === 'model/list'
            ? {
                data: [
                  { id: 'gpt-6-luna', model: 'gpt-6-luna', displayName: 'Luna', isDefault: true }
                ]
              }
            : frame.method === 'turn/start'
              ? { turn: { id: 'turn-1' } }
              : frame.method === 'thread/start'
                ? { thread: { id: 'thread-created' } }
                : frame.method === 'thread/resume'
                  ? {
                      thread: { id: 'thread-1', ...(this.threadCwd ? { cwd: this.threadCwd } : {}) }
                    }
                  : frame.method === 'turn/interrupt'
                    ? { turn: { id: 'turn-1', status: 'interrupted' } }
                    : {}
      queueMicrotask(() => {
        const response = `${JSON.stringify({ jsonrpc: '2.0', id: frame.id, result })}\n`
        const terminal =
          frame.method === 'turn/start' && this.turnTerminal
            ? `${JSON.stringify({
                jsonrpc: '2.0',
                method: 'turn/completed',
                params: {
                  threadId: 'thread-1',
                  turn: {
                    id: 'turn-1',
                    status: this.turnTerminal.status,
                    ...(this.turnTerminal.error
                      ? { error: { message: this.turnTerminal.error } }
                      : {})
                  }
                }
              })}\n`
            : ''
        this.stdout.emit('data', `${response}${terminal}`)
      })
      return true
    })
  })

  kill = vi.fn(() => {
    this.killed = true
    this.emit('exit', 0)
    return true
  })
}
