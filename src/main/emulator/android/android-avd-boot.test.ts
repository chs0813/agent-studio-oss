import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ChildProcess from 'node:child_process'
import { bootAndroidDevice } from './android-avd-boot'
import type { AndroidCommandRunner } from './android-command-runner'
import type { AndroidSdkPaths } from './android-sdk-discovery'

const launch = vi.hoisted(() => vi.fn(() => ({ on: vi.fn(), unref: vi.fn() })))
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof ChildProcess>()),
  spawn: launch
}))

const sdk: AndroidSdkPaths = {
  sdkRoot: '/sdk',
  adb: '/sdk/adb',
  emulator: '/sdk/emulator',
  avdmanager: '/sdk/avdmanager'
}
const options = { bootTimeoutMs: 2, pollIntervalMs: 1, sleep: async () => {} }

function bootRunner(includeTarget: boolean): AndroidCommandRunner {
  return vi.fn(async (_binary, args) => {
    const command = args.join(' ')
    let stdout = ''
    if (command === 'devices -l') {
      stdout = 'List of devices attached'
      if (launch.mock.calls.length > 0) {
        stdout += '\nemulator-5554\tdevice'
        if (includeTarget) {
          stdout += '\nemulator-5556\tdevice'
        }
      }
    } else if (command === '-list-avds') {
      stdout = 'Target\nOther'
    } else if (command.endsWith('emu avd name')) {
      stdout = args[1] === 'emulator-5556' ? 'Target\nOK' : 'Other\nOK'
    } else if (command.endsWith('shell getprop sys.boot_completed')) {
      stdout = '1'
    }
    return { stdout, stderr: '', code: 0 }
  })
}

describe('Android AVD boot identity', () => {
  beforeEach(() => launch.mockClear())

  it('waits for the requested AVD when another emulator finishes first', async () => {
    const runner = bootRunner(true)
    await expect(bootAndroidDevice(runner, sdk, 'Target', options)).resolves.toBe('emulator-5556')
    expect(runner).not.toHaveBeenCalledWith(sdk.adb, [
      '-s',
      'emulator-5554',
      'shell',
      'getprop',
      'sys.boot_completed'
    ])
  })

  it('times out instead of accepting a different newly booted AVD', async () => {
    await expect(
      bootAndroidDevice(bootRunner(false), sdk, 'Target', options)
    ).rejects.toMatchObject({
      code: 'emulator_helper_failed'
    })
  })

  it('passes launch environment privately and confirms only the matching boot', async () => {
    const confirmLaunch = vi.fn()
    const invalidate = vi.fn()
    await bootAndroidDevice(bootRunner(true), sdk, 'Target', {
      ...options,
      beforeLaunch: () => ({
        env: { http_proxy: 'http://user:secret@localhost:9001' },
        confirm: confirmLaunch,
        invalidate
      })
    })
    expect(launch).toHaveBeenCalledWith(
      sdk.emulator,
      ['-avd', 'Target', '-no-window'],
      expect.objectContaining({
        env: { http_proxy: 'http://user:secret@localhost:9001' },
        windowsHide: true,
        shell: false
      })
    )
    expect(confirmLaunch).toHaveBeenCalledExactlyOnceWith('emulator-5556')
    const exitListener = launch.mock.results[0]?.value.on.mock.calls.find(
      ([event]) => event === 'exit'
    )?.[1]
    expect(exitListener).toBeTypeOf('function')
    if (typeof exitListener === 'function') {
      exitListener(0)
    }
    expect(invalidate).toHaveBeenCalledOnce()
  })

  it('refuses reuse before returning an existing AVD serial', async () => {
    launch()
    const validateReuse = vi.fn(() => {
      throw new Error('restart_required')
    })
    await expect(
      bootAndroidDevice(bootRunner(true), sdk, 'emulator-5556', {
        ...options,
        validateReuse
      })
    ).rejects.toThrow('restart_required')
    expect(validateReuse).toHaveBeenCalledExactlyOnceWith('Target', 'emulator-5556', true)
    expect(launch).toHaveBeenCalledTimes(1)
  })
})
