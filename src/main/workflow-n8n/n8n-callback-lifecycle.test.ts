import { afterEach, expect, it, vi } from 'vitest'
import { cleanups, connectionId, fixture, identity } from './n8n-native-host.fixture'
import { n8nNativeBridgeCredentialId } from './n8n-native-bridge-credential'

afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()?.()
  }
})

function callbackFixture() {
  const f = fixture()
  let enabled = true
  Object.assign(f.store, {
    getSettings: () => ({ n8nNativeHost: { connectionId, enabled, port: 0 } })
  })
  let running = false
  const original = f.host.status()
  vi.spyOn(f.host, 'status').mockImplementation(() => ({
    ...original,
    running,
    connectionId: running ? connectionId : null
  }))
  let release: (() => void) | undefined
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const apply = vi.spyOn(f.host, 'apply').mockImplementation(async (settings) => {
    await pending
    running = settings.enabled
    return settings
  })
  return {
    ...f,
    apply,
    release: () => release?.(),
    disable: () => {
      enabled = false
    }
  }
}

it('keeps configured callback identity readable while the idle host stays stopped', () => {
  const f = callbackFixture()
  expect(f.host.credentialIdentity()).toBe(n8nNativeBridgeCredentialId(connectionId))
  expect(f.host.status().running).toBe(false)
  expect(f.apply).not.toHaveBeenCalled()
})

it('reads original task history without binding a callback listener', async () => {
  const f = callbackFixture()
  expect(await f.host.readTask(identity)).toBeNull()
  expect(f.apply).not.toHaveBeenCalled()
  expect(f.host.status().running).toBe(false)
})

it('prepares the same callback owner once for concurrent real demand', async () => {
  const f = callbackFixture()
  const first = f.host.ensureCallbackReady()
  const second = f.host.ensureCallbackReady()
  expect(f.apply).toHaveBeenCalledTimes(1)
  f.release()
  await Promise.all([first, second])
  await f.host.ensureCallbackReady()
  expect(f.apply).toHaveBeenCalledTimes(1)
})

it('respects a disabled callback configuration without starting a listener', async () => {
  const f = callbackFixture()
  f.disable()
  await expect(f.host.ensureCallbackReady()).rejects.toThrow('n8n_native_host_disabled')
  expect(f.apply).not.toHaveBeenCalled()
})

it('durably retains an assigned callback port before accepting external work', async () => {
  const f = callbackFixture()
  const updateSettings = vi.fn()
  const flushOrThrow = vi.fn()
  Object.assign(f.store, { updateSettings, flushOrThrow })
  f.apply.mockResolvedValue({ connectionId, enabled: true, port: 43123 })
  await f.host.ensureCallbackReady()
  expect(updateSettings).toHaveBeenCalledWith({
    n8nNativeHost: { connectionId, enabled: true, port: 43123 }
  })
  expect(flushOrThrow).toHaveBeenCalledOnce()
})
