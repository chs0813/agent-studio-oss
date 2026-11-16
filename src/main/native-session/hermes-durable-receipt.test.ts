import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { readHermesDurableReceipt, hermesReceiptDatabasePath } from './hermes-durable-receipt'

const directories: string[] = []
afterEach(() =>
  directories.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
)

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'hermes-receipt-'))
  directories.push(directory)
  const path = join(directory, 'state.db')
  const db = new Database(path)
  db.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT,
    content TEXT, finish_reason TEXT, tool_calls TEXT, active INTEGER DEFAULT 1)`)
  const add = (role: string, content: string, finish: string | null = null, session = 'stored') =>
    db
      .prepare('INSERT INTO messages(session_id, role, content, finish_reason) VALUES(?,?,?,?)')
      .run(session, role, content, finish)
  return { path, db, add, read: () => readHermesDurableReceipt(path, 'stored', 'unique-prompt') }
}

describe('Hermes durable receipt', () => {
  it('reads the exact historical terminal before the next user without borrowing a later answer', () => {
    const f = fixture()
    try {
      f.add('user', 'unique-prompt')
      f.add('assistant', 'original final', 'stop')
      f.add('user', 'later request')
      f.add('assistant', 'later final', 'stop')
      expect(f.read()).toBeNull()
      expect(readHermesDurableReceipt(f.path, 'stored', 'unique-prompt', 'historical')).toEqual({
        userRowId: 1,
        assistantRowId: 2,
        text: 'original final'
      })
    } finally {
      f.db.close()
    }
  })
  it.each(['tool', 'assistant'])(
    'does not certify an unfinished historical %s tail from a later stop',
    (role) => {
      const f = fixture()
      try {
        f.add('user', 'unique-prompt')
        f.add(role, 'unfinished', role === 'assistant' ? 'incomplete' : null)
        f.add('user', 'later request')
        f.add('assistant', 'later final', 'stop')
        expect(readHermesDurableReceipt(f.path, 'stored', 'unique-prompt', 'historical')).toBeNull()
      } finally {
        f.db.close()
      }
    }
  )
  it('recognizes an exact typed failed-turn boundary without treating it as an answer', () => {
    const f = fixture()
    try {
      f.db.exec('ALTER TABLE messages ADD COLUMN display_kind TEXT')
      f.add('user', 'unique-prompt')
      const failed = f.add(
        'assistant',
        'Your request was not processed. Send it again if you still want me to carry it out.'
      )
      f.db
        .prepare('UPDATE messages SET display_kind=? WHERE id=?')
        .run('failed_turn', failed.lastInsertRowid)
      expect(f.read()).toMatchObject({
        terminalFailure: true,
        text: '',
        userRowId: 1,
        assistantRowId: 2
      })
      expect(
        readHermesDurableReceipt(f.path, 'stored', 'unique-prompt', 'historical', {
          userRowId: 1,
          assistantRowId: 2
        })
      ).toMatchObject({ terminalFailure: true, text: '', assistantRowId: 2 })
      f.add('user', 'another request')
      expect(f.read()).toBeNull()
    } finally {
      f.db.close()
    }
  })
  it('requires the exact current user prompt and a durable terminal assistant', () => {
    const f = fixture()
    try {
      f.add('user', 'previous-prompt')
      f.add('assistant', 'old', 'stop')
      expect(f.read()).toBeNull()
      f.add('user', 'unique-prompt')
      f.add('assistant', 'partial', 'incomplete')
      expect(f.read()).toBeNull()
      f.add('assistant', 'current final', 'stop')
      expect(f.read()).toMatchObject({ text: 'current final', userRowId: 3, assistantRowId: 5 })
    } finally {
      f.db.close()
    }
  })

  it.each(['length', 'error', 'verification_required', 'verify_hook_continue', 'tool_calls', null])(
    'does not claim a provisional or missing finish reason: %s',
    (finish) => {
      const f = fixture()
      try {
        f.add('user', 'unique-prompt')
        f.add('assistant', 'not final', finish)
        expect(f.read()).toBeNull()
      } finally {
        f.db.close()
      }
    }
  )

  it('rejects duplicate prompts, later users, tools and another session', () => {
    const f = fixture()
    try {
      f.add('user', 'unique-prompt', null, 'other')
      f.add('assistant', 'wrong', 'stop', 'other')
      expect(f.read()).toBeNull()
      f.add('user', 'unique-prompt')
      f.add('assistant', 'OK', 'stop')
      f.db.exec("UPDATE messages SET tool_calls='[]' WHERE role='assistant'")
      expect(f.read()).toBeNull()
      f.db.exec('UPDATE messages SET tool_calls=NULL')
      f.add('user', 'unrelated')
      expect(f.read()).toBeNull()
      f.add('user', 'unique-prompt')
      f.add('assistant', 'duplicate', 'stop')
      expect(() => f.read()).toThrow('hermes_receipt_ambiguous_prompt')
    } finally {
      f.db.close()
    }
  })

  it('never creates a missing provider database', () => {
    const directory = mkdtempSync(join(tmpdir(), 'hermes-receipt-'))
    directories.push(directory)
    expect(() =>
      readHermesDurableReceipt(join(directory, 'missing.db'), 'stored', 'prompt')
    ).toThrow()
  })

  it('accepts an ordinary tool round followed by a separate verified final answer', () => {
    const f = fixture()
    try {
      f.add('user', 'unique-prompt')
      f.add('assistant', 'calling tool', 'tool_calls')
      f.db.exec("UPDATE messages SET tool_calls='[]' WHERE role='assistant'")
      f.add('tool', 'tool result')
      expect(f.read()).toBeNull()
      f.add('assistant', 'verified after tool', 'stop')
      expect(f.read()?.text).toBe('verified after tool')
    } finally {
      f.db.close()
    }
  })

  it('rejects an incompatible schema before the first marked user row exists', () => {
    const f = fixture()
    try {
      f.db.exec('ALTER TABLE messages DROP COLUMN finish_reason')
      expect(() => f.read()).toThrow()
    } finally {
      f.db.close()
    }
  })

  it('keeps profile database paths bounded to the selected native owner', () => {
    expect(hermesReceiptDatabasePath('/custom', 'research')).toBe(
      '/custom/profiles/research/state.db'
    )
    expect(hermesReceiptDatabasePath('/custom/profiles/research', 'research')).toBe(
      '/custom/profiles/research/state.db'
    )
    expect(hermesReceiptDatabasePath('/custom', null)).toBe('/custom/state.db')
    expect(hermesReceiptDatabasePath('/custom/profiles/research', 'Default')).toBe(
      '/custom/state.db'
    )
    expect(() => hermesReceiptDatabasePath('/custom', '../escape')).toThrow()
  })
  it('verifies SDK row addresses across its budget-summary user without trusting the tail', () => {
    const f = fixture()
    try {
      f.add('user', 'unique-prompt')
      f.add('tool', 'last tool result')
      f.add('user', 'SDK iteration summary request')
      f.add('assistant', '{"artifactPath":"outputs/stage-report.json"}')
      expect(f.read()).toBeNull()
      const address = { userRowId: 1, assistantRowId: 4 }
      expect(
        readHermesDurableReceipt(f.path, 'stored', 'unique-prompt', undefined, address)
      ).toEqual({
        ...address,
        text: '{"artifactPath":"outputs/stage-report.json"}'
      })
      f.add('user', 'later unrelated prompt')
      f.add('assistant', 'background review', 'stop')
      expect(
        readHermesDurableReceipt(f.path, 'stored', 'unique-prompt', undefined, address)?.text
      ).toContain('stage-report.json')
    } finally {
      f.db.close()
    }
  })

  it('rejects mismatched, inactive, non-assistant or tool-bearing receipt addresses', () => {
    const f = fixture()
    try {
      f.add('user', 'unique-prompt')
      f.add('assistant', 'summary')
      const read = (userRowId: number, assistantRowId: number) =>
        readHermesDurableReceipt(f.path, 'stored', 'unique-prompt', undefined, {
          userRowId,
          assistantRowId
        })
      expect(read(2, 2)).toBeNull()
      expect(read(1, 1)).toBeNull()
      expect(read(1, 99)).toBeNull()
      f.db.exec('UPDATE messages SET active=0 WHERE id=2')
      expect(read(1, 2)).toBeNull()
      f.db.exec("UPDATE messages SET active=1, tool_calls='[]' WHERE id=2")
      expect(read(1, 2)).toBeNull()
      f.db.exec("UPDATE messages SET tool_calls=NULL, content='' WHERE id=2")
      expect(read(1, 2)).toBeNull()
      f.db.prepare('UPDATE messages SET content=? WHERE id=2').run('x'.repeat(12001))
      expect(() => read(1, 2)).toThrow('hermes_receipt_reply_limit')
    } finally {
      f.db.close()
    }
  })

  it('requires the exact current user prompt and a durable terminal assistant', () => {
    const f = fixture()
    try {
      f.add('user', 'previous-prompt')
      f.add('assistant', 'old', 'stop')
      expect(f.read()).toBeNull()
      f.add('user', 'unique-prompt')
      f.add('assistant', 'partial', 'incomplete')
      expect(f.read()).toBeNull()
      f.add('assistant', 'current final', 'stop')
      expect(f.read()).toMatchObject({ text: 'current final', userRowId: 3, assistantRowId: 5 })
    } finally {
      f.db.close()
    }
  })

  it.each(['length', 'error', 'verification_required', 'verify_hook_continue', 'tool_calls', null])(
    'does not claim a provisional or missing finish reason: %s',
    (finish) => {
      const f = fixture()
      try {
        f.add('user', 'unique-prompt')
        f.add('assistant', 'not final', finish)
        expect(f.read()).toBeNull()
      } finally {
        f.db.close()
      }
    }
  )

  it('rejects duplicate prompts, later users, tools and another session', () => {
    const f = fixture()
    try {
      f.add('user', 'unique-prompt', null, 'other')
      f.add('assistant', 'wrong', 'stop', 'other')
      expect(f.read()).toBeNull()
      f.add('user', 'unique-prompt')
      f.add('assistant', 'OK', 'stop')
      f.db.exec("UPDATE messages SET tool_calls='[]' WHERE role='assistant'")
      expect(f.read()).toBeNull()
      f.db.exec('UPDATE messages SET tool_calls=NULL')
      f.add('user', 'unrelated')
      expect(f.read()).toBeNull()
      f.add('user', 'unique-prompt')
      f.add('assistant', 'duplicate', 'stop')
      expect(() => f.read()).toThrow('hermes_receipt_ambiguous_prompt')
    } finally {
      f.db.close()
    }
  })

  it('never creates a missing provider database', () => {
    const directory = mkdtempSync(join(tmpdir(), 'hermes-receipt-'))
    directories.push(directory)
    expect(() =>
      readHermesDurableReceipt(join(directory, 'missing.db'), 'stored', 'prompt')
    ).toThrow()
  })

  it('accepts an ordinary tool round followed by a separate verified final answer', () => {
    const f = fixture()
    try {
      f.add('user', 'unique-prompt')
      f.add('assistant', 'calling tool', 'tool_calls')
      f.db.exec("UPDATE messages SET tool_calls='[]' WHERE role='assistant'")
      f.add('tool', 'tool result')
      expect(f.read()).toBeNull()
      f.add('assistant', 'verified after tool', 'stop')
      expect(f.read()?.text).toBe('verified after tool')
    } finally {
      f.db.close()
    }
  })

  it('rejects an incompatible schema before the first marked user row exists', () => {
    const f = fixture()
    try {
      f.db.exec('ALTER TABLE messages DROP COLUMN finish_reason')
      expect(() => f.read()).toThrow()
    } finally {
      f.db.close()
    }
  })

  it('keeps profile database paths bounded to the selected native owner', () => {
    expect(hermesReceiptDatabasePath('/custom', 'research')).toBe(
      '/custom/profiles/research/state.db'
    )
    expect(hermesReceiptDatabasePath('/custom/profiles/research', 'research')).toBe(
      '/custom/profiles/research/state.db'
    )
    expect(hermesReceiptDatabasePath('/custom', null)).toBe('/custom/state.db')
    expect(hermesReceiptDatabasePath('/custom/profiles/research', 'Default')).toBe(
      '/custom/state.db'
    )
    expect(() => hermesReceiptDatabasePath('/custom', '../escape')).toThrow()
  })
})
