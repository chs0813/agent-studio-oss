import { expect, it, vi } from 'vitest'
import { StudioQuotaRecoveryMonitor } from './studio-quota-recovery-monitor'

it.each(['automatic', 'manual', 'off'] as const)(
  'automatically recovers with rotation %s and no separate recovery toggle',
  async (rotationMode) => {
    const resume = vi.fn(async () => true)
    const monitor = new StudioQuotaRecoveryMonitor({
      settings: () => ({ subscriptionRotation: { rotationMode } }),
      listCandidates: () => [
        {
          binding: { agent: 'claude', sessionId: 'held' },
          identity: { provider: 'claude', credentialRef: 'a'.repeat(64) },
          resume
        }
      ],
      preview: async () => ({ items: [] }),
      recover: async () => true,
      held: () => false,
      onRecovered: vi.fn()
    })
    await monitor.tick()
    expect(resume).toHaveBeenCalledOnce()
    await monitor.close()
  }
)
