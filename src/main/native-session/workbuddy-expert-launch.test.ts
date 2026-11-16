import { describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { resolveWorkBuddyNativeExpert } from './workbuddy-expert-launch'

describe('original WorkBuddy Expert launch', () => {
  const runtime = { providerHome: '/original/workbuddy' }
  const source = {
    expertId: 'original-expert',
    expertMarketplace: 'experts',
    expertRuntimeIdentity: JSON.stringify({
      v: 2,
      kind: 'expert',
      pluginRegisteredName: 'original-plugin',
      agentName: 'original-agent'
    })
  }
  const native = { ...source, expertRuntimeIdentity: `expert-v2:${source.expertRuntimeIdentity}` }

  it('reuses original plugin and main Agent references without copying a prompt', () => {
    expect(resolveWorkBuddyNativeExpert(runtime, native)).toEqual({
      agentName: 'original-agent',
      marketplace: 'experts',
      pluginId: 'original-plugin@experts',
      pluginDir: join(
        runtime.providerHome,
        'plugins',
        'marketplaces',
        'experts',
        'plugins',
        'original-plugin'
      )
    })
  })
  it('leaves ordinary native sessions unchanged', () => {
    expect(resolveWorkBuddyNativeExpert(runtime, { expertId: null })).toBeUndefined()
  })
  it('does not treat an Expert UUID as a CLI Agent name', () => {
    expect(() => resolveWorkBuddyNativeExpert(runtime, { expertId: 'original-expert' })).toThrow(
      'workbuddy_expert_identity_unavailable'
    )
  })
  it.each(['../other', '.', 'nested/plugin', 'nested\\plugin'])(
    'rejects a plugin reference outside its native marketplace: %s',
    (pluginRegisteredName) => {
      expect(() =>
        resolveWorkBuddyNativeExpert(runtime, {
          ...native,
          expertRuntimeIdentity: `expert-v2:${JSON.stringify({ v: 2, kind: 'expert', pluginRegisteredName, agentName: 'original-agent' })}`
        })
      ).toThrow('workbuddy_expert_identity_unavailable')
    }
  )
})
