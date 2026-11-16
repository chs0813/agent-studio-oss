import { spawnProcess } from '../../../shared/child-process/run-process'
import { EmulatorError } from '../emulator-errors'
import type { AndroidCommandRunner } from './android-command-runner'
import type { AndroidSdkPaths } from './android-sdk-discovery'
import { bootCompletedArgs, isBootCompleted } from './adb-devices'
import { bootAvdArgs, listAvdsArgs, parseAvdList } from './avd-manager'
import {
  findRunningAvdSerial,
  listRunningAdbDevices,
  resolveRunningAvdNames
} from './android-device-inventory'
import { emulatorProbeError } from '../emulator-probe'

export type AndroidAvdLaunch = {
  env: NodeJS.ProcessEnv
  confirm: (serial: string) => void
  invalidate: () => void
}

export type AndroidBootOptions = {
  bootTimeoutMs: number
  pollIntervalMs: number
  sleep: (ms: number) => Promise<void>
  beforeLaunch?: (avdName: string) => AndroidAvdLaunch | undefined
  validateReuse?: (avdName: string | null, serial: string, isEmulator: boolean) => void
}

// Returns the running adb serial for a device/AVD, booting the AVD (detached)
// and polling sys.boot_completed when it is not already running.
export async function bootAndroidDevice(
  runner: AndroidCommandRunner,
  sdk: AndroidSdkPaths,
  deviceOrName: string,
  options: AndroidBootOptions
): Promise<string> {
  const running = await listRunningAdbDevices(runner, sdk)
  const runningDevice = running.find((device) => device.serial === deviceOrName)
  if (runningDevice) {
    if (options.validateReuse) {
      const names = await resolveRunningAvdNames(
        runner,
        sdk,
        running.filter((device) => device.serial === deviceOrName)
      )
      options.validateReuse(names.get(deviceOrName) ?? null, deviceOrName, runningDevice.isEmulator)
    }
    return deviceOrName
  }
  const existing = await findRunningAvdSerial(runner, sdk, deviceOrName, running)
  if (existing) {
    options.validateReuse?.(deviceOrName, existing, true)
    return existing
  }
  // Validate the target is a real AVD before spawning, so a stale/offline serial
  // doesn't launch an invalid `-avd` and burn the full boot timeout.
  const avds = parseAvdList((await runner(sdk.emulator, listAvdsArgs)).stdout)
  if (!avds.includes(deviceOrName)) {
    throw new EmulatorError(
      'emulator_device_not_found',
      `"${deviceOrName}" is not a running device or a known AVD.`
    )
  }
  const known = new Set(running.map((device) => device.serial))
  const launch = options.beforeLaunch?.(deviceOrName)
  launchAvd(sdk.emulator, deviceOrName, launch)
  const serial = await waitForNewBootedSerial(runner, sdk, deviceOrName, known, options)
  launch?.confirm(serial)
  return serial
}

// Launches the emulator with spawn (NOT the command runner: execFile would kill
// the long-running, verbose emulator at its timeout / stdout maxBuffer). It is
// NOT detached: DETACHED_PROCESS gives the console-subsystem emulator no console,
// so it (and its qemu/netsim children) pop their own visible one. windowsHide
// gives it a hidden console instead; unref lets the app exit without waiting, and
// managed emulators are shut down on quit anyway. -no-window keeps it headless.
function launchAvd(emulatorPath: string, avdName: string, launch?: AndroidAvdLaunch): void {
  const child = spawnProcess({
    program: emulatorPath,
    args: [...bootAvdArgs(avdName), '-no-window'],
    env: launch?.env,
    stdio: 'ignore'
  })
  // An unhandled 'error' (ENOENT/EACCES) on a ChildProcess crashes the main
  // process; swallow + log it so the boot wait surfaces a timeout instead.
  child.on('error', (error) => {
    launch?.invalidate()
    emulatorProbeError('emulator.launch.fail', error, { avdName })
  })
  child.on('exit', () => launch?.invalidate())
  child.unref()
}

async function waitForNewBootedSerial(
  runner: AndroidCommandRunner,
  sdk: AndroidSdkPaths,
  avdName: string,
  known: Set<string>,
  options: AndroidBootOptions
): Promise<string> {
  let waited = 0
  while (waited < options.bootTimeoutMs) {
    const fresh = (await listRunningAdbDevices(runner, sdk)).filter(
      (device) => device.isEmulator && !known.has(device.serial)
    )
    const serial = await findRunningAvdSerial(runner, sdk, avdName, fresh)
    if (serial) {
      const booted = await runner(sdk.adb, bootCompletedArgs(serial))
      if (isBootCompleted(booted.stdout)) {
        return serial
      }
    }
    await options.sleep(options.pollIntervalMs)
    waited += options.pollIntervalMs
  }
  throw new EmulatorError(
    'emulator_helper_failed',
    `AVD "${avdName}" did not finish booting in time.`
  )
}
