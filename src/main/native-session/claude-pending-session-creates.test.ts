import { mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ClaudePendingSessionCreates } from './claude-pending-session-creates'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

function directory() {
  const root = mkdtempSync(join(tmpdir(), 'claude-pending-create-'))
  directories.push(root)
  return root
}

it('retains an unsent reservation when an adapter closes', () => {
  const root = directory()
  const first = new ClaudePendingSessionCreates(() => root)
  first.add('session')
  first.close()
  expect(new ClaudePendingSessionCreates(() => root).has('session')).toBe(true)
})

it('consumes create mode once before dispatch and cannot restore it on restart', () => {
  const root = directory()
  const first = new ClaudePendingSessionCreates(() => root)
  first.add('session')
  expect(first.delete('session')).toBe(true)
  const restarted = new ClaudePendingSessionCreates(() => root)
  expect(restarted.has('session')).toBe(false)
  expect(restarted.delete('session')).toBe(false)
})

it('keeps provider ids inside the private directory and rejects replaced markers', () => {
  const root = directory()
  const store = new ClaudePendingSessionCreates(() => root)
  const id = '../../outside'
  store.add(id)
  const [name] = readdirSync(root)
  expect(name).toMatch(/^[a-f0-9]{64}$/)
  const marker = join(root, name)
  rmSync(marker)
  symlinkSync(root, marker, process.platform === 'win32' ? 'junction' : 'dir')
  expect(() => store.has(id)).toThrow('claude_pending_session_marker_invalid')
})
