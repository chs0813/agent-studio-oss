import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { GrokAcpMcpServer } from './grok-acp-mcp'

const binding: NativeSessionBinding = {
  agent: 'grok',
  sessionId: 'organization-routing-session',
  managedAgentId: 'organization-coordinator',
  cwd: '/workspace'
}

function roomTools(names: readonly string[]): NativeSessionToolSet {
  return {
    namespaceKey: 'organization-routing-room',
    definitions: names.map((name) => ({
      name,
      description: name,
      inputSchema: { type: 'object' }
    })),
    execute: async () => ({ success: true, text: 'scoped result' })
  }
}

describe('Grok Room routing authorization', () => {
  it('pins host provenance to the native turn and ignores an origin supplied in MCP params', async () => {
    const tools = roomTools(['room_send_message'])
    const execute = vi.spyOn(tools, 'execute')
    const server = new GrokAcpMcpServer(binding, tools)
    const meta = z
      .object({ 'x.ai/mcp/servers': z.array(z.object({ serverId: z.string() })).min(1) })
      .parse(server.sessionMeta())
    const requestOrigin = {
      owner: 'native_chat_queue' as const,
      requestId: 'source',
      attemptId: 'first'
    }
    server.begin('turn', requestOrigin)
    requestOrigin.attemptId = 'mutated'
    await server.handle({
      serverId: meta['x.ai/mcp/servers'][0]?.serverId,
      message: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'room_send_message',
          arguments: { to: 'b' },
          requestOrigin: { requestId: 'forged' }
        }
      }
    })
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        requestOrigin: { owner: 'native_chat_queue', requestId: 'source', attemptId: 'first' }
      })
    )
    server.end('turn')
    server.begin('next')
    await server.handle({
      serverId: meta['x.ai/mcp/servers'][0]?.serverId,
      message: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'room_send_message', arguments: {} }
      }
    })
    expect(execute.mock.calls[1]?.[0].requestOrigin).toBeUndefined()
  })
  it.each(['studio_create_review_task', 'workflow_review_dispatch_round'])(
    'describes the organization grant for %s',
    (name) => {
      const server = new GrokAcpMcpServer(binding, roomTools(['room_get_context', name]))
      const rules = server.routingInstruction()
      expect(rules).toContain('human-issued organizationTasks grant')
      expect(rules).toContain('coordinator, executor/reviewer roles, and task/rework limits')
      expect(rules).not.toContain('Room grants authorize only Room communication')
      expect(rules).toContain('other task tools require their own provider permissions')
      expect(server.sessionMeta()).toMatchObject({ rules })
    }
  )

  it('does not advertise organization authorization to communication-only tool sets', () => {
    const server = new GrokAcpMcpServer(
      binding,
      roomTools(['room_get_context', 'room_send_message'])
    )
    const rules = server.routingInstruction()
    expect(rules).toContain('Room grants authorize only Room communication')
    expect(rules).not.toContain('organizationTasks')
    expect(rules).toContain('other task tools require their own provider permissions')
  })
})
