import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  acpPreviousRunState,
  configureAcpProcessLedger,
  trackAcpProcess
} from './acp-process-ledger'

const binding = { agent: 'antigravity', sessionId: 'agy-1', cwd: '/work/root' } as const

describe.skipIf(process.platform === 'win32')('acp process ledger', () => {
  it('proves a session exited once its recorded process is gone', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'acp-ledger-')), 'l.json')
    configureAcpProcessLedger(() => file)
    expect(acpPreviousRunState({ ...binding })).toBe('unverifiable')
    const child = Object.assign(new EventEmitter(), { pid: process.pid })
    trackAcpProcess({ ...binding }, child)
    // This test process is alive, so the recorded pid still counts as running.
    expect(acpPreviousRunState({ ...binding })).toBe('unverifiable')
    child.emit('close')
    expect(acpPreviousRunState({ ...binding })).toBe('exited')
    expect(acpPreviousRunState({ ...binding, cwd: '/elsewhere' })).toBe('unverifiable')
  })

  it('treats a dead pid left by a crashed run as exited', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'acp-ledger-')), 'l.json')
    configureAcpProcessLedger(() => file)
    const child = Object.assign(new EventEmitter(), { pid: 2 ** 22 + 12345 })
    trackAcpProcess({ ...binding, sessionId: 'agy-2' }, child)
    expect(acpPreviousRunState({ ...binding, sessionId: 'agy-2' })).toBe('exited')
  })
})
