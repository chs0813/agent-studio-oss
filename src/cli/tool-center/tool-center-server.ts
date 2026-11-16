import { createInterface } from 'node:readline'
import { loadToolCenterCatalog, type ToolCenterCatalog } from './tool-center-catalog'
import { toolCenterRoot } from './tool-center-catalog-types'
import { refreshToolCache } from './tool-center-runtime'
import {
  runToolCenterTool,
  TOOL_CENTER_INSTRUCTIONS,
  TOOL_CENTER_TOOL_DEFINITIONS
} from './tool-center-tools'

type JsonRpcMessage = {
  jsonrpc?: string
  id?: string | number | null
  method?: string
  params?: unknown
}

const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05']

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {}
}

export type ToolCenterServerOptions = {
  caller: string
  root?: string
  version?: string
  write?: (line: string) => void
}

/** Answers one JSON-RPC message; returns null for notifications. */
export async function handleToolCenterMessage(
  state: { catalog: ToolCenterCatalog; caller: string; version: string },
  message: JsonRpcMessage
): Promise<Record<string, unknown> | null> {
  const id = message.id ?? null
  const reply = (result: unknown): Record<string, unknown> => ({ jsonrpc: '2.0', id, result })
  const fail = (code: number, text: string): Record<string, unknown> => ({
    jsonrpc: '2.0',
    id,
    error: { code, message: text }
  })
  if (message.id === undefined) {
    return null
  }
  const params = record(message.params)
  switch (message.method) {
    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
      return reply({
        protocolVersion: SUPPORTED_PROTOCOLS.includes(requested)
          ? requested
          : SUPPORTED_PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'studio-tools', version: state.version },
        instructions: TOOL_CENTER_INSTRUCTIONS
      })
    }
    case 'ping':
      return reply({})
    case 'tools/list':
      return reply({ tools: TOOL_CENTER_TOOL_DEFINITIONS })
    case 'tools/call': {
      if (state.catalog.policy.excludedCallers.includes(state.caller)) {
        return reply({
          content: [
            { type: 'text', text: `Caller ${state.caller} is excluded from the tool center.` }
          ],
          isError: true
        })
      }
      const name = typeof params.name === 'string' ? params.name : ''
      return reply(
        await runToolCenterTool(state.catalog, state.caller, name, record(params.arguments))
      )
    }
    default:
      return fail(-32601, `Method not found: ${message.method ?? ''}`)
  }
}

/** Stdio MCP server; runs with Studio closed, so every agent system can register it directly. */
export function serveToolCenter(options: ToolCenterServerOptions): Promise<void> {
  const root = options.root ?? toolCenterRoot()
  const write = options.write ?? ((line: string) => process.stdout.write(`${line}\n`))
  const state = {
    catalog: loadToolCenterCatalog(root),
    caller: options.caller,
    version: options.version ?? '0'
  }
  // Stale tool lists are refreshed behind the first requests; the cached list answers meanwhile.
  void refreshToolCache(state.catalog)
    .then((refreshed) => {
      if (refreshed.length > 0) {
        state.catalog = loadToolCenterCatalog(root)
      }
    })
    .catch(() => undefined)
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  lines.on('line', (line) => {
    if (!line.trim()) {
      return
    }
    let message: JsonRpcMessage
    try {
      const raw = record(JSON.parse(line))
      message = {
        id: typeof raw.id === 'string' || typeof raw.id === 'number' ? raw.id : undefined,
        method: typeof raw.method === 'string' ? raw.method : undefined,
        params: raw.params
      }
    } catch {
      write(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' }
        })
      )
      return
    }
    void handleToolCenterMessage(state, message).then((response) => {
      if (response) {
        write(JSON.stringify(response))
      }
    })
  })
  return new Promise((resolve) => lines.once('close', resolve))
}
