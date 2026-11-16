import type { AndroidAvdCommand } from '../../shared/android-avd-resources'
import { AndroidEmulatorBackend } from '../emulator/backends/android-emulator-backend'
import { setConfiguredAndroidSdkPath } from '../emulator/android/android-sdk-host-discovery'
import { EmulatorError } from '../emulator/emulator-errors'
import type { EmulatorBridge } from '../emulator/emulator-bridge'
import type { RuntimeEmulatorCommandHost } from './orca-runtime-emulator'

export function requireRuntimeEmulatorBridge(host: RuntimeEmulatorCommandHost): EmulatorBridge {
  const bridge = host.getEmulatorBridge()
  if (!bridge) {
    throw new EmulatorError('emulator_no_active', 'No emulator session is active')
  }
  setConfiguredAndroidSdkPath(host.getSettings().androidSdkPath ?? null)
  return bridge
}

export function manageAndroidAvdResource(bridge: EmulatorBridge, command: AndroidAvdCommand) {
  const backend = bridge
    .listBackends()
    .find((candidate) => candidate instanceof AndroidEmulatorBackend)
  if (!backend) {
    throw new EmulatorError(
      'emulator_unsupported',
      'Android resources are unavailable on this host'
    )
  }
  return backend.avdResources.manage(command)
}
