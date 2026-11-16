// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { syncNativeArchive } from './agent-session-archive-state'
import type { UnifiedSessionEntry } from './types'

const base: UnifiedSessionEntry = {
  id: 'row-one',
  source: 'aiVault',
  system: 'codex',
  sessionId: 'native-sid',
  runId: null,
  title: 'Conversation',
  cwd: '/workspace',
  branch: null,
  model: null,
  createdAt: null,
  modifiedAt: null,
  messageCount: 2,
  totalTokens: 0,
  resumability: 'readonly',
  running: false,
  canResume: true,
  canFocus: false,
  focusSource: 'external_discovered',
  paneKey: null,
  tabId: null,
  pinned: false,
  sourcePath: null,
  transport: null,
  resume: {
    agent: 'codex',
    sessionId: 'native-sid',
    messageCount: 2,
    cwd: '/workspace',
    codexHome: '/home/codex',
    executionHostId: 'local',
    resumeCommand: '',
    filePath: '/home/codex/sessions/rollout.jsonl',
    providerArchived: false
  }
}

function stubMutation(result: Promise<unknown> = Promise.resolve({})) {
  const mutate = vi.fn().mockReturnValue(result)
  vi.stubGlobal('api', { aiVault: { setSessionArchived: mutate } })
  return mutate
}

afterEach(() => vi.unstubAllGlobals())

describe('Studio archive carried into the original system', () => {
  it('archives and restores a Codex session in its own home', async () => {
    const mutate = stubMutation()
    expect(await syncNativeArchive([base], true)).toBe(0)
    expect(mutate).toHaveBeenCalledWith({
      agent: 'codex',
      sessionId: 'native-sid',
      filePath: '/home/codex/sessions/rollout.jsonl',
      codexHome: '/home/codex',
      executionHostId: 'local',
      archived: true
    })
  })

  it('uses the runtime owner for WorkBuddy and the transcript owner for Hermes', async () => {
    const mutate = stubMutation()
    const nativeArchive = {
      agent: 'workbuddy' as const,
      sessionId: 'wb',
      executionHostId: 'local' as const,
      filePath: '/original/workbuddy.db',
      archived: true
    }
    const hermes: UnifiedSessionEntry = {
      ...base,
      system: 'hermes',
      resume: base.resume
        ? {
            ...base.resume,
            agent: 'hermes',
            codexHome: null,
            providerArchiveAvailable: true,
            providerArchived: true
          }
        : null
    }
    await syncNativeArchive(
      [{ ...base, source: 'runtime', system: 'workbuddy', nativeArchive }, hermes],
      false
    )
    expect(mutate).toHaveBeenCalledWith({ ...nativeArchive, archived: false })
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({ agent: 'hermes', archived: false })
    )
  })

  it('leaves live sessions, settled sessions and systems without an archive alone', async () => {
    const mutate = stubMutation()
    await syncNativeArchive(
      [
        { ...base, running: true },
        base,
        {
          ...base,
          system: 'claude',
          resume: base.resume ? { ...base.resume, agent: 'claude' } : null
        }
      ],
      false
    )
    expect(mutate).not.toHaveBeenCalled()
  })

  it('counts a session its system refused without stopping the rest', async () => {
    const mutate = vi.fn().mockRejectedValueOnce(new Error('locked')).mockResolvedValueOnce({})
    vi.stubGlobal('api', { aiVault: { setSessionArchived: mutate } })
    expect(await syncNativeArchive([base, { ...base, id: 'two', sessionId: 'two' }], true)).toBe(1)
    expect(mutate).toHaveBeenCalledTimes(2)
  })
})
