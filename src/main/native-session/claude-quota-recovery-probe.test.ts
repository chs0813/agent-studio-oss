import { beforeEach, expect, it, vi } from 'vitest'
import { readClaudeQuotaCredentials } from './claude-quota-identity'
import { fetchClaudeOAuthUsage } from '../rate-limits/claude-oauth-usage-request'
import { nativeQuotaIdentity } from './native-quota-identity'
import { probeClaudeQuotaRecovery } from './claude-quota-recovery-probe'
vi.mock('./claude-quota-identity', () => ({ readClaudeQuotaCredentials: vi.fn() }))
vi.mock('../rate-limits/claude-oauth-usage-request', () => ({ fetchClaudeOAuthUsage: vi.fn() }))
vi.mock('./native-cli-session-launch', () => ({ nativeCliEnvironment: () => ({}) }))
const identity = nativeQuotaIdentity('claude', 'test')!
const window = { usedPercent: 10, windowMinutes: 300, resetsAt: null, resetDescription: null }
beforeEach(() => {
  vi.mocked(readClaudeQuotaCredentials).mockReset().mockResolvedValue({ token: 'test', identity })
  vi.mocked(fetchClaudeOAuthUsage).mockReset().mockResolvedValue({
    provider: 'claude',
    status: 'ok',
    session: window,
    weekly: window,
    updatedAt: Date.now(),
    error: null
  })
})
it('confirms availability only for the same actual identity before and after the probe', async () => {
  expect(await probeClaudeQuotaRecovery(identity)).toBe(true)
  vi.mocked(readClaudeQuotaCredentials)
    .mockResolvedValueOnce({ token: 'test', identity })
    .mockResolvedValueOnce({ token: 'other', identity: nativeQuotaIdentity('claude', 'other')! })
  expect(await probeClaudeQuotaRecovery(identity)).toBe(false)
})
it('retains the hold for exhausted or missing windows even if the reset time passed', async () => {
  const base = await fetchClaudeOAuthUsage('test')
  vi.mocked(fetchClaudeOAuthUsage).mockResolvedValue({
    ...base,
    session: { ...window, usedPercent: 100, resetsAt: 1 }
  })
  expect(await probeClaudeQuotaRecovery(identity)).toBe(false)
  vi.mocked(fetchClaudeOAuthUsage).mockResolvedValue({ ...base, weekly: null })
  expect(await probeClaudeQuotaRecovery(identity)).toBe(false)
})
it('does not treat a probe failure or another provider as recovery', async () => {
  vi.mocked(fetchClaudeOAuthUsage).mockRejectedValue(new Error('offline'))
  expect(await probeClaudeQuotaRecovery(identity)).toBe(false)
  expect(await probeClaudeQuotaRecovery(nativeQuotaIdentity('codex', 'test')!)).toBe(false)
})
