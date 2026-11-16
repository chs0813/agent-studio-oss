import { afterEach, expect, it, vi } from 'vitest'
import type { StudioRuntimeParameters } from '../../shared/studio-runtime-parameters'
import { StudioQuotaRecoveryMonitor } from './studio-quota-recovery-monitor'
import { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'

afterEach(() => vi.useRealTimers())

function fixture() {
  let time = '2026-10-30T10:01:00Z'
  let parameters: StudioRuntimeParameters = {}
  const identity = { provider: 'claude', credentialRef: 'a'.repeat(64) }
  const binding = { agent: 'claude', sessionId: 'session' }
  const resume = vi.fn(async () => true)
  const resumeSecond = vi.fn(async () => true)
  const recover = vi.fn(async () => true)
  const notify = vi.fn()
  const ticks = new AutomationInspectionTicks()
  const monitor = new StudioQuotaRecoveryMonitor({
    subscribeTick: ticks.subscribeTick.bind(ticks),
    settings: () => parameters,
    listCandidates: () => [
      { binding, identity, resetAt: '2026-10-30T10:00:00Z', resume },
      { binding, identity, resetAt: '2026-10-30T10:00:00Z', resume: resumeSecond }
    ],
    preview: async () => ({ items: [{ id: 'private', sessionId: 's', text: 'pending' }] }),
    recover,
    held: () => false,
    onRecovered: notify,
    now: () => new Date(time)
  })
  return {
    monitor,
    ticks,
    resume,
    resumeSecond,
    recover,
    notify,
    setTime: (value: string) => {
      time = value
    },
    setParameters: (value: StudioRuntimeParameters) => {
      parameters = value
    }
  }
}

it('automatically resumes account peers in order with one probe', async () => {
  const f = fixture()
  await f.monitor.tick()
  expect(f.recover).toHaveBeenCalledOnce()
  expect(f.resume.mock.invocationCallOrder[0]).toBeLessThan(
    f.resumeSecond.mock.invocationCallOrder[0]!
  )
  expect(f.notify).toHaveBeenCalledWith('claude', 3)
})

it('waits for the estimated reset but still requires a successful probe afterward', async () => {
  const f = fixture()
  f.setParameters({})
  f.setTime('2026-10-30T09:59:00Z')
  await f.monitor.tick()
  expect(f.recover).not.toHaveBeenCalled()
  f.setTime('2026-10-30T10:00:01Z')
  f.recover.mockResolvedValueOnce(false)
  await f.monitor.tick()
  expect(f.recover).toHaveBeenCalledOnce()
  expect(f.resume).not.toHaveBeenCalled()
})

it('never resumes on failed probes or after shutdown', async () => {
  const f = fixture()
  f.setParameters({})
  f.recover.mockResolvedValueOnce(false)
  await f.monitor.tick()
  expect(f.resume).not.toHaveBeenCalled()
  f.recover.mockImplementationOnce(async () => {
    void f.monitor.close()
    return true
  })
  await f.monitor.tick()
  expect(f.resume).not.toHaveBeenCalled()
  expect(f.notify).not.toHaveBeenCalled()
})

it('uses the configured probe interval and stops scheduling when closed', async () => {
  vi.useFakeTimers()
  const f = fixture()
  f.setParameters({ quotaProbeSeconds: 15 })
  f.recover.mockResolvedValue(false)
  f.monitor.start()
  const pulse = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms)
    f.ticks.pulse()
    await vi.advanceTimersByTimeAsync(0)
  }
  await pulse(0)
  expect(f.recover).toHaveBeenCalledTimes(1)
  await pulse(15_000)
  expect(f.recover).toHaveBeenCalledTimes(2)
  f.setParameters({ quotaProbeSeconds: 30 })
  await pulse(15_000)
  expect(f.recover).toHaveBeenCalledTimes(3)
  await pulse(29_999)
  expect(f.recover).toHaveBeenCalledTimes(3)
  await pulse(1)
  expect(f.recover).toHaveBeenCalledTimes(4)
  await f.monitor.close()
  await pulse(60_000)
  expect(f.recover).toHaveBeenCalledTimes(4)
})

it('coalesces concurrent ticks and refuses late probe completion after shutdown', async () => {
  const f = fixture()
  f.setParameters({})
  let resolveProbe: (value: boolean) => void = () => {}
  f.recover.mockImplementation(
    () =>
      new Promise<boolean>((resolve) => {
        resolveProbe = resolve
      })
  )
  const first = f.monitor.tick()
  expect(f.monitor.tick()).toBe(first)
  await vi.waitFor(() => expect(f.recover).toHaveBeenCalledOnce())
  const closed = f.monitor.close()
  resolveProbe(true)
  await closed
  expect(f.resume).not.toHaveBeenCalled()
  expect(f.notify).not.toHaveBeenCalled()
})

it('backs off an account whose probe keeps failing and recovers once it succeeds', async () => {
  const f = fixture()
  f.setParameters({})
  f.recover.mockRejectedValueOnce(new Error('probe failed'))
  await f.monitor.tick()
  expect(f.recover).toHaveBeenCalledTimes(1)
  // The next ticks inside the wait do not probe again.
  f.setTime('2026-10-30T10:01:30Z')
  await f.monitor.tick()
  expect(f.recover).toHaveBeenCalledTimes(1)
  f.setTime('2026-10-30T11:00:00Z')
  await f.monitor.tick()
  expect(f.recover).toHaveBeenCalledTimes(2)
  expect(f.notify).toHaveBeenCalledWith('claude', 3)
})

it('skips a busy member while its account peers recover, then resumes it on the next tick', async () => {
  const f = fixture()
  f.setParameters({})
  f.resume.mockResolvedValueOnce(false)
  await f.monitor.tick()
  expect(f.resumeSecond).toHaveBeenCalledOnce()
  expect(f.notify).toHaveBeenCalledWith('claude', 2)
  await f.monitor.tick()
  expect(f.resume).toHaveBeenCalledTimes(2)
})

it('keeps all exhausted accounts pending and resumes only the earliest reset account first', async () => {
  const start = Date.parse('2026-11-07T09:00:00Z')
  let now = start
  const pending = new Set([0, 1])
  const resumed: number[] = []
  const identities = [0, 1].map((index) => ({
    provider: 'claude',
    credentialRef: String(index).repeat(64)
  }))
  const recover = vi.fn(async () => true)
  const monitor = new StudioQuotaRecoveryMonitor({
    settings: () => ({}),
    listCandidates: () =>
      [...pending].map((index) => ({
        binding: { agent: 'claude', sessionId: `session-${index}` },
        identity: identities[index]!,
        currentIdentity: async () => identities[index]!,
        resetAt: new Date(start + (index + 1) * 60_000).toISOString(),
        resume: async () => {
          pending.delete(index)
          resumed.push(index)
          return true
        }
      })),
    preview: async () => ({ items: [] }),
    recover,
    held: () => false,
    onRecovered: vi.fn(),
    now: () => new Date(now)
  })
  await monitor.tick()
  expect(recover).not.toHaveBeenCalled()
  expect([...pending]).toEqual([0, 1])
  now += 60_001
  await monitor.tick()
  expect(resumed).toEqual([0])
  expect([...pending]).toEqual([1])
  now += 60_000
  await monitor.tick()
  expect(resumed).toEqual([0, 1])
})
