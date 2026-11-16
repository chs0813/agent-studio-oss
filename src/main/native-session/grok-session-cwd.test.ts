import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { resolveGrokSessionCwd, resolveGrokSessionModel } from './grok-session-cwd'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function fixture(
  sessionId: string,
  cwd: string,
  group = encodeURIComponent(cwd),
  model?: unknown
): string {
  const root = mkdtempSync(join(tmpdir(), 'orca-grok-cwd-'))
  roots.push(root)
  mkdirSync(cwd, { recursive: true })
  const sessionDir = join(root, group, sessionId)
  mkdirSync(sessionDir, { recursive: true })
  writeFileSync(
    join(sessionDir, 'summary.json'),
    JSON.stringify({ info: { id: sessionId, cwd }, current_model_id: model })
  )
  return root
}

describe('resolveGrokSessionCwd', () => {
  it('reads the persisted selection, not a per-turn backend, and rejects unsafe ids', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'orca-grok-model-'))
    roots.push(cwd)
    const sessionsDir = fixture('session-1', cwd, encodeURIComponent(cwd), 'agent-gateway/auto')
    expect(resolveGrokSessionModel('session-1', sessionsDir)).toBe('agent-gateway/auto')
    expect(resolveGrokSessionModel('../session-1', sessionsDir)).toBeNull()
  })

  it.each([undefined, '', {}, 42])('does not infer a missing or invalid model from %s', (model) => {
    const cwd = mkdtempSync(join(tmpdir(), 'orca-grok-model-'))
    roots.push(cwd)
    const sessionsDir = fixture('session-1', cwd, encodeURIComponent(cwd), model)
    expect(resolveGrokSessionCwd('session-1', sessionsDir)).toBe(cwd)
    expect(resolveGrokSessionModel('session-1', sessionsDir)).toBeNull()
  })

  it('fails closed for duplicate identities with the same cwd but different models', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'orca-grok-model-'))
    roots.push(cwd)
    const sessionsDir = fixture('session-1', cwd, 'first', 'agent-gateway/auto')
    const duplicate = join(sessionsDir, 'second', 'session-1')
    mkdirSync(duplicate, { recursive: true })
    writeFileSync(
      join(duplicate, 'summary.json'),
      JSON.stringify({ info: { id: 'session-1', cwd }, current_model_id: 'grok-other' })
    )
    expect(resolveGrokSessionModel('session-1', sessionsDir)).toBeNull()
  })
  it('returns the unique persisted cwd for a valid session summary', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'orca-grok-workspace-'))
    roots.push(cwd)
    const sessionsDir = fixture('session-1', cwd)

    expect(resolveGrokSessionCwd('session-1', sessionsDir)).toBe(cwd)
  })

  it('fails closed when the same provider session resolves to different cwds', () => {
    const first = mkdtempSync(join(tmpdir(), 'orca-grok-workspace-a-'))
    const second = mkdtempSync(join(tmpdir(), 'orca-grok-workspace-b-'))
    roots.push(first, second)
    const sessionsDir = fixture('session-1', first, 'group-a')
    const duplicate = join(sessionsDir, 'group-b', 'session-1')
    mkdirSync(duplicate, { recursive: true })
    writeFileSync(
      join(duplicate, 'summary.json'),
      JSON.stringify({ info: { id: 'session-1', cwd: second } })
    )

    expect(resolveGrokSessionCwd('session-1', sessionsDir)).toBeNull()
  })

  it('rejects mismatched summaries and missing workspaces', () => {
    const missing = join(tmpdir(), 'orca-grok-missing-workspace')
    const sessionsDir = fixture('session-1', missing)
    rmSync(missing, { recursive: true, force: true })

    expect(resolveGrokSessionCwd('session-1', sessionsDir)).toBeNull()
  })
})
