import { session, type Session } from 'electron'
import type { BrowserSessionProfile } from '../../shared/browser-workspace-types'
import { applyProxySettingsToSession } from '../network/proxy-settings'
import type { NetworkProxySettings } from '../../shared/network-proxy'
import {
  assignNetworkEgress,
  findNetworkEgressBinding,
  resolveResourceProxySettings,
  type NetworkEgressBinding,
  type NetworkEgressSettings
} from '../../shared/network-egress'
import {
  beginNetworkEgressTransition,
  completeNetworkEgressTransition
} from '../../shared/network-egress-transitions'

type BrowserNetworkSettings = NetworkProxySettings & NetworkEgressSettings

// Why: browser modules hold no store handle, so main injects a reader the way rate-limits does.
let resolveNetworkProxySettings: (() => BrowserNetworkSettings) | null = null
let persistNetworkEgressBindings: ((bindings: NetworkEgressBinding[]) => void) | null = null
let proxyPolicyGeneration = 0
// Why: removed partitions must stop stale readiness loops before their queued system release.
const browserSessionProxyApplicationGenerations = new WeakMap<Session, number>()

export function setBrowserNetworkProxySettingsResolver(
  resolver: (() => BrowserNetworkSettings) | null,
  persistBindings?: (bindings: NetworkEgressBinding[]) => void
): void {
  resolveNetworkProxySettings = resolver
  persistNetworkEgressBindings = resolver ? (persistBindings ?? null) : null
  if (!resolver) {
    proxyPolicyGeneration = 0
  }
}

export function allocateBrowserProfileNetworkEgress(profileId: string): void {
  if (resolveNetworkProxySettings?.().networkEgresses?.length) {
    assignBrowserProfileNetworkEgress(profileId, 'auto')
  }
}

export function getLocalBrowserProfileNetworkEgressBindings(): NetworkEgressBinding[] {
  return (resolveNetworkProxySettings?.().networkEgressBindings ?? []).filter(
    (binding) => binding.kind === 'browser_profile' && binding.executionHostId === 'local'
  )
}

export function assignBrowserProfileNetworkEgress(
  profileId: string,
  selection: string | null
): string | null {
  const settings = resolveNetworkProxySettings?.()
  if (!settings) {
    if (selection === null) {
      return null
    }
    throw new Error('network_egress_owner_unavailable')
  }
  const exits = settings.networkEgresses ?? []
  const bindings = settings.networkEgressBindings ?? []
  if (
    selection === null &&
    !bindings.some(
      (binding) =>
        binding.kind === 'browser_profile' &&
        binding.executionHostId === 'local' &&
        binding.resourceId === profileId
    )
  ) {
    return null
  }
  if (!persistNetworkEgressBindings) {
    throw new Error('network_egress_owner_unavailable')
  }
  const next = assignNetworkEgress(
    exits,
    bindings,
    {
      kind: 'browser_profile',
      executionHostId: 'local',
      resourceId: profileId
    },
    selection
  )
  persistNetworkEgressBindings(next)
  return (
    next.find(
      (binding) =>
        binding.kind === 'browser_profile' &&
        binding.executionHostId === 'local' &&
        binding.resourceId === profileId
    )?.egressId ?? null
  )
}

function browserResource(profileId: string) {
  return { kind: 'browser_profile' as const, executionHostId: 'local', resourceId: profileId }
}

export function beginBrowserProfileNetworkEgressAssignment(
  profileId: string,
  selection: string | null
): string | null {
  const settings = resolveNetworkProxySettings?.()
  if (!settings || !persistNetworkEgressBindings) {
    throw new Error('network_egress_owner_unavailable')
  }
  const next = beginNetworkEgressTransition(
    settings.networkEgresses ?? [],
    settings.networkEgressBindings ?? [],
    browserResource(profileId),
    selection
  )
  persistNetworkEgressBindings(next)
  const binding = findNetworkEgressBinding(next, browserResource(profileId))
  return binding && !binding.pendingRelease ? binding.egressId : null
}

function completeBrowserProfileNetworkEgressAssignment(
  profile: BrowserSessionProfile,
  expected: NetworkEgressBinding | undefined
): void {
  const settings = resolveNetworkProxySettings?.()
  if (!settings || !persistNetworkEgressBindings) {
    return
  }
  const resource = browserResource(profile.id)
  const next = completeNetworkEgressTransition(
    settings.networkEgressBindings ?? [],
    resource,
    expected
  )
  if (next) {
    persistNetworkEgressBindings(next)
  }
}

export async function applyProxyToBrowserSession(
  sess: Session,
  profile?: BrowserSessionProfile
): Promise<void> {
  const applicationGeneration = browserSessionProxyApplicationGenerations.get(sess) ?? 0
  let observedGeneration: number
  do {
    observedGeneration = proxyPolicyGeneration
    const resolved = resolveNetworkProxySettings?.()
    if (!resolved) {
      return
    }
    const expected = profile
      ? findNetworkEgressBinding(resolved.networkEgressBindings ?? [], browserResource(profile.id))
      : undefined
    await applyProxySettingsToSession(
      sess,
      profile ? resolveBrowserProfileProxySettings(resolved, profile) : resolved
    )
    if (profile) {
      completeBrowserProfileNetworkEgressAssignment(profile, expected)
    }
  } while (
    applicationGeneration === (browserSessionProxyApplicationGenerations.get(sess) ?? 0) &&
    observedGeneration !== proxyPolicyGeneration
  )
}

export function invalidateBrowserSessionProxyApplication(sess: Session): void {
  const generation = browserSessionProxyApplicationGenerations.get(sess) ?? 0
  browserSessionProxyApplicationGenerations.set(sess, generation + 1)
}

function resolveBrowserProfileProxySettings(
  settings: BrowserNetworkSettings,
  profile: BrowserSessionProfile
): NetworkProxySettings {
  return resolveResourceProxySettings(settings, {
    kind: 'browser_profile',
    executionHostId: 'local',
    resourceId: profile.id
  })
}

/** Re-apply the current proxy policy across every browser partition. */
export async function applyBrowserSessionProxies(
  profiles: BrowserSessionProfile[],
  settings?: BrowserNetworkSettings
): Promise<void> {
  const resolved = settings ?? resolveNetworkProxySettings?.()
  if (!resolved) {
    return
  }
  proxyPolicyGeneration += 1
  const failedPartitions = (
    await Promise.all(
      profiles.map(async (profile) => {
        const expected = findNetworkEgressBinding(
          resolved.networkEgressBindings ?? [],
          browserResource(profile.id)
        )
        try {
          await applyProxySettingsToSession(
            session.fromPartition(profile.partition),
            resolveBrowserProfileProxySettings(resolved, profile)
          )
          completeBrowserProfileNetworkEgressAssignment(profile, expected)
          return null
        } catch {
          console.warn('[proxy] Failed to apply proxy to browser partition', profile.partition)
          return profile.partition
        }
      })
    )
  ).filter((partition): partition is string => partition !== null)
  if (failedPartitions.length > 0) {
    throw new Error(`Failed to apply proxy to browser partitions: ${failedPartitions.join(', ')}`)
  }
}
