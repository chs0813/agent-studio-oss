import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GrokAcpSessionAdapter } from './grok-acp'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { NativeSessionSpawn } from './native-session-process'

const roots: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function fixture(model: unknown = 'agent-gateway/auto') {
  const root = mkdtempSync(join(tmpdir(), 'studio-grok-runtime-facts-'))
  roots.push(root)
  vi.stubEnv('GROK_HOME', root)
  const sessionId = 'persisted-report-session'
  const cwd = join(root, 'workspace')
  const group = join(root, 'sessions', encodeURIComponent(cwd))
  const directory = join(group, sessionId)
  mkdirSync(cwd)
  mkdirSync(directory, { recursive: true })
  const path = join(directory, 'summary.json')
  const writeModel = (value: unknown) =>
    writeFileSync(path, JSON.stringify({ info: { id: sessionId, cwd }, current_model_id: value }))
  writeModel(model)
  const spawnProcess = vi.fn<NativeSessionSpawn>(() => {
    throw new Error('Reading facts must not launch a provider')
  })
  const adapter: NativeSessionAdapter = new GrokAcpSessionAdapter({
    spawnProcess,
    sandboxProfile: 'read-only'
  })
  return { root, sessionId, cwd, path, directory, writeModel, spawnProcess, adapter }
}

describe('Grok provider-owned persisted model report', () => {
  it('reports the persisted Auto selection without claiming a backend or native policies', () => {
    const { sessionId, adapter, spawnProcess } = fixture()
    const facts = adapter.getRuntimeFacts?.(sessionId)
    expect(facts).toEqual({
      sessionId,
      source: 'session.summary',
      observedAt: expect.any(String),
      model: 'agent-gateway/auto',
      modelProvider: null,
      approvalPolicy: null,
      sandbox: null
    })
    expect(Number.isNaN(Date.parse(facts?.observedAt ?? ''))).toBe(false)
    expect(spawnProcess).not.toHaveBeenCalled()
  })

  it('rereads current provider data, does not retain a caller mutation, and works after restart', async () => {
    const { sessionId, adapter, writeModel, spawnProcess } = fixture()
    const facts = adapter.getRuntimeFacts?.(sessionId)
    if (facts) {
      facts.model = 'caller-mutation'
    }
    expect(adapter.getRuntimeFacts?.(sessionId)?.model).toBe('agent-gateway/auto')
    writeModel('other-persisted-model')
    expect(adapter.getRuntimeFacts?.(sessionId)?.model).toBe('other-persisted-model')
    await adapter.close()
    const restarted: NativeSessionAdapter = new GrokAcpSessionAdapter({ spawnProcess })
    expect(restarted.getRuntimeFacts?.(sessionId)?.model).toBe('other-persisted-model')
    expect(spawnProcess).not.toHaveBeenCalled()
    await restarted.close()
  })

  it.each([undefined, null, '', '  ', {}, 42])('keeps an unreported model %s unknown', (model) => {
    const { sessionId, adapter, writeModel, spawnProcess } = fixture()
    writeModel(model)
    expect(adapter.getRuntimeFacts?.(sessionId)).toBeNull()
    expect(spawnProcess).not.toHaveBeenCalled()
  })

  it('does not substitute an absent, corrupt, or unsafe session with another report', () => {
    const { sessionId, adapter, path, spawnProcess } = fixture()
    expect(adapter.getRuntimeFacts?.('other-session')).toBeNull()
    expect(adapter.getRuntimeFacts?.(`../${sessionId}`)).toBeNull()
    writeFileSync(path, '{')
    expect(adapter.getRuntimeFacts?.(sessionId)).toBeNull()
    expect(spawnProcess).not.toHaveBeenCalled()
  })

  it('uses the existing resolver to reject ambiguous persisted identity', () => {
    const { sessionId, adapter, root, cwd, spawnProcess } = fixture()
    const other = join(root, 'sessions', 'other-group', sessionId)
    mkdirSync(other, { recursive: true })
    writeFileSync(
      join(other, 'summary.json'),
      JSON.stringify({ info: { id: sessionId, cwd }, current_model_id: 'other-model' })
    )
    expect(adapter.getRuntimeFacts?.(sessionId)).toBeNull()
    expect(spawnProcess).not.toHaveBeenCalled()
  })
})
