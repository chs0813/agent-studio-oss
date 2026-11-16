import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { _resetTracerForTests, setActiveSink } from '../observability/tracer'
import { RoomV2RegistryContextResolver } from './room-v2-registry-context'

it.each(['header', 'schema'] as const)(
  'diagnoses an invalid Codex %s without private content',
  (fault) => {
    const root = mkdtempSync(join(tmpdir(), 'room-owner-diagnostic-'))
    const records: unknown[] = []
    setActiveSink({ push: (record) => records.push(record), flush: () => {}, close: () => {} })
    try {
      mkdirSync(join(root, 'sessions'))
      const transcript = join(root, 'sessions', 'anchor.jsonl')
      writeFileSync(transcript, 'private-invalid-json\n')
      const db = new Database(join(root, 'state_5.sqlite'))
      if (fault === 'header') {
        db.exec('CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT)')
        db.prepare('INSERT INTO threads VALUES (?, ?)').run('anchor', transcript)
      }
      db.close()
      const resolver = new RoomV2RegistryContextResolver({
        listAgents: () => [
          {
            id: 'private-agent-name',
            system: 'codex',
            displayName: 'Private',
            workspaceId: 'local',
            workspacePath: root,
            createdAt: '2026-10-07T00:00:00Z',
            lastOpenedAt: null,
            tabId: null,
            providerSession: { key: 'session_id', id: 'anchor', transcriptPath: transcript }
          }
        ],
        isLocalWorkspace: () => true,
        resolveNativeOwner: () => ({ provider: 'codex', home: root, profile: null })
      })
      expect(resolver.resolve('private-agent-name')).toBeNull()
      const serialized = JSON.stringify(records)
      expect(serialized).toContain('room.native_context')
      expect(serialized).toContain(
        fault === 'header' ? 'room_native_header_invalid' : 'room_native_codex_store_incompatible'
      )
      expect(serialized).not.toContain(root)
      expect(serialized).not.toContain('private-agent-name')
      expect(serialized).not.toContain('private-invalid-json')
    } finally {
      _resetTracerForTests()
      rmSync(root, { recursive: true, force: true })
    }
  }
)
