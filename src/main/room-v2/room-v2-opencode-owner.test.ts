import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { resolveOpenCodeOwner } from './room-v2-opencode-owner'

it('checks the native database and rejects foreign or mismatched session locators', () => {
  const home = mkdtempSync(join(tmpdir(), 'opencode-owner-'))
  try {
    const root = realpathSync(home)
    const store = join(root, 'opencode.db')
    const db = new Database(store)
    try {
      db.exec(
        "CREATE TABLE session (id TEXT PRIMARY KEY); INSERT INTO session VALUES ('ses_valid')"
      )
    } finally {
      db.close()
    }
    const session = { key: 'session_id', id: 'ses_valid' } as const
    expect(
      resolveOpenCodeOwner(home, { ...session, transcriptPath: `${store}#ses_valid` })
    ).toEqual({
      root,
      profile: null,
      store
    })
    expect(() =>
      resolveOpenCodeOwner(home, { ...session, transcriptPath: `${store}#ses_other` })
    ).toThrow('room_native_source_outside_owner')
    expect(() => resolveOpenCodeOwner(home, { ...session, id: 'ses_missing' })).toThrow(
      'room_native_session_missing'
    )
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
