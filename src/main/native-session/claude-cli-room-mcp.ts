import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { ActiveNativeCliTurn } from './native-cli-session-turn'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { answerRoomMcpMessage } from './room-mcp-messages'
import type { NativeSessionRequestOrigin } from '../../shared/native-session-request-origin'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
import { assertPublicMcpServerName, claudeMcpServer } from '../studio-tools/native-mcp-server'

/**
 * Room tools reach a Claude CLI turn as an SDK-hosted MCP server: the CLI forwards each MCP
 * message to this process over the same stream-json stdio as permission requests, so no
 * listener, socket or config file is opened. Grants are still checked by the Room tool set.
 */
export const CLAUDE_ROOM_MCP_SERVER = 'studio_room'
const TOOL_PREFIX = `mcp__${CLAUDE_ROOM_MCP_SERVER}__`

const mcpMessageRequest = z.object({
  type: z.literal('control_request'),
  request_id: z.string(),
  request: z.object({
    subtype: z.literal('mcp_message'),
    server_name: z.literal(CLAUDE_ROOM_MCP_SERVER),
    message: z.object({
      jsonrpc: z.literal('2.0'),
      id: z.union([z.string(), z.number()]).optional(),
      method: z.string().optional(),
      params: z.record(z.string(), z.unknown()).optional()
    })
  })
})

export function claudeRoomMcpArgs(
  tools: NativeSessionToolSet | undefined,
  additional: StudioMcpResolvedServer[] = []
): string[] {
  const sdk = tools && !tools.signal?.aborted
  if (!sdk && !additional.length) {
    return []
  }
  return [
    '--mcp-config',
    JSON.stringify({
      mcpServers: {
        ...Object.fromEntries(
          additional.map(({ name, server }) => {
            assertPublicMcpServerName(name)
            return [name, claudeMcpServer(server)]
          })
        ),
        ...(sdk ? { [CLAUDE_ROOM_MCP_SERVER]: { type: 'sdk', name: CLAUDE_ROOM_MCP_SERVER } } : {})
      }
    })
  ]
}

/** Must precede the user message so the CLI registers the server before the turn starts. */
export function claudeRoomMcpInitialize(turnId: string): string {
  return JSON.stringify({
    type: 'control_request',
    request_id: `room-mcp-init:${turnId}`,
    request: { subtype: 'initialize', sdkMcpServers: [CLAUDE_ROOM_MCP_SERVER] }
  })
}

export function isClaudeRoomTool(toolName: string): boolean {
  return toolName.startsWith(TOOL_PREFIX)
}

export type ClaudeRoomMcpTurn = {
  requestOrigin?: NativeSessionRequestOrigin
  tools: NativeSessionToolSet
  binding: NativeSessionBinding
  turnId: string
  isCurrent: () => boolean
  write: (line: string) => void
}

/** Answers one CLI-forwarded MCP message for the Room server; false when the frame is not one. */
export function answerClaudeRoomMcp(raw: unknown, turn: ClaudeRoomMcpTurn): boolean {
  const parsed = mcpMessageRequest.safeParse(raw)
  if (!parsed.success) {
    return false
  }
  const { request_id: requestId, request } = parsed.data
  const message = request.message
  const reply = (body: Record<string, unknown>): void => {
    turn.write(
      JSON.stringify({
        type: 'control_response',
        response: {
          subtype: 'success',
          request_id: requestId,
          response: { mcp_response: { jsonrpc: '2.0', id: message.id ?? 0, ...body } }
        }
      })
    )
  }
  void answerRoomMcpMessage(message, {
    serverName: CLAUDE_ROOM_MCP_SERVER,
    tools: turn.tools,
    binding: turn.binding,
    turnId: turn.turnId,
    callId: `${requestId}:${String(message.id ?? '')}`,
    ...(turn.requestOrigin ? { requestOrigin: { ...turn.requestOrigin } } : {}),
    isCurrent: turn.isCurrent
  }).then(reply)
  return true
}

/** Routes one CLI stdout frame: Room MCP traffic is answered here, everything else falls through. */
export function handleClaudeCliFrame(
  frame: unknown,
  turn: ActiveNativeCliTurn,
  tools: NativeSessionToolSet | undefined,
  active: ReadonlyMap<string, ActiveNativeCliTurn>,
  fallback: () => void
): void {
  const { binding, child } = turn
  const answered =
    tools &&
    answerClaudeRoomMcp(frame, {
      tools,
      binding,
      turnId: turn.turnId,
      ...(turn.requestOrigin ? { requestOrigin: { ...turn.requestOrigin } } : {}),
      isCurrent: () => active.get(binding.sessionId) === turn && !tools.signal?.aborted,
      write: (line) => {
        if (!child.stdin?.destroyed && child.stdin?.writable) {
          child.stdin.write(`${line}\n`)
        }
      }
    })
  if (!answered) {
    fallback()
  }
}

/** Room tool sets a Room conversation bound to Claude sessions, served to each later turn. */
export class ClaudeCliRoomTools {
  private readonly bound = new Map<string, NativeSessionToolSet>()

  bind(sessionId: string, tools?: NativeSessionToolSet): void {
    if (tools && !tools.signal?.aborted) {
      this.bound.set(sessionId, tools)
      tools.signal?.addEventListener('abort', () => this.bound.delete(sessionId), { once: true })
    }
  }

  /** Only stream-json Claude turns can carry the SDK MCP control channel. */
  forTurn(agent: string, sessionId: string, streamJson: boolean) {
    return agent === 'claude' && streamJson ? this.bound.get(sessionId) : undefined
  }

  start(stdin: { write: (line: string) => unknown }, turnId: string, tools?: NativeSessionToolSet) {
    if (tools && !tools.signal?.aborted) {
      stdin.write(`${claudeRoomMcpInitialize(turnId)}\n`)
    }
  }
}
