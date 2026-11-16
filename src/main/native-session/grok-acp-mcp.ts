import { createHash, randomUUID } from 'node:crypto'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionRequestOrigin } from '../../shared/native-session-request-origin'
import type {
  NativeSessionToolResult,
  NativeSessionToolSet
} from '../../shared/native-session-tool-types'

export const GROK_ROOM_MCP_NAME_PREFIX = 'as-room-'
export const GROK_ROOM_MCP_META_KEY = 'x.ai/mcp/servers'
export const GROK_ROOM_MCP_CALL_METHOD = 'x.ai/mcp/sdk_call'
export const GROK_ROOM_MCP_LEGACY_CALL_METHOD = '_x.ai/mcp/sdk_call'

export function isGrokRoomMcpCallMethod(method: string | undefined): boolean {
  return method === GROK_ROOM_MCP_CALL_METHOD || method === GROK_ROOM_MCP_LEGACY_CALL_METHOD
}

type McpRequest = {
  jsonrpc?: unknown
  id?: unknown
  method?: unknown
  params?: unknown
}
type ActiveTurn = {
  requestOrigin?: NativeSessionRequestOrigin
  id: string
  calls: Map<string, { intent: string; result: Promise<NativeSessionToolResult> }>
}

const denied = (text = 'native_tool_caller_denied'): NativeSessionToolResult => ({
  success: false,
  text
})

/** Serves only the Room tool set over Grok's in-process ACP reverse MCP route. */
export class GrokAcpMcpServer {
  serves = (tools: NativeSessionToolSet): boolean => this.tools === tools
  private activeTurn: ActiveTurn | null = null
  // Why: the Room session and its MCP server outlive different ACP processes; keep one qualified identity.
  private readonly serverName: string
  private readonly serverId: string

  constructor(
    private readonly binding: NativeSessionBinding,
    private readonly tools: NativeSessionToolSet,
    private readonly onRequest?: (method: string, id: string | number | null) => void
  ) {
    if (tools.signal?.aborted) {
      throw new Error('native_tool_registration_closed')
    }
    const identity = tools.namespaceKey
      ? createHash('sha256').update(tools.namespaceKey).digest('hex').slice(0, 32)
      : randomUUID().replaceAll('-', '')
    this.serverName = `${GROK_ROOM_MCP_NAME_PREFIX}${identity}`
    this.serverId = `agent-studio-room:${identity}`
  }

  sessionMeta(): Record<string, unknown> {
    return {
      [GROK_ROOM_MCP_META_KEY]: [{ name: this.serverName, serverId: this.serverId }],
      rules: this.routingInstruction()
    }
  }

  permissionPattern(): string {
    return `MCPTool(${this.serverName}__*)`
  }

  routingInstruction(): string {
    const names = this.tools.definitions.map((tool) => `${this.serverName}__${tool.name}`)
    const coordinatesTasks = this.tools.definitions.some(
      (tool) =>
        tool.name === 'studio_create_review_task' || tool.name === 'workflow_review_dispatch_round'
    )
    const authorization = coordinatesTasks
      ? 'Room grants authorize only these Studio-owned tools. Organization task creation and dispatch additionally require a current human-issued organizationTasks grant, the configured coordinator, executor/reviewer roles, and task/rework limits, enforced by the tools; other task tools require their own provider permissions.'
      : 'Room grants authorize only Room communication; other task tools require their own provider permissions.'
    const label = coordinatesTasks
      ? 'Room communication and organization coordination'
      : 'Room communication'
    return `To ask another Room member, write @name in your reply; Studio delivers it. For Room membership and grants, use this Room's room_get_context rather than terminal, memory, or project-context tools. ${label} tools: ${names.join(', ')}. Discover these exact qualified names with search_tool if they are not yet visible, and do not substitute similarly named tools from another MCP server. ${authorization} If Room tool discovery fails, report that instead of using another server.`
  }

  permissionOptionId(params: Record<string, unknown> | undefined): string | null {
    const deny = (reason: string): null => {
      if (process.env.ORCA_ROOM_PERMISSION_TRACE === '1') {
        console.warn('[grok-room-permission] predicate', reason)
      }
      return null
    }
    if (
      !this.activeTurn ||
      this.tools.signal?.aborted ||
      params?.sessionId !== this.binding.sessionId
    ) {
      return deny(
        !this.activeTurn
          ? 'inactive_turn'
          : this.tools.signal?.aborted
            ? 'closed_tools'
            : 'session_mismatch'
      )
    }
    const toolCall = record(params.toolCall)
    const rawInput = record(toolCall?.rawInput)
    const qualifiedName = typeof rawInput?.tool_name === 'string' ? rawInput.tool_name : ''
    const prefix = `${this.serverName}__`
    if (rawInput?.variant !== 'UseTool' || !qualifiedName.startsWith(prefix)) {
      if (process.env.ORCA_ROOM_PERMISSION_TRACE === '1') {
        console.warn('[grok-room-permission] namespace', {
          expected: this.serverName,
          actual: qualifiedName.split('__')[0]
        })
      }
      return deny('tool_shape_mismatch')
    }
    const toolName = qualifiedName.slice(prefix.length)
    if (!this.tools.definitions.some((tool) => tool.name === toolName)) {
      return deny('tool_not_defined')
    }
    const options = Array.isArray(params.options) ? params.options : []
    for (const candidate of options) {
      const option = record(candidate)
      if (
        option?.kind === 'allow_once' &&
        typeof option.optionId === 'string' &&
        option.optionId.length > 0 &&
        option.optionId.length <= 200
      ) {
        return option.optionId
      }
    }
    return deny('allow_once_missing')
  }

  begin(turnId: string, requestOrigin?: NativeSessionRequestOrigin): void {
    if (this.activeTurn) {
      throw new Error('native_tool_turn_busy')
    }
    this.activeTurn = {
      id: turnId,
      calls: new Map(),
      ...(requestOrigin ? { requestOrigin: { ...requestOrigin } } : {})
    }
  }

  end(turnId?: string): void {
    if (!turnId || this.activeTurn?.id === turnId) {
      this.activeTurn = null
    }
  }

  async handle(params: Record<string, unknown> | undefined): Promise<unknown> {
    if (params?.serverId !== this.serverId) {
      return mcpError(null, -32602, 'Unknown MCP server')
    }
    const message = params.message
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return mcpError(null, -32600, 'Invalid MCP request')
    }
    const request = message as McpRequest
    const id = validMcpId(request.id)
    const method = typeof request.method === 'string' ? request.method : ''
    this.onRequest?.(method, id)
    if (method === 'initialize') {
      return mcpResult(id, {
        protocolVersion: requestedProtocolVersion(request.params),
        capabilities: { tools: {} },
        serverInfo: { name: this.serverName, version: '1.0.0' }
      })
    }
    if (method === 'notifications/initialized') {
      return null
    }
    if (method === 'ping') {
      return mcpResult(id, {})
    }
    if (method === 'tools/list') {
      return mcpResult(id, {
        tools: this.tools.definitions.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema
        }))
      })
    }
    if (method === 'tools/call') {
      return mcpResult(id, await this.callTool(id, request.params))
    }
    return mcpError(id, -32601, 'Method not found')
  }

  private async callTool(id: string | number | null, params: unknown): Promise<unknown> {
    const input = params && typeof params === 'object' ? (params as Record<string, unknown>) : null
    const tool = typeof input?.name === 'string' ? input.name : ''
    const active = this.activeTurn
    const callId = id === null ? '' : String(id)
    if (
      !active ||
      !callId ||
      callId.length > 200 ||
      !tool ||
      tool.length > 200 ||
      !this.tools.definitions.some((entry) => entry.name === tool) ||
      this.tools.signal?.aborted
    ) {
      return toolResult(denied())
    }
    const argumentsValue = input?.arguments ?? {}
    const intent = JSON.stringify([tool, argumentsValue])
    if (intent.length > 20_000) {
      return toolResult(denied('native_tool_arguments_limit'))
    }
    const existing = active.calls.get(callId)
    if (existing) {
      return toolResult(
        existing.intent === intent ? await existing.result : denied('native_tool_call_conflict')
      )
    }
    if (active.calls.size >= 100) {
      return toolResult(denied('native_tool_call_limit'))
    }
    const result = Promise.resolve()
      .then(() => {
        if (this.activeTurn !== active || this.tools.signal?.aborted) {
          return denied()
        }
        return this.tools.execute({
          binding: { ...this.binding },
          turnId: active.id,
          callId,
          tool,
          arguments: argumentsValue,
          ...(active.requestOrigin ? { requestOrigin: { ...active.requestOrigin } } : {}),
          isCurrent: () => this.activeTurn === active && !this.tools.signal?.aborted
        })
      })
      .catch(() => denied('native_tool_execution_failed'))
    active.calls.set(callId, { intent, result })
    return toolResult(await result)
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function validMcpId(value: unknown): string | number | null {
  return typeof value === 'string' || typeof value === 'number' ? value : null
}

function requestedProtocolVersion(params: unknown): string {
  if (params && typeof params === 'object') {
    const value = (params as { protocolVersion?: unknown }).protocolVersion
    if (typeof value === 'string' && value) {
      return value
    }
  }
  return '2025-06-18'
}

function mcpResult(id: string | number | null, result: unknown): Record<string, unknown> {
  return { jsonrpc: '2.0', id, result }
}

function mcpError(
  id: string | number | null,
  code: number,
  message: string
): Record<string, unknown> {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

function toolResult(result: NativeSessionToolResult): Record<string, unknown> {
  return {
    content: [{ type: 'text', text: result.text }],
    ...(result.success ? {} : { isError: true })
  }
}
