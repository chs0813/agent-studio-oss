import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EaselNativeExportTools } from './easel-native-export-tools'
import type { ManagedAgentInstance, ManagedAgentSystem } from '../../shared/managed-agent-types'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'

const fields = {
  mode: 'roi',
  inputPath: 'inputs/campaigns.json',
  outputPath: 'outputs/roi.json',
  sourceDescription: 'User supplied fixture, not verified account data'
}

describe('Easel offline attribution shared native entry', () => {
  it.each<ManagedAgentSystem>(['claude', 'codex', 'grok', 'hermes', 'openclaw'])(
    'shares the public request while retaining native exposure policy for %s',
    async (system) => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), 'easel-attribution-')))
      try {
        const agent: ManagedAgentInstance = {
          id: 'fixture-agent',
          system,
          displayName: 'Fixture',
          workspaceId: 'fixture-workspace',
          workspacePath: root,
          createdAt: '2026-10-11T00:00:00Z',
          lastOpenedAt: null,
          tabId: null,
          providerSession: { key: 'session_id', id: 'fixture-session' }
        }
        const convert = vi.fn(async () => ({ ok: true as const, value: { accepted: true } }))
        const factory = new EaselNativeExportTools({
          available: () => true,
          getAgent: () => agent,
          resolveContext: async () => ({ path: root, executionHostId: 'local' }),
          convert
        })
        const binding = {
          agent: system,
          managedAgentId: agent.id,
          sessionId: 'fixture-session',
          cwd: root
        }
        const request = easelContentWriteSchema.parse({ ...fields, operation: 'attribution.run' })
        const tools = factory.resolve(binding)
        if (system !== 'codex' && system !== 'claude') {
          expect(tools).toBeUndefined()
          factory.dispose()
          return
        }
        expect(tools?.definitions.some((tool) => tool.name === 'easel_attribution')).toBe(true)
        const result = await tools?.execute({
          binding,
          tool: 'easel_attribution',
          arguments: fields,
          turnId: 'fixture-turn',
          callId: 'fixture-call',
          isCurrent: () => true
        })
        expect(result?.success).toBe(true)
        expect(convert).toHaveBeenCalledWith(request, `path:${root}`)
        await factory.dispose()
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    }
  )

  it('rejects traversal, unexpected provider configuration and invalid numeric options', () => {
    for (const extra of [
      { inputPath: '../secrets.json' },
      { outputPath: 'outputs/_schedule.json' },
      { outputPath: 'outputs/production-records/receipt.json' },
      { outputPath: 'inputs/report.json' },
      { provider: 'paid' },
      { mode: 'score', topPct: true },
      { mode: 'roi', topPct: 50 },
      { mode: 'comments', metric: 'likes' },
      { sourceDescription: '' }
    ]) {
      expect(
        easelContentWriteSchema.safeParse({ ...fields, ...extra, operation: 'attribution.run' })
          .success
      ).toBe(false)
    }
  })
})
