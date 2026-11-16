import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AndroidAvdLaunch, AndroidBootOptions } from './android-avd-boot'
import type { AndroidCommandResult, AndroidCommandRunner } from './android-command-runner'
import { AndroidAvdBootController } from './android-avd-boot-controller'
import { setAndroidNetworkEgressSettingsResolver } from './android-network-egress'

const { boot } = vi.hoisted(() => ({ boot: vi.fn() }))
vi.mock('./android-avd-boot', () => ({ bootAndroidDevice: boot }))
const sdk = {
  sdkRoot: '/sdk',
  adb: '/sdk/adb',
  emulator: '/sdk/emulator',
  avdmanager: '/sdk/avdmanager'
}
const bootOptions: AndroidBootOptions = {
  bootTimeoutMs: 1000,
  pollIntervalMs: 1,
  sleep: async () => {}
}
const empty: AndroidCommandResult = { code: 0, stdout: '', stderr: '' }
beforeEach(() => {
  boot.mockReset().mockResolvedValue('emulator-5554')
  setAndroidNetworkEgressSettingsResolver(
    () => ({}),
    () => {}
  )
})
afterEach(() => setAndroidNetworkEgressSettingsResolver(null))

it('does not retire an instance while its original boot owner is still pending', async () => {
  let release: ((serial: string) => void) | undefined
  boot.mockReturnValueOnce(
    new Promise<string>((resolve) => {
      release = resolve
    })
  )
  const runner = vi.fn<AndroidCommandRunner>().mockResolvedValue(empty)
  const controller = new AndroidAvdBootController(runner, () => sdk, bootOptions)
  const starting = controller.ensureBooted('owned')
  await expect(controller.avdResources.manage({ action: 'retire', name: 'owned' })).rejects.toThrow(
    'android_avd_state_unverifiable'
  )
  expect(runner).not.toHaveBeenCalled()
  release?.('emulator-5554')
  await starting
})

it('blocks both direct and resolved-name launches while an SDK resource operation owns the instance', async () => {
  let release: ((result: AndroidCommandResult) => void) | undefined
  const runner = vi.fn<AndroidCommandRunner>().mockResolvedValue(empty)
  runner.mockReturnValueOnce(
    new Promise<AndroidCommandResult>((resolve) => {
      release = resolve
    })
  )
  const controller = new AndroidAvdBootController(runner, () => sdk, bootOptions)
  const retiring = controller.avdResources.manage({ action: 'retire', name: 'owned' })
  await expect(controller.ensureBooted('owned')).rejects.toThrow('android_avd_operation_pending')
  boot.mockImplementationOnce(async (_runner, _sdk, _name, options: AndroidBootOptions) => {
    options.beforeLaunch?.('owned')
    return 'emulator-5554'
  })
  await expect(controller.ensureBooted('other-alias')).rejects.toThrow(
    'android_avd_operation_pending'
  )
  release?.(empty)
  await retiring
})

it('retains an owned launch until the original child invalidates its proof, even if ADB reports no devices', async () => {
  let launch: AndroidAvdLaunch | undefined
  boot.mockImplementationOnce(async (_runner, _sdk, _name, options: AndroidBootOptions) => {
    launch = options.beforeLaunch?.('owned')
    launch?.confirm('emulator-5554')
    return 'emulator-5554'
  })
  const runner = vi.fn<AndroidCommandRunner>().mockResolvedValue(empty)
  const controller = new AndroidAvdBootController(runner, () => sdk, bootOptions)
  await controller.ensureBooted('owned')
  await expect(controller.avdResources.manage({ action: 'retire', name: 'owned' })).rejects.toThrow(
    'android_avd_state_unverifiable'
  )
  expect(runner).not.toHaveBeenCalled()
  launch?.invalidate()
  await expect(
    controller.avdResources.manage({ action: 'retire', name: 'owned' })
  ).resolves.toMatchObject({ instances: [] })
})
