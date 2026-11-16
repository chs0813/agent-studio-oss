import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { CodexAppServerAdapter } from './codex-app-server'

describe.skipIf(process.env.ORCA_REAL_CODEX_CONTEXT_TEST !== '1')(
  'Codex app-server current-context semantics',
  () => {
    it('compares consecutive turn usage from one isolated low-tier thread', async () => {
      const cwd = mkdtempSync(join(tmpdir(), 'agent-studio-codex-context-'))
      const adapter = new CodexAppServerAdapter()
      const events: NativeSessionEvent[] = []
      const unsubscribe = adapter.onEvent((event) => events.push(event))
      try {
        const created = await adapter.createSession({
          agent: 'codex',
          sessionId: 'pending',
          cwd,
          model: 'gpt-6-luna'
        })
        const binding = {
          agent: 'codex' as const,
          sessionId: created.runtimeSessionId,
          cwd,
          model: 'gpt-6-luna'
        }
        const samples: { used: number; input: number | null; total: number }[] = []
        for (const prompt of [
          '仅回复 FIRST_CONTEXT_PROBE，不调用工具。',
          '仅回复 SECOND_CONTEXT_PROBE，不调用工具。'
        ]) {
          const receipt = await adapter.sendWithReceipt(binding, prompt)
          await expect
            .poll(
              () =>
                events.some(
                  (event) =>
                    event.binding.sessionId === binding.sessionId &&
                    event.lifecycle?.turnId === receipt.turnId &&
                    event.lifecycle.state === 'completed'
                ),
              { timeout: 120_000, interval: 500 }
            )
            .toBe(true)
          const usage = adapter.getContext(binding).contextUsage
          if (!usage?.contextWindowTokens || !usage.inputTokens) {
            throw new Error('Codex did not publish bounded latest-turn context usage')
          }
          samples.push({
            used: usage.usedTokens,
            input: usage.inputTokens,
            total: usage.contextWindowTokens
          })
        }
        expect(samples).toHaveLength(2)
        expect(samples[1]?.input).toBeGreaterThan(samples[0]?.input ?? 0)
        expect(samples[1]?.used).toBeGreaterThan(samples[0]?.used ?? 0)
      } finally {
        unsubscribe()
        await adapter.close()
        rmSync(cwd, { recursive: true })
      }
    }, 300_000)
  }
)
