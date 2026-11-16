import { afterEach, expect, it, vi } from 'vitest'
import { DaemonEndpointLifecycle } from './daemon-endpoint-lifecycle'
import { createNoopDaemonFileLog } from './daemon-file-log'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

it('runs maintenance on the existing ownership-watch cadence and stops it on shutdown', () => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const onMaintenance = vi.fn()
  const endpoint = new DaemonEndpointLifecycle({
    socketPath: '/unused/daemon.sock',
    tokenPath: '/unused/daemon.token',
    pidPath: null,
    launchNonce: null,
    token: 'test-token',
    publishEndpointOwnership: vi.fn(),
    log: createNoopDaemonFileLog(),
    isServing: () => true,
    onOwnershipLost: vi.fn(),
    onMaintenance
  })
  endpoint.startOwnershipWatch()
  expect(vi.getTimerCount()).toBe(1)
  vi.advanceTimersByTime(29_999)
  expect(onMaintenance).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(onMaintenance).toHaveBeenCalledOnce()
  endpoint.requestRetirementForLoss()
  vi.advanceTimersByTime(30_000)
  expect(onMaintenance).toHaveBeenCalledTimes(2)
  endpoint.stopOwnershipWatch()
  vi.advanceTimersByTime(30_000)
  expect(onMaintenance).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})
