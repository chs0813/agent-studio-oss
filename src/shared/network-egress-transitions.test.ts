import { describe, expect, it } from 'vitest'
import {
  assignNetworkEgress,
  NetworkEgressConfigSchema,
  resolveResourceProxySettings,
  type NetworkResource
} from './network-egress'
import {
  beginNetworkEgressTransition,
  completeNetworkEgressTransition
} from './network-egress-transitions'

const browser: NetworkResource = {
  kind: 'browser_profile',
  executionHostId: 'local',
  resourceId: 'browser'
}
const phone: NetworkResource = {
  kind: 'android_avd',
  executionHostId: 'local',
  resourceId: 'phone'
}
const exits = ['one', 'two', 'three'].map((id) => ({
  id,
  name: id,
  proxyUrl: `http://${id}.example:8080`
}))

describe('resource egress transition ownership', () => {
  it('keeps both routes occupied through serialization and prevents catalog removal', () => {
    const previous = assignNetworkEgress(exits, [], browser, 'one')
    const transition = beginNetworkEgressTransition(exits, previous, browser, 'two')
    const restored = NetworkEgressConfigSchema.parse(
      JSON.parse(JSON.stringify({ networkEgresses: exits, networkEgressBindings: transition }))
    )
    expect(() => assignNetworkEgress(exits, restored.networkEgressBindings, phone, 'one')).toThrow(
      'network_egress_in_use'
    )
    expect(() => assignNetworkEgress(exits, restored.networkEgressBindings, phone, 'two')).toThrow(
      'network_egress_in_use'
    )
    expect(
      NetworkEgressConfigSchema.safeParse({
        networkEgresses: exits.filter((exit) => exit.id !== 'one'),
        networkEgressBindings: transition
      }).success
    ).toBe(false)
    const completed = completeNetworkEgressTransition(
      restored.networkEgressBindings,
      browser,
      transition[0]
    )
    expect(completed).toEqual([{ ...browser, egressId: 'two' }])
    expect(assignNetworkEgress(exits, completed ?? [], phone, 'auto').at(-1)?.egressId).toBe('one')
  })

  it('retains reservations while releasing to application routing and only drops them after confirmation', () => {
    const previous = beginNetworkEgressTransition(
      exits,
      [{ ...browser, egressId: 'one' }],
      browser,
      'two'
    )
    const releasing = beginNetworkEgressTransition(exits, previous, browser, null)
    expect(
      resolveResourceProxySettings(
        {
          httpProxyUrl: 'http://application.example:8080',
          networkEgresses: exits,
          networkEgressBindings: releasing
        },
        browser
      ).httpProxyUrl
    ).toBe('http://application.example:8080')
    expect(assignNetworkEgress(exits, releasing, phone, 'auto').at(-1)?.egressId).toBe('three')
    expect(completeNetworkEgressTransition(releasing, browser, releasing[0])).toEqual([])
  })

  it('does not let a stale application acknowledgement release a newer transition or another resource', () => {
    const first = beginNetworkEgressTransition(
      exits,
      [{ ...browser, egressId: 'one' }],
      browser,
      'two'
    )
    const second = beginNetworkEgressTransition(exits, first, browser, 'three')
    expect(completeNetworkEgressTransition(second, browser, first[0])).toBeNull()
    expect(completeNetworkEgressTransition(second, phone, second[0])).toBeNull()
    expect(completeNetworkEgressTransition(second, browser, second[0])).toEqual([
      { ...browser, egressId: 'three' }
    ])
  })
})
