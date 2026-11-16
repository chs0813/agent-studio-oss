import { describe, expect, it, vi } from 'vitest'
import type {
  NativeQuotaIdentity,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { StudioQuotaRecoveryMonitor } from './studio-quota-recovery-monitor'
import { nudgeQuotaRecovery } from './quota-recovery-nudge'

const identity: NativeQuotaIdentity = { provider: 'claude', credentialRef: 'a'.repeat(64) }
const binding: NativeSessionBinding = { agent: 'claude', sessionId: 's1' }

function setup(resetInMinutes: number | null) {
  let clock = Date.parse('2026-11-05T12:00:00Z')
  const recover = vi.fn(async () => true)
  const monitor = new StudioQuotaRecoveryMonitor({
    settings: () => ({}),
    listCandidates: () => [
      {
        binding,
        identity,
        currentIdentity: async () => identity,
        ...(resetInMinutes === null
          ? {}
          : { resetAt: new Date(clock + resetInMinutes * 60_000).toISOString() })
      }
    ],
    preview: async () => ({ items: [] }),
    recover,
    held: () => false,
    onRecovered: () => {},
    now: () => new Date(clock)
  })
  return { monitor, recover, advance: (ms: number) => (clock += ms) }
}

describe('quota recovery looks before the reset time', () => {
  it('waits for the reset time on an ordinary tick', async () => {
    const f = setup(120)
    await f.monitor.tick()
    expect(f.recover).not.toHaveBeenCalled()
  })

  it('looks at once when a message is sent while the account waits for its reset', async () => {
    const f = setup(120)
    await f.monitor.nudge()
    expect(f.recover).toHaveBeenCalledTimes(1)
  })

  it('looks again at most every 20 seconds when messages keep arriving', async () => {
    const f = setup(120)
    await f.monitor.nudge()
    await f.monitor.nudge()
    expect(f.recover).toHaveBeenCalledTimes(1)
    f.advance(21_000)
    await f.monitor.nudge()
    expect(f.recover).toHaveBeenCalledTimes(2)
  })

  it('is reached from the send path while the monitor runs, and not after it closes', async () => {
    const f = setup(120)
    f.monitor.start()
    nudgeQuotaRecovery()
    await vi.waitFor(() => expect(f.recover).toHaveBeenCalledTimes(1))
    await f.monitor.close()
    f.advance(60_000)
    nudgeQuotaRecovery()
    await Promise.resolve()
    expect(f.recover).toHaveBeenCalledTimes(1)
  })
})
