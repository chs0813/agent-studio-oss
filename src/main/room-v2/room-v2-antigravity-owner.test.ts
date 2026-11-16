import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveAntigravityOwner } from './room-v2-antigravity-owner'

describe('resolveAntigravityOwner', () => {
  const home = mkdtempSync(join(tmpdir(), 'agy-acp-home-'))
  mkdirSync(join(home, 'conversations'))
  writeFileSync(join(home, 'conversations', 'conv-1.db'), '')

  it('proves a conversation by its database in the server home', () => {
    const root = realpathSync(home)
    expect(resolveAntigravityOwner(home, { key: 'session_id', id: 'conv-1' })).toEqual({
      root,
      profile: null,
      store: join(root, 'conversations', 'conv-1.db')
    })
  })

  it('rejects missing conversations and ids that name a path', () => {
    expect(() => resolveAntigravityOwner(home, { key: 'session_id', id: 'conv-2' })).toThrow(
      'room_native_session_missing'
    )
    expect(() => resolveAntigravityOwner(home, { key: 'session_id', id: '../conv-1' })).toThrow(
      'room_native_session_invalid'
    )
  })
})
