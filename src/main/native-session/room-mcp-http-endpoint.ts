import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { NativeSessionRequestOrigin } from '../../shared/native-session-request-origin'
import { answerRoomMcpMessage, type RoomMcpMessage } from './room-mcp-messages'

const MAX_BODY_BYTES = 1_000_000

export type RoomMcpHttpRegistration = {
  serverName: string
  tools: NativeSessionToolSet
  /** Read at call time: a session's durable id can be learned after registration. */
  binding: () => NativeSessionBinding
  /** The running turn of the session, or null between turns. */
  currentTurnId: () => string | null
  currentRequestOrigin?: () => NativeSessionRequestOrigin | undefined
}

/** What a provider needs to reach one registration: an ACP-shaped HTTP MCP server spec. */
export type RoomMcpHttpServerSpec = {
  type: 'http'
  name: string
  url: string
  headers: { name: string; value: string }[]
}

type Entry = RoomMcpHttpRegistration & { token: Buffer }

function sameToken(header: string | undefined, token: Buffer): boolean {
  const presented = Buffer.from(header?.startsWith('Bearer ') ? header.slice(7) : '')
  return presented.length === token.length && timingSafeEqual(presented, token)
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body_too_large'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

function isMessage(value: unknown): value is RoomMcpMessage {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * A loopback MCP endpoint (Streamable HTTP, JSON responses only) for providers that take Room
 * tools as an MCP server spec rather than over their own protocol — Hermes today.
 *
 * Why HTTP on loopback: the provider process connects to it itself; each registration has an
 * unguessable path and its own bearer token, which the provider keeps out of its logs and
 * transcripts. Registrations end with their tool set, so a closed Room conversation's
 * credentials stop working.
 */
export class RoomMcpHttpEndpoint {
  private server: Server | null = null
  private listening: Promise<number> | null = null
  private readonly entries = new Map<string, Entry>()

  async register(registration: RoomMcpHttpRegistration): Promise<{
    spec: RoomMcpHttpServerSpec
    dispose: () => void
  }> {
    const port = await this.listen()
    const id = randomUUID()
    const token = randomBytes(32).toString('hex')
    this.entries.set(id, { ...registration, token: Buffer.from(token) })
    const dispose = (): void => {
      this.entries.delete(id)
    }
    registration.tools.signal?.addEventListener('abort', dispose, { once: true })
    return {
      spec: {
        type: 'http',
        name: registration.serverName,
        url: `http://127.0.0.1:${port}/room-mcp/${id}`,
        headers: [{ name: 'Authorization', value: `Bearer ${token}` }]
      },
      dispose
    }
  }

  close(): void {
    this.entries.clear()
    this.server?.close()
    this.server = null
    this.listening = null
  }

  private listen(): Promise<number> {
    this.listening ??= new Promise<number>((resolve, reject) => {
      const server = createServer((request, response) => {
        void this.handle(request, response)
      })
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        this.server = server
        const address = server.address()
        if (address && typeof address === 'object') {
          resolve(address.port)
        } else {
          reject(new Error('room_mcp_endpoint_unavailable'))
        }
      })
    })
    return this.listening
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const id = /^\/room-mcp\/([0-9a-f-]{36})$/.exec(request.url ?? '')?.[1] ?? ''
    const entry = this.entries.get(id)
    if (!entry || !sameToken(request.headers.authorization, entry.token)) {
      response.writeHead(404).end()
      return
    }
    if (request.method !== 'POST') {
      // No server-initiated stream: every answer rides on its request.
      response.writeHead(405, { Allow: 'POST' }).end()
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(await readBody(request))
    } catch {
      response.writeHead(400).end()
      return
    }
    const messages = (Array.isArray(parsed) ? parsed : [parsed]).filter(isMessage)
    const replies = await Promise.all(
      messages
        .filter((message) => message.id !== undefined)
        .map(async (message) => {
          const turnId = entry.currentTurnId()
          const requestOrigin = entry.currentRequestOrigin?.()
          const reply = await answerRoomMcpMessage(message, {
            serverName: entry.serverName,
            tools: entry.tools,
            binding: entry.binding(),
            turnId,
            callId: `${id}:${String(message.id)}`,
            ...(requestOrigin ? { requestOrigin: { ...requestOrigin } } : {}),
            isCurrent: () =>
              this.entries.get(id) === entry &&
              entry.currentTurnId() === turnId &&
              !entry.tools.signal?.aborted
          })
          return { jsonrpc: '2.0', id: message.id, ...reply }
        })
    )
    if (replies.length === 0) {
      // Notifications and responses are accepted without a body.
      response.writeHead(202).end()
      return
    }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify(Array.isArray(parsed) ? replies : replies[0]))
  }
}
