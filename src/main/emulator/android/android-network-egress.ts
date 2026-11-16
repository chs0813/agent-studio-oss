import {
  buildConfiguredProxyEnv,
  normalizeProxyUrl,
  type NetworkProxySettings
} from '../../../shared/network-proxy'
import {
  assignNetworkEgress,
  networkEgressIds,
  resolveResourceProxySettings,
  type NetworkEgressBinding,
  type NetworkEgressSettings,
  type NetworkResource
} from '../../../shared/network-egress'
import type { AndroidAvdLaunch } from './android-avd-boot'

type AndroidNetworkSettings = NetworkProxySettings & NetworkEgressSettings
let readSettings: (() => AndroidNetworkSettings) | null = null
let persistBindings: ((bindings: NetworkEgressBinding[], retiredAvdName?: string) => void) | null =
  null

export function setAndroidNetworkEgressSettingsResolver(
  reader: (() => AndroidNetworkSettings) | null,
  persist?: (bindings: NetworkEgressBinding[], retiredAvdName?: string) => void
): void {
  readSettings = reader
  persistBindings = reader ? (persist ?? null) : null
}

function resource(avdName: string): NetworkResource {
  return { kind: 'android_avd', executionHostId: 'local', resourceId: avdName }
}

function httpProxy(settings: NetworkProxySettings): string {
  const parsed = normalizeProxyUrl(settings.httpProxyUrl)
  if (!parsed.ok || (parsed.value && new URL(parsed.value).protocol !== 'http:')) {
    throw new Error('network_egress_android_http_required')
  }
  return parsed.value
}

export function getAndroidAvdNetworkEgressCatalog() {
  const settings = readSettings?.()
  const bindings = settings?.networkEgressBindings ?? []
  return {
    bindings: bindings.filter(
      (binding) => binding.kind === 'android_avd' && binding.executionHostId === 'local'
    ),
    exits: (settings?.networkEgresses ?? []).map((exit) => ({
      id: exit.id,
      name: exit.name,
      supported: exit.proxyUrl.startsWith('http://'),
      allowShared: Boolean(exit.allowShared),
      busy: bindings.some((binding) => networkEgressIds(binding).includes(exit.id))
    }))
  }
}

export function assignAndroidAvdNetworkEgress(avdName: string, selection: string | null): void {
  const settings = readSettings?.()
  if (!settings || !persistBindings) {
    throw new Error('network_egress_owner_unavailable')
  }
  if (selection === 'auto' && !settings.networkEgresses?.length) {
    httpProxy(settings)
    return
  }
  const exits = (settings.networkEgresses ?? []).filter((exit) =>
    exit.proxyUrl.startsWith('http://')
  )
  const bindings = assignNetworkEgress(
    exits,
    settings.networkEgressBindings ?? [],
    resource(avdName),
    selection
  )
  httpProxy(
    resolveResourceProxySettings(
      { ...settings, networkEgressBindings: bindings },
      resource(avdName)
    )
  )
  persistBindings(bindings)
}

export function releaseAndroidAvdNetworkEgress(avdName: string): void {
  const settings = readSettings?.()
  if (!settings || !persistBindings) {
    throw new Error('network_egress_owner_unavailable')
  }
  persistBindings(
    assignNetworkEgress(
      settings.networkEgresses ?? [],
      settings.networkEgressBindings ?? [],
      resource(avdName),
      null
    ),
    avdName
  )
}

// Why: a persisted allocation does not prove how an already-running emulator was launched.
export class AndroidAvdNetworkEgress {
  private readonly launches = new Map<string, { serial: string | null; proxyUrl: string }>()

  hasUnretiredLaunch(avdName: string): boolean {
    return this.launches.has(avdName)
  }

  prepareLaunch(avdName: string): AndroidAvdLaunch | undefined {
    const settings = readSettings?.()
    if (!settings) {
      return undefined
    }
    let bindings = settings.networkEgressBindings ?? []
    let proxy = resolveResourceProxySettings(settings, resource(avdName))
    if (settings.networkEgresses?.length) {
      const existing = bindings.some(
        (binding) =>
          binding.kind === 'android_avd' &&
          binding.executionHostId === 'local' &&
          binding.resourceId === avdName
      )
      if (existing) {
        httpProxy(proxy)
      }
      const exits = settings.networkEgresses.filter(
        (exit) => exit.proxyUrl && new URL(exit.proxyUrl).protocol === 'http:'
      )
      bindings = assignNetworkEgress(exits, bindings, resource(avdName), 'auto')
      proxy = resolveResourceProxySettings(
        { ...settings, networkEgressBindings: bindings },
        resource(avdName)
      )
      if (!persistBindings) {
        throw new Error('network_egress_owner_unavailable')
      }
      persistBindings(bindings)
    }
    const proxyUrl = httpProxy(proxy)
    const launch: { serial: string | null; proxyUrl: string } = { serial: null, proxyUrl }
    this.launches.set(avdName, launch)
    return {
      env: { ...process.env, ...buildConfiguredProxyEnv({ httpProxyUrl: proxyUrl }) },
      confirm: (serial) => {
        launch.serial = serial
      },
      invalidate: () => {
        if (this.launches.get(avdName) === launch) {
          this.launches.delete(avdName)
        }
      }
    }
  }

  validateReuse(avdName: string | null, serial: string, isEmulator = true): void {
    const settings = readSettings?.()
    if (!settings || !isEmulator) {
      return
    }
    if (!avdName) {
      if (settings.networkEgresses?.length || httpProxy(settings)) {
        throw new Error('network_egress_android_restart_required')
      }
      return
    }
    const bound = settings.networkEgressBindings?.some(
      (binding) =>
        binding.kind === 'android_avd' &&
        binding.executionHostId === 'local' &&
        binding.resourceId === avdName
    )
    if (settings.networkEgresses?.length && !bound) {
      throw new Error('network_egress_android_restart_required')
    }
    const proxyUrl = httpProxy(resolveResourceProxySettings(settings, resource(avdName)))
    const launch = this.launches.get(avdName)
    if (!launch && !proxyUrl && !settings.networkEgresses?.length) {
      return
    }
    if (launch?.serial !== serial || launch.proxyUrl !== proxyUrl) {
      throw new Error('network_egress_android_restart_required')
    }
  }
}
