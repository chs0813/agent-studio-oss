import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { NativeSessionRequestOrigin } from '../../shared/native-session-request-origin'
import { mcpToolInputSchema } from './mcp-tool-input-schema'

export type RoomMcpMessage = {
  id?: string | number
  method?: string
  params?: Record<string, unknown>
}

export type RoomMcpReply =
  | { result: Record<string, unknown> }
  | { error: { code: number; message: string } }

export type RoomMcpCallContext = {
  serverName: string
  tools: NativeSessionToolSet
  binding: NativeSessionBinding
  /** The turn a tool call belongs to; null when the session has no turn running. */
  turnId: string | null
  callId: string
  requestOrigin?: NativeSessionRequestOrigin
  isCurrent: () => boolean
}

/**
 * Answers one MCP message for a Room tool server, whichever transport carried it (Claude's
 * stream-json control channel, Hermes's local HTTP endpoint). Grants are checked by the
 * tool set itself; a call outside a running turn is refused without reaching it.
 */
export async function answerRoomMcpMessage(
  message: RoomMcpMessage,
  context: RoomMcpCallContext
): Promise<RoomMcpReply> {
  switch (message.method) {
    case 'initialize':
      return {
        result: {
          protocolVersion: message.params?.protocolVersion ?? '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: context.serverName, version: '1.0.0' }
        }
      }
    case 'tools/list':
      return {
        result: {
          tools: context.tools.definitions.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema: mcpToolInputSchema(inputSchema)
          }))
        }
      }
    case 'tools/call': {
      const name = message.params?.name
      if (typeof name !== 'string') {
        return { error: { code: -32602, message: 'tool name required' } }
      }
      const result = context.turnId
        ? await context.tools
            .execute({
              binding: context.binding,
              turnId: context.turnId,
              callId: context.callId,
              tool: name,
              arguments: message.params?.arguments ?? {},
              ...(context.requestOrigin ? { requestOrigin: { ...context.requestOrigin } } : {}),
              isCurrent: context.isCurrent
            })
            .catch(() => ({ success: false, text: 'native_tool_failed' }))
        : { success: false, text: 'native_tool_no_active_turn' }
      return {
        result: { content: [{ type: 'text', text: result.text }], isError: !result.success }
      }
    }
    case undefined:
    default:
      // Notifications (e.g. notifications/initialized) need only an acknowledgement.
      return { result: {} }
  }
}
