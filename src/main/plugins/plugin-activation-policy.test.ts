import { describe, expect, it } from 'vitest'
import { resolvePluginActivationState } from './plugin-activation-policy'

function plugin(pluginKey: string, studioCore?: boolean) {
  return { pluginKey, consentFingerprint: 'sha256-current', ...(studioCore ? { studioCore } : {}) }
}

const noConsent = { pluginConsents: {}, disabledPlugins: [] }

describe('resolvePluginActivationState', () => {
  it('approves Studio core plugins without the switch or consent', () => {
    expect(resolvePluginActivationState(false, plugin('agent-studio.easel', true), noConsent)).toBe(
      'approved'
    )
  })

  it('still lets the user disable a Studio core plugin', () => {
    const lists = { pluginConsents: {}, disabledPlugins: ['agent-studio.easel'] }
    expect(resolvePluginActivationState(true, plugin('agent-studio.easel', true), lists)).toBe(
      'disabled'
    )
  })

  it('keeps both gates for every other plugin, including a non-bundled Studio key', () => {
    const consented = { pluginConsents: { 'acme.tool': 'sha256-current' }, disabledPlugins: [] }
    expect(resolvePluginActivationState(false, plugin('acme.tool'), consented)).toBe('disabled')
    expect(resolvePluginActivationState(true, plugin('acme.tool'), consented)).toBe('approved')
    expect(resolvePluginActivationState(true, plugin('agent-studio.easel'), noConsent)).toBe(
      'pending'
    )
  })
})
