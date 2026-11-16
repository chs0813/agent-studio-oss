import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { NativeCliTurnLedger } from './native-cli-turn-ledger'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})
function ledgerFile() {
  const dir = mkdtempSync(join(tmpdir(), 'cli-turn-ledger-'))
  dirs.push(dir)
  return join(dir, 'claude-turn-processes.json')
}
const binding = { agent: 'claude', sessionId: 's1', cwd: '/work', agentInstanceId: 'a1' }

it('proves exit after a restart only when every recorded child is gone', () => {
  const file = ledgerFile()
  const running = new Set([101, 102])
  const before = new NativeCliTurnLedger(
    () => file,
    (pid) => running.has(pid),
    'darwin'
  )
  before.started(binding, 101, 't1')
  before.started(binding, 102, 't2')
  before.closed('s1', 102)
  const after = new NativeCliTurnLedger(
    () => file,
    (pid) => running.has(pid),
    'darwin'
  )
  expect(after.previousRunState(binding)).toBe('unverifiable')
  running.delete(101)
  expect(after.previousRunState(binding)).toBe('exited')
})

it('stays unverifiable for an unknown session, another workspace, a missing pid and Windows', () => {
  const file = ledgerFile()
  const ledger = new NativeCliTurnLedger(
    () => file,
    () => false,
    'darwin'
  )
  expect(ledger.previousRunState(binding)).toBe('unverifiable')
  ledger.started(binding, 7, 't1')
  expect(ledger.previousRunState({ ...binding, cwd: '/other' })).toBe('unverifiable')
  expect(ledger.previousRunState({ ...binding, agentInstanceId: 'a2' })).toBe('unverifiable')
  expect(
    new NativeCliTurnLedger(
      () => file,
      () => false,
      'win32'
    ).previousRunState(binding)
  ).toBe('unverifiable')
  ledger.started(binding, undefined, 't2')
  expect(ledger.previousRunState(binding)).toBe('unverifiable')
})

it('treats a damaged ledger as no evidence', () => {
  const file = ledgerFile()
  writeFileSync(file, '{"s1":{"open":"x"}}')
  const ledger = new NativeCliTurnLedger(
    () => file,
    () => false,
    'darwin'
  )
  expect(ledger.previousRunState(binding)).toBe('unverifiable')
  ledger.started(binding, 9, 't1')
  expect(ledger.previousRunState(binding)).toBe('exited')
})
