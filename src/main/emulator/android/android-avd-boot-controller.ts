import { AndroidAvdResources } from './android-avd-resources'
import { runProcess } from '../../../shared/child-process/run-process'
import { bootAndroidDevice, type AndroidBootOptions } from './android-avd-boot'
import type { AndroidCommandRunner } from './android-command-runner'
import type { AndroidSdkPaths } from './android-sdk-discovery'
import { AndroidAvdNetworkEgress } from './android-network-egress'

export class AndroidAvdBootController {
  readonly avdResources: AndroidAvdResources
  private readonly networkEgress = new AndroidAvdNetworkEgress()
  private readonly pending = new Map<string, Promise<string>>()

  constructor(
    private readonly runner: AndroidCommandRunner,
    private readonly sdk: () => AndroidSdkPaths,
    private readonly options: AndroidBootOptions
  ) {
    this.avdResources = new AndroidAvdResources(sdk, runner, runProcess, (name) => {
      if (this.pending.has(name) || this.networkEgress.hasUnretiredLaunch(name)) {
        throw new Error('android_avd_state_unverifiable')
      }
    })
  }

  async ensureBooted(deviceOrName: string): Promise<string> {
    this.requireResourceAvailable(deviceOrName)
    const pending = this.pending.get(deviceOrName)
    if (pending) {
      return pending
    }
    const boot = bootAndroidDevice(this.runner, this.sdk(), deviceOrName, {
      ...this.options,
      beforeLaunch: (name) => {
        this.requireResourceAvailable(name)
        return this.networkEgress.prepareLaunch(name)
      },
      validateReuse: (name, serial, isEmulator) => {
        if (name) {
          this.requireResourceAvailable(name)
        }
        this.networkEgress.validateReuse(name, serial, isEmulator)
      }
    })
    this.pending.set(deviceOrName, boot)
    try {
      return await boot
    } finally {
      this.pending.delete(deviceOrName)
    }
  }

  private requireResourceAvailable(name: string): void {
    if (this.avdResources.isPending(name)) {
      throw new Error('android_avd_operation_pending')
    }
  }
}
