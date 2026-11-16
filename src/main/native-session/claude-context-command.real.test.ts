import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { readClaudeContextCommand } from './claude-context-command'
import { prepareClaudeNativeTurn, resolveNativeCliCommand } from './native-cli-session-launch'

it.skipIf(process.env.ORCA_REAL_CLAUDE_CONTEXT_TEST !== '1')(
  'reads Claude-native current context for an existing native session',
  async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'studio-claude-context-'))
    const binding = {
      agent: 'claude' as const,
      sessionId: randomUUID(),
      cwd
    }
    try {
      const prepared = await prepareClaudeNativeTurn({
        binding,
        text: 'Reply only CONTEXT_PROBE_OK.',
        initialTurn: true,
        hasLaunchOverride: false
      })
      if (!prepared) {
        throw new Error('Claude turn preparation failed')
      }
      const result = await runProcess({
        program: resolveNativeCliCommand('claude'),
        args: prepared.args,
        cwd,
        env: prepared.env,
        timeoutMs: 60_000,
        maxOutputBytes: 128 * 1024
      })
      expect(result.code).toBe(0)
      const context = await readClaudeContextCommand(binding)
      expect(context).toMatchObject({
        measurement: 'current_context',
        source: 'claude_context_command',
        providerExact: false,
        contextWindowTokens: expect.any(Number),
        reportedPercentage: expect.any(Number)
      })
      expect(context?.usedTokens).toBeGreaterThan(0)
    } finally {
      await rm(cwd, { recursive: true, force: true })
    }
  },
  90_000
)
