import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { readOpenClawSqliteSessionLifecycle } from './openclaw-sqlite-transcript-history'
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})
describe('native OpenClaw lifecycle authority', () => {
  it.each([null, 1234])(
    'reads native ID and archive state from the original session node (%s)',
    (archivedAt) => {
      const root = mkdtempSync(join(tmpdir(), 'openclaw-lifecycle-'))
      roots.push(root)
      const dir = join(root, 'agents', 'main', 'agent')
      mkdirSync(dir, { recursive: true })
      const db = new DatabaseSync(join(dir, 'openclaw-agent.sqlite'))
      db.exec(
        'CREATE TABLE session_nodes(session_key TEXT,current_session_id TEXT,entry_valid INTEGER,archived_at INTEGER)'
      )
      db.prepare('INSERT INTO session_nodes VALUES(?,?,1,?)').run(
        'agent:main:existing',
        'native-uuid',
        archivedAt
      )
      db.prepare('INSERT INTO session_nodes VALUES(?,?,0,NULL)').run(
        'agent:main:invalid',
        'stale-uuid'
      )
      db.close()
      expect(readOpenClawSqliteSessionLifecycle(root, 'agent:main:existing')).toEqual({
        sessionId: 'native-uuid',
        providerArchived: archivedAt !== null
      })
      expect(readOpenClawSqliteSessionLifecycle(root, 'agent:main:invalid')).toBeNull()
      expect(readOpenClawSqliteSessionLifecycle(root, 'agent:main:missing')).toBeNull()
      expect(readOpenClawSqliteSessionLifecycle(root, 'agent:../other:escape')).toBeNull()
      const readonly = new DatabaseSync(join(dir, 'openclaw-agent.sqlite'), { readOnly: true })
      expect(readonly.prepare('SELECT COUNT(*) AS count FROM session_nodes').get()?.count).toBe(2)
      readonly.close()
    }
  )
})
