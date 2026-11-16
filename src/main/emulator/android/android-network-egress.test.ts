import { afterEach, describe, expect, it } from 'vitest'
import {
  AndroidAvdNetworkEgress,
  setAndroidNetworkEgressSettingsResolver
} from './android-network-egress'
import type { NetworkEgressSettings } from '../../../shared/network-egress'

afterEach(() => setAndroidNetworkEgressSettingsResolver(null))

function configure(settings: NetworkEgressSettings): void {
  setAndroidNetworkEgressSettingsResolver(
    () => settings,
    (bindings) => {
      settings.networkEgressBindings = bindings
    }
  )
}

describe('Android AVD network egress', () => {
  it('allocates only an available HTTP exit and keeps other resource allocations', () => {
    const settings: NetworkEgressSettings = {
      networkEgresses: [
        { id: 'socks', name: 'SOCKS', proxyUrl: 'socks5://localhost:9000' },
        { id: 'busy', name: 'Browser', proxyUrl: 'http://localhost:9001' },
        { id: 'phone', name: 'Phone', proxyUrl: 'http://user:secret@localhost:9002' }
      ],
      networkEgressBindings: [
        {
          kind: 'browser_profile',
          executionHostId: 'local',
          resourceId: 'browser',
          egressId: 'busy'
        }
      ]
    }
    configure(settings)
    const network = new AndroidAvdNetworkEgress()
    const launch = network.prepareLaunch('Phone')
    expect(launch?.env.http_proxy).toBe('http://user:secret@localhost:9002')
    expect(settings.networkEgressBindings).toHaveLength(2)
    expect(settings.networkEgressBindings?.[1]).toMatchObject({
      resourceId: 'Phone',
      egressId: 'phone'
    })
    launch?.confirm('emulator-5556')
    expect(() => network.validateReuse('Phone', 'emulator-5556')).not.toThrow()
    expect(() => network.prepareLaunch('Second')).toThrow('network_egress_exhausted')
    launch?.invalidate()
    expect(() => network.validateReuse('Phone', 'emulator-5556')).toThrow(
      'network_egress_android_restart_required'
    )
    expect(settings.networkEgressBindings).toHaveLength(2)
  })

  it('retains allocation across restart but requires proof before reusing a live emulator', () => {
    const settings: NetworkEgressSettings = {
      networkEgresses: [{ id: 'one', name: 'One', proxyUrl: 'http://localhost:9001' }],
      networkEgressBindings: [
        { kind: 'android_avd', executionHostId: 'local', resourceId: 'Phone', egressId: 'one' }
      ]
    }
    configure(settings)
    const network = new AndroidAvdNetworkEgress()
    expect(() => network.validateReuse('Phone', 'emulator-5554')).toThrow(
      'network_egress_android_restart_required'
    )
    expect(network.prepareLaunch('Phone')?.env.http_proxy).toBe('http://localhost:9001')
    expect(settings.networkEgressBindings).toHaveLength(1)
  })

  it('refuses unavailable or unsupported bound exits without reallocating', () => {
    const settings: NetworkEgressSettings = {
      networkEgresses: [{ id: 'one', name: 'One', proxyUrl: '' }],
      networkEgressBindings: [
        { kind: 'android_avd', executionHostId: 'local', resourceId: 'Phone', egressId: 'one' }
      ]
    }
    configure(settings)
    expect(() => new AndroidAvdNetworkEgress().prepareLaunch('Phone')).toThrow(
      'network_egress_unavailable'
    )
    settings.networkEgresses = [{ id: 'one', name: 'One', proxyUrl: 'socks5://localhost:9000' }]
    expect(() => new AndroidAvdNetworkEgress().prepareLaunch('Phone')).toThrow(
      'network_egress_android_http_required'
    )
    expect(settings.networkEgressBindings).toHaveLength(1)
  })

  it('does not claim an externally started AVD when a directory is configured', () => {
    configure({ networkEgresses: [{ id: 'one', name: 'One', proxyUrl: 'http://localhost:9001' }] })
    expect(() => new AndroidAvdNetworkEgress().validateReuse('External', 'emulator-5554')).toThrow(
      'network_egress_android_restart_required'
    )
  })

  it('invalidates changed proxy settings and ignores a retired launch exit after a new boot', () => {
    const settings = { httpProxyUrl: 'http://localhost:9001' }
    setAndroidNetworkEgressSettingsResolver(() => settings)
    const network = new AndroidAvdNetworkEgress()
    const previous = network.prepareLaunch('Phone')
    previous?.confirm('emulator-5554')
    settings.httpProxyUrl = 'http://localhost:9002'
    expect(() => network.validateReuse('Phone', 'emulator-5554')).toThrow(
      'network_egress_android_restart_required'
    )
    const next = network.prepareLaunch('Phone')
    next?.confirm('emulator-5554')
    previous?.invalidate()
    expect(() => network.validateReuse('Phone', 'emulator-5554')).not.toThrow()
    expect(() => network.validateReuse(null, 'emulator-5554')).toThrow(
      'network_egress_android_restart_required'
    )
    expect(() => network.validateReuse(null, 'physical', false)).not.toThrow()
  })

  it('keeps physical devices and hosts without an egress owner usable', () => {
    const network = new AndroidAvdNetworkEgress()
    expect(network.prepareLaunch('Phone')).toBeUndefined()
    expect(() => network.validateReuse(null, 'physical')).not.toThrow()
  })
})
