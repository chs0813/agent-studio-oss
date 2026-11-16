import { z } from 'zod'

const frameSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  result: z.unknown().optional(),
  error: z
    .object({
      message: z.string().optional(),
      code: z.union([z.string(), z.number()]).optional(),
      data: z.unknown().optional()
    })
    .optional()
})

/**
 * The agent answered the request with an error. Unlike a timeout or a lost process, the
 * outcome is known: for a prompt, the turn ended and failed.
 */
export class AcpRequestError extends Error {
  readonly name = 'AcpRequestError'
}

export type AcpJsonRpcFrame = z.infer<typeof frameSchema>

type PendingRequest = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | null
}

/** Native process ownership stays with each adapter; only ACP wire correlation is shared. */
export class AcpJsonRpcConnection {
  private readonly pending = new Map<string, PendingRequest>()
  private buffer = ''
  private nextId = 0

  constructor(
    private readonly options: {
      provider: string
      timeoutMs?: number
      write: (chunk: string) => void
      onServerRequest: (frame: AcpJsonRpcFrame) => void
      onNotification: (frame: AcpJsonRpcFrame) => void
    }
  ) {}

  request(method: string, params: Record<string, unknown>): Promise<unknown> {
    const id = `agent-studio-${this.options.provider.toLowerCase()}-${++this.nextId}`
    return new Promise((resolve, reject) => {
      const timeoutMs = method === 'session/prompt' ? 0 : (this.options.timeoutMs ?? 1_800_000)
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              if (this.pending.delete(id)) {
                reject(new Error(`${this.options.provider} ACP request timed out: ${method}`))
              }
            }, timeoutMs)
          : null
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.options.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      } catch (error) {
        this.pending.delete(id)
        if (timer) {
          clearTimeout(timer)
        }
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  receive(chunk: string): void {
    this.buffer += chunk
    for (;;) {
      const newline = this.buffer.indexOf('\n')
      if (newline === -1) {
        return
      }
      const raw = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        continue
      }
      const checked = frameSchema.safeParse(parsed)
      if (!checked.success) {
        continue
      }
      const frame = checked.data
      if (frame.id !== undefined) {
        const pending = this.pending.get(String(frame.id))
        if (pending) {
          this.pending.delete(String(frame.id))
          if (pending.timer) {
            clearTimeout(pending.timer)
          }
          if (frame.error) {
            pending.reject(new AcpRequestError(this.errorMessage(frame.error)))
          } else {
            pending.resolve(frame.result)
          }
        } else if (frame.method) {
          this.options.onServerRequest(frame)
        }
      } else if (frame.method) {
        this.options.onNotification(frame)
      }
    }
  }

  rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      if (pending.timer) {
        clearTimeout(pending.timer)
      }
      pending.reject(error)
    }
    this.pending.clear()
  }

  private errorMessage(error: NonNullable<AcpJsonRpcFrame['error']>): string {
    const message = error.message?.trim() || `${this.options.provider} ACP request failed`
    const data = z.object({ details: z.string() }).safeParse(error.data)
    const details = data.success ? data.data.details.trim() : ''
    return details && details !== message ? `${message}: ${details}` : message
  }
}
