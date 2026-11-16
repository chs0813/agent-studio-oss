import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionApproval } from '../../shared/native-session-controls'

const request = z.object({
  id: z.union([z.string(), z.number()]),
  method: z.literal('approval'),
  params: z.object({
    session_id: z.string(),
    request_id: z.string(),
    choices: z.array(z.string()),
    description: z.string().optional(),
    command: z.string().optional()
  })
})
type Request = z.infer<typeof request>

/** Hermes' current peer protocol correlates human answers to server-minted request IDs. */
export class HermesServerApprovals {
  private readonly open = new Map<string, { providerId: string; request: Request }>()
  constructor(
    private readonly send: (frame: object) => void,
    private readonly changed: (binding: NativeSessionBinding, awaitingApproval: boolean) => void
  ) {}

  receive(frame: unknown, runtimeIds: ReadonlyMap<string, string>): boolean {
    const parsed = request.safeParse(frame)
    if (parsed.success) {
      const providerId = [...runtimeIds].find(([, id]) => id === parsed.data.params.session_id)?.[0]
      if (!providerId) {
        this.send({
          jsonrpc: '2.0',
          id: parsed.data.id,
          error: { code: -32601, message: 'No attached Studio session can answer this request' }
        })
        return true
      }
      this.open.set(parsed.data.params.request_id, { providerId, request: parsed.data })
      this.changed({ agent: 'hermes', sessionId: providerId }, true)
      return true
    }
    if (!frame || typeof frame !== 'object' || !('method' in frame)) {
      return false
    }
    if ('id' in frame && (typeof frame.id === 'string' || typeof frame.id === 'number')) {
      this.send({
        jsonrpc: '2.0',
        id: frame.id,
        error: { code: -32601, message: 'This native client request is not supported in Studio' }
      })
      return true
    }
    if (
      frame.method === 'event' &&
      'params' in frame &&
      frame.params &&
      typeof frame.params === 'object' &&
      'type' in frame.params &&
      frame.params.type === 'request.cancel' &&
      'payload' in frame.params &&
      frame.params.payload &&
      typeof frame.params.payload === 'object' &&
      'id' in frame.params.payload
    ) {
      const wireId = frame.params.payload.id
      for (const [id, entry] of this.open) {
        if (entry.request.id === wireId) {
          this.open.delete(id)
          const binding = { agent: 'hermes', sessionId: entry.providerId } as const
          this.changed(binding, this.list(binding).length > 0)
        }
      }
    }
    return false
  }

  respond(binding: NativeSessionBinding, requestId: string, choice: string): boolean {
    const entry = this.open.get(requestId)
    if (!entry) {
      return false
    }
    if (
      binding.agent !== 'hermes' ||
      entry.providerId !== binding.sessionId ||
      !entry.request.params.choices.includes(choice)
    ) {
      throw new Error('native_approval_request_unavailable')
    }
    this.send({ jsonrpc: '2.0', id: entry.request.id, result: { choice } })
    this.open.delete(requestId)
    this.changed(binding, this.list(binding).length > 0)
    return true
  }

  list(binding: NativeSessionBinding): NativeSessionApproval[] {
    return [...this.open].flatMap(([id, entry]) =>
      entry.providerId === binding.sessionId && binding.agent === 'hermes'
        ? [
            {
              id,
              title: entry.request.params.description || 'Approve command',
              detail: entry.request.params.command,
              options: entry.request.params.choices.map((choice) => ({ id: choice, label: choice }))
            }
          ]
        : []
    )
  }

  clear(): void {
    const sessions = new Set([...this.open.values()].map((entry) => entry.providerId))
    this.open.clear()
    for (const sessionId of sessions) {
      this.changed({ agent: 'hermes', sessionId }, false)
    }
  }
}

export function mergeHermesApprovals(
  confirmations: NativeSessionApproval[],
  native: NativeSessionApproval[],
  legacy: { request_id: string; description?: string; command?: string; choices: string[] }[]
): NativeSessionApproval[] {
  return [
    ...confirmations,
    ...native,
    ...legacy.flatMap((entry) =>
      native.some((approval) => approval.id === entry.request_id) || !entry.choices.length
        ? []
        : [
            {
              id: entry.request_id,
              title: entry.description || 'Approve command',
              detail: entry.command,
              options: entry.choices.map((id) => ({ id, label: id }))
            }
          ]
    )
  ]
}
