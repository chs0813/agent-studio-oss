import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionChildProcess } from './native-session-process'

const responseSchema = z.object({
  type: z.literal('control_response'),
  response: z.object({
    request_id: z.string(),
    subtype: z.enum(['success', 'error']),
    error: z.string().optional()
  })
})

/** Uses the existing Claude stdio control protocol, including its acknowledgement. */
export class ClaudeNativeModeControl {
  private readonly pending = new Map<
    string,
    { sessionId: string; resolve: () => void; reject: (error: Error) => void }
  >()

  set(
    binding: NativeSessionBinding,
    child: Pick<NativeSessionChildProcess, 'stdin'>,
    mode: string
  ): Promise<void> {
    const requestId = randomUUID()
    return new Promise<void>((resolve, reject) => {
      if (!child.stdin.writable || child.stdin.destroyed) {
        reject(new Error('native_permission_owner_unavailable'))
        return
      }
      this.pending.set(requestId, { sessionId: binding.sessionId, resolve, reject })
      child.stdin.write(
        `${JSON.stringify({ type: 'control_request', request_id: requestId, request: { subtype: 'set_permission_mode', mode } })}\n`,
        (error) => {
          if (!error) {
            return
          }
          this.pending.delete(requestId)
          reject(error)
        }
      )
    })
  }

  frame(binding: NativeSessionBinding, raw: unknown): void {
    const parsed = responseSchema.safeParse(raw)
    if (!parsed.success) {
      return
    }
    const response = parsed.data.response
    const pending = this.pending.get(response.request_id)
    if (!pending || pending.sessionId !== binding.sessionId) {
      return
    }
    this.pending.delete(response.request_id)
    if (response.subtype === 'error') {
      pending.reject(new Error(response.error ?? 'native_permission_mode_rejected'))
    } else {
      pending.resolve()
    }
  }

  cancel(sessionId?: string): void {
    for (const [id, pending] of this.pending) {
      if (sessionId && pending.sessionId !== sessionId) {
        continue
      }
      this.pending.delete(id)
      pending.reject(new Error('native_permission_owner_unavailable'))
    }
  }
}
