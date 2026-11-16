import { expect, it } from 'vitest'
import { acpAdditionalMcpServers } from './native-mcp-session-config'
import { claudeRoomMcpArgs } from './claude-cli-room-mcp'
import { GROK_ROOM_MCP_NAME_PREFIX } from './grok-acp-mcp'

it('merges additions with the original Claude SDK server without strict-mode overrides', () => {
  const args = claudeRoomMcpArgs(
    { definitions: [], execute: async () => ({ success: true, text: '' }) },
    [{ name: 'notes', server: { transport: 'stdio', command: 'fixture', args: [] } }]
  )
  expect(args[0]).toBe('--mcp-config')
  expect(JSON.parse(args[1] ?? '{}')).toEqual({
    mcpServers: {
      notes: { command: 'fixture', args: [] },
      studio_room: { type: 'sdk', name: 'studio_room' }
    }
  })
  expect(args).not.toContain('--strict-mcp-config')
  expect(claudeRoomMcpArgs(undefined)).toEqual([])
})

it('requires actual ACP transport advertisement and retains headers only in native parameters', () => {
  const values = [
    {
      name: 'notes',
      server: {
        transport: 'http' as const,
        url: 'https://fixture.invalid/mcp',
        headers: { Authorization: 'fixture' }
      }
    }
  ]
  expect(() => acpAdditionalMcpServers(values, {})).toThrow('studio_mcp_transport_unverified')
  expect(
    acpAdditionalMcpServers(values, { agentCapabilities: { mcpCapabilities: { http: true } } })
  ).toEqual([
    {
      name: 'notes',
      type: 'http',
      url: 'https://fixture.invalid/mcp',
      headers: [{ name: 'Authorization', value: 'fixture' }]
    }
  ])
})

it('preserves the original Grok SDK permission namespace for native tools', () => {
  const values = [
    {
      name: `${GROK_ROOM_MCP_NAME_PREFIX}fixture`,
      server: { transport: 'stdio' as const, command: 'fixture', args: [] }
    }
  ]
  expect(() => acpAdditionalMcpServers(values, {})).toThrow('studio_mcp_reserved_server_name')
  expect(() => claudeRoomMcpArgs(undefined, values)).toThrow('studio_mcp_reserved_server_name')
})
