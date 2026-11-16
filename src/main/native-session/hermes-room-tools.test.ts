import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { HermesRoomTools, hermesCliToolsets } from './hermes-room-tools'
import type { RoomMcpHttpEndpoint } from './room-mcp-http-endpoint'

const spec = {
  type: 'http' as const,
  name: 'studio_room',
  url: 'http://127.0.0.1:1/room-mcp/x',
  headers: []
}

function fixture() {
  const register = vi.fn(async () => ({ spec, dispose: () => undefined }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only register is called.
  const endpoint = { register } as unknown as RoomMcpHttpEndpoint
  const request = vi.fn(async () => ({}))
  const room = new HermesRoomTools({
    request,
    currentTurnId: () => 'turn-1',
    toolsets: () => ['file', 'terminal'],
    endpoint
  })
  const controller = new AbortController()
  const tools: NativeSessionToolSet = {
    signal: controller.signal,
    namespaceKey: 'room-a',
    definitions: [],
    execute: vi.fn()
  }
  return { room, register, tools, controller, request }
}

describe('HermesRoomTools', () => {
  it('creates a Room session as an editor launch that approves workspace edits', async () => {
    const { room, tools, request } = fixture()
    const created = await room.createParams({ agent: 'hermes', sessionId: '' }, tools)
    expect(created?.params).toEqual({
      source: 'acp',
      toolsets: ['file', 'terminal'],
      editor: { mcp_servers: [spec] }
    })
    await created?.adopt('stored-1', 'runtime-1', { revision: 3, execution_generation: 2 })
    expect(request).toHaveBeenCalledWith(
      'session.mutate',
      expect.objectContaining({
        session_id: 'runtime-1',
        operation: 'edit_policy',
        payload: { policy: 'workspace_session' },
        expected_revision: 3,
        expected_generation: 2
      })
    )
    // Every resume hands the same server back; a session without one adds nothing.
    await expect(room.resumeParams({ agent: 'hermes', sessionId: 'stored-1' })).resolves.toEqual({
      editor: { mcp_servers: [spec] }
    })
    await expect(room.resumeParams({ agent: 'hermes', sessionId: 'other' })).resolves.toEqual({})
    await expect(
      room.createParams({ agent: 'hermes', sessionId: '' }, undefined)
    ).resolves.toBeNull()
  })

  it('binds a resumed Room conversation once and drops its cached resume', async () => {
    const { room, tools, register } = fixture()
    const cache = new Map<string, unknown>([['stored-2', {}]])
    await room.beforeResume({ agent: 'hermes', sessionId: 'stored-2' }, tools, cache)
    await room.beforeResume({ agent: 'hermes', sessionId: 'stored-2' }, tools, cache)
    expect(register).toHaveBeenCalledTimes(1)
    expect(cache.has('stored-2')).toBe(false)
    await expect(room.resumeParams({ agent: 'hermes', sessionId: 'stored-2' })).resolves.toEqual({
      editor: { mcp_servers: [spec] }
    })
  })

  it('resumes a session created without the Room server as before, and stops offering it', async () => {
    const { room, tools, register } = fixture()
    await room.beforeResume({ agent: 'hermes', sessionId: 'old' }, tools, new Map())
    const call = vi
      .fn()
      .mockRejectedValueOnce(new Error('invalid_params'))
      .mockResolvedValueOnce('resumed')
    await expect(room.resume({ agent: 'hermes', sessionId: 'old' }, call)).resolves.toBe('resumed')
    expect(call.mock.calls).toEqual([[{ editor: { mcp_servers: [spec] } }], [{}]])
    await room.beforeResume({ agent: 'hermes', sessionId: 'old' }, tools, new Map())
    expect(register).toHaveBeenCalledTimes(1)
    await expect(room.resumeParams({ agent: 'hermes', sessionId: 'old' })).resolves.toEqual({})
  })

  it('reads the profile CLI toolsets, falling back to the full CLI set', () => {
    const home = mkdtempSync(join(tmpdir(), 'hermes-home-'))
    expect(hermesCliToolsets(home, null)).toEqual(['hermes-cli'])
    writeFileSync(join(home, 'config.yaml'), 'platform_toolsets:\n  cli:\n    - file\n    - web\n')
    expect(hermesCliToolsets(home, null)).toEqual(['file', 'web'])
  })
})
