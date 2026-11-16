import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import {
  answerClaudeRoomMcp,
  claudeRoomMcpArgs,
  claudeRoomMcpInitialize,
  isClaudeRoomTool
} from './claude-cli-room-mcp'

const binding = { agent: 'claude' as const, sessionId: 'room-session', managedAgentId: 'agent-a' }

function turn(execute: NativeSessionToolSet['execute'] = vi.fn()) {
  const writes: unknown[] = []
  const tools: NativeSessionToolSet = {
    definitions: [
      { name: 'room_send_message', description: 'Ask a member', inputSchema: { type: 'object' } }
    ],
    execute
  }
  return {
    writes,
    tools,
    context: {
      tools,
      binding,
      turnId: 'native-turn:room-session:1',
      isCurrent: () => true,
      write: (line: string) => writes.push(JSON.parse(line))
    }
  }
}

const frame = (id: number, method: string, params?: Record<string, unknown>) => ({
  type: 'control_request',
  request_id: `request-${id}`,
  request: {
    subtype: 'mcp_message',
    server_name: 'studio_room',
    message: { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }
  }
})

describe('Claude CLI Room MCP bridge', () => {
  it('declares an in-process server and registers it before the user message', () => {
    expect(claudeRoomMcpArgs(undefined)).toEqual([])
    expect(JSON.parse(claudeRoomMcpArgs(turn().tools)[1]!)).toEqual({
      mcpServers: { studio_room: { type: 'sdk', name: 'studio_room' } }
    })
    expect(JSON.parse(claudeRoomMcpInitialize('turn-1'))).toMatchObject({
      type: 'control_request',
      request: { subtype: 'initialize', sdkMcpServers: ['studio_room'] }
    })
    expect(isClaudeRoomTool('mcp__studio_room__room_send_message')).toBe(true)
    expect(isClaudeRoomTool('mcp__other__room_send_message')).toBe(false)
  })

  it('answers the MCP handshake and lists the Room tools', async () => {
    const t = turn()
    expect(answerClaudeRoomMcp(frame(1, 'initialize', { protocolVersion: 'x' }), t.context)).toBe(
      true
    )
    expect(answerClaudeRoomMcp(frame(2, 'tools/list'), t.context)).toBe(true)
    await vi.waitFor(() => expect(t.writes).toHaveLength(2))
    expect(t.writes).toMatchObject([
      {
        response: {
          request_id: 'request-1',
          response: { mcp_response: { id: 1, result: { protocolVersion: 'x' } } }
        }
      },
      {
        response: {
          request_id: 'request-2',
          response: {
            mcp_response: { id: 2, result: { tools: [{ name: 'room_send_message' }] } }
          }
        }
      }
    ])
  })

  it('runs a tool call through the Room tool set with the turn identity', async () => {
    const execute = vi.fn(async () => ({ success: false, text: 'room_agent_grant_missing' }))
    const t = turn(execute)
    answerClaudeRoomMcp(
      frame(3, 'tools/call', { name: 'room_send_message', arguments: { to: 'b' } }),
      t.context
    )
    await vi.waitFor(() => expect(t.writes).toHaveLength(1))
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        binding,
        turnId: 'native-turn:room-session:1',
        tool: 'room_send_message',
        arguments: { to: 'b' }
      })
    )
    expect(t.writes[0]).toMatchObject({
      response: {
        response: {
          mcp_response: {
            id: 3,
            result: {
              content: [{ type: 'text', text: 'room_agent_grant_missing' }],
              isError: true
            }
          }
        }
      }
    })
  })

  it('takes request provenance from the native turn rather than model parameters', async () => {
    const execute = vi.fn(async () => ({ success: true, text: 'accepted' }))
    const t = turn(execute)
    const requestOrigin = {
      owner: 'native_chat_queue' as const,
      requestId: 'message',
      attemptId: 'retry'
    }
    answerClaudeRoomMcp(
      frame(3, 'tools/call', {
        name: 'room_send_message',
        arguments: { to: 'b' },
        requestOrigin: { requestId: 'forged' }
      }),
      { ...t.context, requestOrigin }
    )
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce())
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ requestOrigin }))
  })

  it('leaves permission requests and other servers to their own handlers', () => {
    const t = turn()
    expect(
      answerClaudeRoomMcp(
        { ...frame(4, 'tools/list'), request: { subtype: 'can_use_tool' } },
        t.context
      )
    ).toBe(false)
    const other = frame(5, 'tools/list')
    other.request.server_name = 'other'
    expect(answerClaudeRoomMcp(other, t.context)).toBe(false)
    expect(t.writes).toEqual([])
  })
})
