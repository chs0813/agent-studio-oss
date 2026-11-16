import { access, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { runProcess } from '../../../shared/child-process/run-process'
import {
  AndroidAvdCommandSchema,
  type AndroidAvdCatalog,
  type AndroidAvdCommand
} from '../../../shared/android-avd-resources'
import type { AndroidCommandRunner } from './android-command-runner'
import type { AndroidSdkPaths } from './android-sdk-discovery'
import { androidAvdManagerEnvironment } from './android-java-home'
import { adbDevicesArgs, parseAdbDevices } from './adb-devices'
import { listAvdsArgs, parseAvdList } from './avd-manager'
import {
  assignAndroidAvdNetworkEgress,
  getAndroidAvdNetworkEgressCatalog,
  releaseAndroidAvdNetworkEgress
} from './android-network-egress'

async function directories(path: string): Promise<string[]> {
  try {
    return (await readdir(path, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return []
    }
    throw error
  }
}

async function installedImages(sdkRoot: string): Promise<string[]> {
  const images: string[] = []
  const root = join(sdkRoot, 'system-images')
  for (const api of await directories(root)) {
    for (const channel of await directories(join(root, api))) {
      for (const abi of await directories(join(root, api, channel))) {
        const path = join(root, api, channel, abi)
        try {
          await Promise.all([access(join(path, 'package.xml')), access(join(path, 'system.img'))])
          images.push(['system-images', api, channel, abi].join(';'))
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
            throw error
          }
        }
      }
    }
  }
  return images.sort()
}

// The SDK remains the device owner; this only joins its inventory to the original settings binding.
export class AndroidAvdResources {
  private readonly pending = new Set<string>()

  constructor(
    private readonly sdk: () => AndroidSdkPaths,
    private readonly runner: AndroidCommandRunner,
    private readonly runAvdManager: typeof runProcess = runProcess,
    private readonly assertLaunchRetired?: (name: string) => void
  ) {}

  isPending(name: string): boolean {
    return this.pending.has(name)
  }

  async manage(input: AndroidAvdCommand): Promise<AndroidAvdCatalog> {
    const command = AndroidAvdCommandSchema.parse(input)
    if (command.action === 'catalog') {
      return this.catalog()
    }
    if (this.pending.has(command.name)) {
      throw new Error('android_avd_operation_pending')
    }
    this.pending.add(command.name)
    try {
      this.assertLaunchRetired?.(command.name)
      await this.requireStopped(command.name)
      if (command.action === 'create') {
        await this.create(command.name, command.systemImage)
      } else if (command.action === 'assign') {
        if (!(await this.names()).includes(command.name)) {
          throw new Error('android_avd_missing')
        }
        assignAndroidAvdNetworkEgress(command.name, command.egressId)
      } else {
        if ((await this.names()).includes(command.name)) {
          const result = await this.runAvdManager({
            program: this.sdk().avdmanager,
            env: androidAvdManagerEnvironment(),
            args: ['delete', 'avd', '-n', command.name],
            timeoutMs: 60_000
          })
          if (result.code !== 0 || result.timedOut) {
            throw new Error('android_avd_retire_failed')
          }
        }
        if ((await this.names()).includes(command.name)) {
          throw new Error('android_avd_retire_failed')
        }
        await this.requireStopped(command.name)
        releaseAndroidAvdNetworkEgress(command.name)
      }
      return await this.catalog()
    } finally {
      this.pending.delete(command.name)
    }
  }

  private async names(): Promise<string[]> {
    const result = await this.runner(this.sdk().emulator, listAvdsArgs)
    if (result.code !== 0) {
      throw new Error('android_avd_inventory_unavailable')
    }
    return parseAvdList(result.stdout)
  }

  private async running(): Promise<{ names: Set<string>; unverifiable: boolean }> {
    const result = await this.runner(this.sdk().adb, adbDevicesArgs)
    const names = new Set<string>()
    let unverifiable = result.code !== 0
    for (const device of parseAdbDevices(result.stdout).filter((entry) => entry.isEmulator)) {
      if (device.state !== 'device') {
        unverifiable = true
        continue
      }
      const out = await this.runner(this.sdk().adb, ['-s', device.serial, 'emu', 'avd', 'name'])
      const name = out.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line && line !== 'OK')
      if (out.code !== 0 || !name) {
        unverifiable = true
      } else {
        names.add(name)
      }
    }
    return { names, unverifiable }
  }

  private async requireStopped(name: string): Promise<void> {
    const running = await this.running()
    if (running.names.has(name)) {
      throw new Error('android_avd_running')
    }
    if (running.unverifiable) {
      throw new Error('android_avd_state_unverifiable')
    }
  }

  private async create(name: string, systemImage: string): Promise<void> {
    if (!(await installedImages(this.sdk().sdkRoot)).includes(systemImage)) {
      throw new Error('android_avd_image_missing')
    }
    if ((await this.names()).includes(name)) {
      throw new Error('android_avd_exists')
    }
    assignAndroidAvdNetworkEgress(name, 'auto')
    try {
      const result = await this.runAvdManager({
        program: this.sdk().avdmanager,
        env: androidAvdManagerEnvironment(),
        args: ['create', 'avd', '-n', name, '-k', systemImage],
        input: 'no\n',
        timeoutMs: 60_000
      })
      if (result.code !== 0 || result.timedOut || !(await this.names()).includes(name)) {
        throw new Error('android_avd_create_failed')
      }
    } catch (error) {
      try {
        await this.requireStopped(name)
        if (!(await this.names()).includes(name)) {
          releaseAndroidAvdNetworkEgress(name)
        }
      } catch {
        // An uncertain SDK state retains its reservation for explicit retirement/retry.
      }
      throw error
    }
  }

  private async catalog(): Promise<AndroidAvdCatalog> {
    const [images, names, running] = await Promise.all([
      installedImages(this.sdk().sdkRoot),
      this.names(),
      this.running()
    ])
    const network = getAndroidAvdNetworkEgressCatalog()
    const allNames = new Set([...names, ...network.bindings.map((binding) => binding.resourceId)])
    return {
      images,
      exits: network.exits,
      instances: [...allNames].map((name) => ({
        name,
        state: running.names.has(name)
          ? 'running'
          : running.unverifiable || this.launchUnconfirmed(name)
            ? 'unverifiable'
            : names.includes(name)
              ? 'stopped'
              : 'missing',
        egressId: network.bindings.find((binding) => binding.resourceId === name)?.egressId ?? null
      }))
    }
  }

  private launchUnconfirmed(name: string): boolean {
    try {
      this.assertLaunchRetired?.(name)
      return false
    } catch {
      return true
    }
  }
}
