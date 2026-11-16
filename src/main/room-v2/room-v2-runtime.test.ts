import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import type { RoomMessage } from '../../shared/room-types'
import { RoomV2Runtime } from './room-v2-runtime'

const NOW = '2026-08-29T10:00:00.000+08:00'

describe('RoomV2Runtime', () => {
  it('contains database-open failures to Room status without aborting App bootstrap', () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-v2-runtime-'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let runtime: RoomV2Runtime | undefined
    try {
      expect(() => {
        runtime = new RoomV2Runtime(join(directory, 'missing-parent'), { messages: [], agents: [] })
      }).not.toThrow()
      expect(runtime?.getStatus()).toEqual({
        ready: false,
        legacyImport: null,
        errorCode: 'room_v2_storage_unavailable'
      })
      expect(() => runtime?.repository).toThrow('room_v2_unavailable')
      expect(JSON.stringify(log.mock.calls)).not.toContain(directory)
    } finally {
      runtime?.close()
      log.mockRestore()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('freezes automatic migration after success even when the managed Agent registry grows', () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-v2-runtime-'))
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    let runtime: RoomV2Runtime | undefined
    try {
      runtime = new RoomV2Runtime(directory, { messages: [], agents: [] })
      expect(runtime.getStatus().ready).toBe(true)
      runtime.close()
      runtime = undefined
      runtime = new RoomV2Runtime(directory, {
        messages: [],
        agents: [
          {
            id: 'new-agent',
            system: 'codex',
            displayName: 'New Agent',
            workspaceId: 'new-workspace',
            workspacePath: null,
            tabId: null,
            createdAt: NOW,
            lastOpenedAt: NOW
          }
        ]
      })
      expect(runtime.getStatus()).toMatchObject({ ready: true, legacyImport: { replayed: true } })
      expect(runtime.repository.listRooms()).toEqual([])
      expect(runtime.repository.getStats().imports).toBe(1)
    } finally {
      runtime?.close()
      info.mockRestore()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('creates room-v2.sqlite, imports once, and cold reopens without dispatch side effects', () => {
    const directory = mkdtempSync(join(tmpdir(), 'room-v2-runtime-'))
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      const source = { messages: [legacyMessage()], agents: [] }
      const first = new RoomV2Runtime(directory, source)
      expect(first.getStatus()).toMatchObject({
        ready: true,
        legacyImport: { replayed: false, eventCount: 1 }
      })
      first.close()

      const second = new RoomV2Runtime(directory, source)
      expect(second.getStatus()).toMatchObject({
        ready: true,
        legacyImport: { replayed: true, eventCount: 1 }
      })
      expect(second.repository.getStats()).toMatchObject({ events: 1, imports: 1, bindings: 0 })
      second.close()
    } finally {
      info.mockRestore()
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

function legacyMessage(): RoomMessage {
  return {
    schemaVersion: 1,
    id: 'legacy-message-1',
    idempotencyKey: 'legacy-message-key-1',
    roomId: 'room:workspace-1',
    workspaceId: 'workspace-1',
    sender: 'operator',
    body: 'legacy body',
    recipientAgentIds: ['agent-1'],
    deliveries: [{ recipientAgentId: 'agent-1', status: 'delivered', updatedAt: NOW }],
    createdAt: NOW,
    updatedAt: NOW
  }
}
