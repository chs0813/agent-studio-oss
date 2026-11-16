import { describe, expect, it } from 'vitest'
import {
  NetworkEgressConfigSchema,
  assignNetworkEgress,
  resolveResourceProxySettings,
  type NetworkEgress,
  type NetworkResource
} from './network-egress'

const exits: NetworkEgress[] = [
  { id: 'one', name: 'First exit', proxyUrl: 'http://127.0.0.1:4101' },
  { id: 'two', name: 'Second exit', proxyUrl: 'socks5://127.0.0.1:4102' }
]
const browser: NetworkResource = {
  kind: 'browser_profile',
  executionHostId: 'local',
  resourceId: 'profile'
}
const phone: NetworkResource = {
  kind: 'android_avd',
  executionHostId: 'local',
  resourceId: 'phone'
}

describe('resource network egress allocation', () => {
  it('allocates different exits and refuses exhaustion without changing prior bindings', () => {
    const first = assignNetworkEgress(exits, [], browser, 'auto')
    const second = assignNetworkEgress(exits, first, phone, 'auto')
    expect(first).toEqual([{ ...browser, egressId: 'one' }])
    expect(second).toEqual([...first, { ...phone, egressId: 'two' }])
    expect(() =>
      assignNetworkEgress(exits, second, { ...browser, resourceId: 'third' }, 'auto')
    ).toThrow('network_egress_exhausted')
    expect(second).toEqual([...first, { ...phone, egressId: 'two' }])
  })

  it('retains the recorded exit after reload and catalogue reordering', () => {
    const saved = NetworkEgressConfigSchema.parse({
      networkEgresses: exits.toReversed(),
      networkEgressBindings: assignNetworkEgress(exits, [], browser, 'auto')
    })
    expect(
      assignNetworkEgress(saved.networkEgresses, saved.networkEgressBindings, browser, 'auto')
    ).toEqual([{ ...browser, egressId: 'one' }])
  })

  it('requires explicit sharing and keeps resource identities scoped by host and kind', () => {
    const first = assignNetworkEgress(exits, [], browser, 'one')
    const otherHost = { ...browser, executionHostId: 'ssh:remote' }
    expect(() => assignNetworkEgress(exits, first, otherHost, 'one')).toThrow(
      'network_egress_in_use'
    )
    const shared = exits.map((exit) => ({ ...exit, allowShared: true }))
    expect(assignNetworkEgress(shared, first, otherHost, 'one')).toEqual([
      ...first,
      { ...otherHost, egressId: 'one' }
    ])
    expect(assignNetworkEgress(exits, first, { ...browser, kind: 'android_avd' }, 'auto')).toEqual([
      ...first,
      { ...browser, kind: 'android_avd', egressId: 'two' }
    ])
  })

  it('releases only the retired resource and makes its exit available', () => {
    const occupied = assignNetworkEgress(
      exits,
      assignNetworkEgress(exits, [], browser, 'auto'),
      phone,
      'auto'
    )
    const retained = assignNetworkEgress(exits, occupied, browser, null)
    expect(retained).toEqual([{ ...phone, egressId: 'two' }])
    expect(assignNetworkEgress(exits, retained, browser, 'auto')).toEqual([
      ...retained,
      { ...browser, egressId: 'one' }
    ])
  })

  it('rejects dangling, duplicate and implicitly shared persisted bindings', () => {
    const bound = { ...browser, egressId: 'one' }
    for (const networkEgressBindings of [
      [bound, bound],
      [{ ...browser, egressId: 'missing' }],
      [bound, { ...phone, egressId: 'one' }]
    ]) {
      expect(
        NetworkEgressConfigSchema.safeParse({ networkEgresses: exits, networkEgressBindings })
          .success
      ).toBe(false)
    }
  })
})

describe('resource proxy settings', () => {
  it('preserves the existing app policy for unbound resources', () => {
    expect(
      resolveResourceProxySettings(
        { httpProxyUrl: 'http://127.0.0.1:4000', httpProxyBypassRules: '<local>' },
        browser
      )
    ).toEqual({ httpProxyUrl: 'http://127.0.0.1:4000', httpProxyBypassRules: '<local>' })
  })

  it('uses the recorded resource exit and preserves the existing bypass policy', () => {
    expect(
      resolveResourceProxySettings(
        {
          httpProxyUrl: 'http://127.0.0.1:4000',
          httpProxyBypassRules: '<local>',
          networkEgresses: exits,
          networkEgressBindings: [{ ...browser, egressId: 'two' }]
        },
        browser
      )
    ).toEqual({ httpProxyUrl: 'socks5://127.0.0.1:4102', httpProxyBypassRules: '<local>' })
  })

  it('refuses a missing bound exit instead of silently using the app proxy', () => {
    expect(() =>
      resolveResourceProxySettings(
        {
          httpProxyUrl: 'http://user:private-password@127.0.0.1:4000',
          networkEgressBindings: [{ ...browser, egressId: 'missing' }]
        },
        browser
      )
    ).toThrow(/^network_egress_missing$/)
  })

  it('refuses an unreadable encrypted exit instead of applying an empty proxy', () => {
    expect(() =>
      resolveResourceProxySettings(
        {
          networkEgresses: [{ ...exits[0], proxyUrl: '' }],
          networkEgressBindings: [{ ...browser, egressId: 'one' }]
        },
        browser
      )
    ).toThrow(/^network_egress_unavailable$/)
  })

  it('skips unreadable unallocated exits but preserves an unavailable recorded binding', () => {
    const unavailable = exits.map((exit) => (exit.id === 'one' ? { ...exit, proxyUrl: '' } : exit))
    expect(assignNetworkEgress(unavailable, [], browser, 'auto')).toEqual([
      { ...browser, egressId: 'two' }
    ])
    expect(() =>
      assignNetworkEgress(unavailable, [{ ...browser, egressId: 'one' }], browser, 'auto')
    ).toThrow(/^network_egress_unavailable$/)
  })
})
