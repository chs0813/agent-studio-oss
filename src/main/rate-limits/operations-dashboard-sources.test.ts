import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readEvolveStats } from '../studio-knowledge/evolve-command-client'
import { getDashboardSources } from './operations-dashboard-sources'

vi.mock('../studio-knowledge/evolve-command-client', () => ({ readEvolveStats: vi.fn() }))
const generatedAt = '2026-11-01T06:39:45.035152+00:00'
beforeEach(() => {
  vi.mocked(readEvolveStats).mockResolvedValue({
    schema_version: 'evolve-api.v1',
    ok: true,
    result: { as_of: generatedAt, knowledge: { pending: 4 }, health: {} }
  })
})
describe('original dashboard sources', () => {
  it('reads Evolve stats from its CLI while retaining the existing dashboard link', async () => {
    const result = await getDashboardSources()
    expect(result.evolve).toEqual({
      name: 'Agent Evolve',
      url: 'http://127.0.0.1:8766/',
      sourceUpdatedAt: generatedAt,
      status: 'available'
    })
    expect(readEvolveStats).toHaveBeenCalledWith()
    expect(result.evolve).not.toHaveProperty('knowledge')
  })
  it.each(['timeout', 'empty', 'unavailable', 'invalid'] as const)(
    'preserves the upstream %s failure',
    async (code) => {
      vi.mocked(readEvolveStats).mockResolvedValue({
        schema_version: 'evolve-api.v1',
        ok: false,
        error: { code }
      })
      const result = await getDashboardSources()
      expect(result.evolve.sourceUpdatedAt).toBeNull()
      expect(result.evolve.status).toBe(
        code === 'invalid' || code === 'empty' ? 'invalid_response' : 'unreachable'
      )
    }
  )
  it('leaves unknown timestamps unknown instead of replacing them with the Studio clock', async () => {
    vi.mocked(readEvolveStats).mockResolvedValue({
      schema_version: 'evolve-api.v1',
      ok: true,
      result: { as_of: 'invalid' }
    })
    expect((await getDashboardSources()).evolve.status).toBe('invalid_response')
  })
})
