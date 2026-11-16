import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AI_VAULT_AGENT_SOURCES } from './session-scanner-agent-sources'
import { codexHistoryDirs, isCodexArchivedTranscript } from './session-scanner-codex-paths'

describe('original Codex history locations', () => {
  it('pairs explicit, additional and WSL runtime homes without scanning the whole home', () => {
    const wslHome = '/home/ada'
    const source = AI_VAULT_AGENT_SOURCES.codex
    if (!source) {
      throw new Error('Codex history source missing')
    }
    const rootDirs = source.rootDirs(
      {
        codexSessionsDir: '/custom/sessions',
        additionalCodexSessionsDirs: ['/custom/sessions', '/runtime/sessions']
      },
      [wslHome]
    )
    expect(rootDirs).toEqual([
      '/custom/sessions',
      '/custom/archived_sessions',
      join(wslHome, '.codex', 'sessions'),
      join(wslHome, '.codex', 'archived_sessions'),
      join(wslHome, '.local/share/orca/codex-runtime-home/home/sessions'),
      join(wslHome, '.local/share/orca/codex-runtime-home/home/archived_sessions'),
      '/runtime/sessions',
      '/runtime/archived_sessions'
    ])
    expect(codexHistoryDirs(['/custom/sessions', '/custom/sessions'])).toHaveLength(2)
  })
  it.each([
    ['/custom/archived_sessions/rollout.jsonl', true],
    ['C:\\Users\\Ada\\.codex\\archived_sessions\\rollout.jsonl', true],
    ['\\\\wsl$\\Ubuntu\\home\\ada\\.codex\\archived_sessions\\rollout.jsonl', true],
    ['/archived_sessions/custom/sessions/2026/rollout.jsonl', false],
    ['/custom/sessions/2026/rollout.jsonl', false]
  ])('reads original archive state from %s', (path, archived) => {
    expect(isCodexArchivedTranscript(path)).toBe(archived)
  })
})
