import { spawnProcess } from '../../shared/child-process/run-process'
import type { ToolCenterServer } from './tool-center-catalog-types'

/** One MCP tool as its server lists it. */
export type DownstreamTool = { name: string; description?: string; inputSchema?: unknown }

type JsonRpcReply = { id?: unknown; result?: unknown; error?: { code?: number; message?: string } }

const PROTOCOL_VERSION = '2025-06-18'
const CLIENT_INFO = { name: 'studio-tool-center', version: '1.0.0' }
const MAX_STDOUT_BUFFER = 8 * 1024 * 1024

/** A connection to one downstream MCP server, used for a single listing or call and then closed. */
export type DownstreamConnection = {
  request(method: string, params: Record<string, unknown>): Promise<unknown>
  close(): void
}

function replyResult(reply: JsonRpcReply): unknown {
  if (reply.error) {
    throw new Error(`mcp_error: ${reply.error.message ?? 'unknown'}`)
  }
  return reply.result
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`mcp_timeout: ${label}`)), timeoutMs)
  })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

function connectStdio(server: ToolCenterServer, env: NodeJS.ProcessEnv): DownstreamConnection {
  const child = spawnProcess({
    program: server.command ?? '',
    args: server.args ?? [],
    env,
    cwd: server.cwd,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  const pending = new Map<number, (reply: JsonRpcReply) => void>()
  let nextId = 1
  let buffer = ''
  let exitError: Error | null = null
  const failAll = (error: Error): void => {
    exitError = error
    for (const settle of pending.values()) {
      settle({ error: { message: error.message } })
    }
    pending.clear()
  }
  child.on('error', (error) => failAll(error))
  child.on('exit', (code) => failAll(new Error(`mcp_server_exited: ${code ?? 'signal'}`)))
  // A chatty server must not block on a full stderr pipe.
  child.stderr.resume()
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk
    if (buffer.length > MAX_STDOUT_BUFFER) {
      failAll(new Error('mcp_output_too_large'))
      child.kill()
      return
    }
    let newline = buffer.indexOf('\n')
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      newline = buffer.indexOf('\n')
      if (line) {
        handleLine(line)
      }
    }
  })
  const write = (message: Record<string, unknown>): void => {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  }
  function handleLine(line: string): void {
    let message: JsonRpcReply & { method?: string }
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (message.method && message.id !== undefined) {
      // A server-to-client request (ping, roots): answer so the server does not stall.
      write(
        message.method === 'ping'
          ? { id: message.id, result: {} }
          : { id: message.id, error: { code: -32601, message: 'not supported' } }
      )
      return
    }
    if (typeof message.id === 'number') {
      pending.get(message.id)?.(message)
      pending.delete(message.id)
    }
  }
  return {
    request(method, params) {
      if (exitError) {
        return Promise.reject(exitError)
      }
      const id = nextId++
      const reply = new Promise<JsonRpcReply>((resolve) => pending.set(id, resolve))
      write(method.startsWith('notifications/') ? { method, params } : { id, method, params })
      if (method.startsWith('notifications/')) {
        pending.delete(id)
        return Promise.resolve(undefined)
      }
      return reply.then(replyResult)
    },
    close() {
      child.stdin.end()
      child.kill()
    }
  }
}

function sseReply(text: string, id: number): JsonRpcReply | null {
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('\n')
    if (!data) {
      continue
    }
    try {
      const parsed: JsonRpcReply = JSON.parse(data)
      if (parsed.id === id) {
        return parsed
      }
    } catch {
      // Not a JSON-RPC event.
    }
  }
  return null
}

function connectHttp(server: ToolCenterServer): DownstreamConnection {
  let sessionId: string | null = null
  let nextId = 1
  return {
    async request(method, params) {
      const notification = method.startsWith('notifications/')
      const id = nextId++
      const response = await fetch(server.url ?? '', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': PROTOCOL_VERSION,
          ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
          ...server.headers
        },
        body: JSON.stringify(
          notification ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id, method, params }
        )
      })
      sessionId = response.headers.get('mcp-session-id') ?? sessionId
      if (notification || !response.ok) {
        // An unread undici body can crash the process (orca#8695).
        await response.body?.cancel().catch(() => {})
        if (notification) {
          return undefined
        }
        throw new Error(`mcp_http_${response.status}`)
      }
      const text = await response.text()
      const reply = (response.headers.get('content-type') ?? '').includes('text/event-stream')
        ? sseReply(text, id)
        : JSON.parse(text)
      if (!reply) {
        throw new Error('mcp_http_no_reply')
      }
      return replyResult(reply)
    },
    close() {
      sessionId = null
    }
  }
}

/** Opens and initialises a connection; the caller closes it. */
export async function openDownstream(
  server: ToolCenterServer,
  env: NodeJS.ProcessEnv,
  timeoutMs: number
): Promise<DownstreamConnection> {
  const connection = server.url ? connectHttp(server) : connectStdio(server, env)
  try {
    await withTimeout(
      connection.request('initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: CLIENT_INFO
      }),
      timeoutMs,
      'initialize'
    )
    await connection.request('notifications/initialized', {})
    return connection
  } catch (error) {
    connection.close()
    throw error
  }
}

export async function listDownstreamTools(
  connection: DownstreamConnection,
  timeoutMs: number
): Promise<DownstreamTool[]> {
  const tools: DownstreamTool[] = []
  let cursor: string | undefined
  for (let page = 0; page < 20; page += 1) {
    const result = await withTimeout(
      connection.request('tools/list', cursor ? { cursor } : {}),
      timeoutMs,
      'tools/list'
    )
    const value = result && typeof result === 'object' ? result : {}
    const listed = 'tools' in value && Array.isArray(value.tools) ? value.tools : []
    for (const tool of listed) {
      if (tool && typeof tool === 'object' && typeof tool.name === 'string') {
        tools.push({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema
        })
      }
    }
    cursor =
      'nextCursor' in value && typeof value.nextCursor === 'string' ? value.nextCursor : undefined
    if (!cursor) {
      break
    }
  }
  return tools
}

export function callDownstreamTool(
  connection: DownstreamConnection,
  name: string,
  args: Record<string, unknown>,
  timeoutMs: number
): Promise<unknown> {
  return withTimeout(
    connection.request('tools/call', { name, arguments: args }),
    timeoutMs,
    `tools/call ${name}`
  )
}
