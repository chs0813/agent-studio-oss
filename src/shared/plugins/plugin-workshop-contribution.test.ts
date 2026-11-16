import { describe, expect, it } from 'vitest'
import { parsePluginManifest } from './plugin-manifest'

function manifest(workshops?: unknown): Record<string, unknown> {
  return {
    manifestVersion: 1,
    id: 'easel',
    publisher: 'studio',
    name: 'Easel',
    version: '1.0.0',
    engines: { orca: '>=1.0.0' },
    pluginApi: 1,
    contributes: {
      panels: [{ id: 'media', title: 'Media', entry: 'media.html' }],
      ...(workshops === undefined ? {} : { workshops })
    }
  }
}

const workshop = {
  id: 'media',
  title: 'Media',
  panelId: 'media',
  capabilities: ['image.resize']
}

describe('workshop manifest contract', () => {
  it('keeps old plugins valid and accepts a workshop owned by its panel', () => {
    expect(parsePluginManifest(manifest()).ok).toBe(true)
    expect(parsePluginManifest(manifest([workshop])).ok).toBe(true)
  })

  it('rejects a panel belonging to another plugin or missing from this plugin', () => {
    expect(parsePluginManifest(manifest([{ ...workshop, panelId: 'other' }]))).toMatchObject({
      ok: false,
      error: expect.stringContaining('unknown contributed panel')
    })
  })

  it('rejects ambiguous workshop and capability identities', () => {
    expect(parsePluginManifest(manifest([workshop, workshop]))).toMatchObject({
      ok: false,
      error: expect.stringContaining('duplicate workshop id')
    })
    expect(
      parsePluginManifest(
        manifest([{ ...workshop, capabilities: ['image.resize', 'image.resize'] }])
      ).ok
    ).toBe(false)
  })
})
