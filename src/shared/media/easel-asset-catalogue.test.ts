import { describe, expect, it } from 'vitest'
import { easelContentReadSchema, easelContentWriteSchema } from './easel-content-requests'
import { easelContentResultSchema } from './easel-content-results'

describe('existing asset read/write and saved metadata boundaries', () => {
  it('keeps catalogue queries read-only and mutations behind the existing write grant', () => {
    const query = { operation: 'assets.search', query: '三脚架', tags: ['摄影', '小红书'] }
    expect(easelContentReadSchema.parse(query).operation).toBe('assets.search')
    expect(easelContentReadSchema.safeParse({ operation: 'assets.scan' }).success).toBe(false)
    expect(
      easelContentReadSchema.safeParse({ operation: 'assets.tag', id: 'a'.repeat(32) }).success
    ).toBe(false)
    expect(easelContentWriteSchema.parse({ operation: 'assets.scan' }).operation).toBe(
      'assets.scan'
    )
    expect(easelContentWriteSchema.safeParse(query).success).toBe(false)
  })

  it.each([
    { operation: 'assets.search', root: '/outside' },
    { operation: 'assets.search', date: 'yesterday' },
    { operation: 'assets.tag', id: 'a'.repeat(32), add: [''] },
    { operation: 'assets.tag', id: 'a'.repeat(32), add: ['摄影,草稿'] },
    { operation: 'assets.tag', id: 'a'.repeat(32), workspace: '/outside' }
  ])('refuses injected authority or ambiguous filters: %j', (request) => {
    expect(easelContentReadSchema.safeParse(request).success).toBe(false)
    expect(easelContentWriteSchema.safeParse(request).success).toBe(false)
  })

  it('reads both retained uploads and enriched output metadata without a second store', () => {
    const entry = {
      id: 'a'.repeat(32),
      name: 'source.md',
      path: 'outputs/source.md',
      kind: 'text',
      mediaType: 'text/markdown',
      byteLength: 3,
      sha256: `sha256:${'b'.repeat(64)}`,
      archived: false,
      createdAt: '2026-10-11T00:00:00Z',
      origin: 'upload'
    }
    const result = (asset: unknown) =>
      easelContentResultSchema.parse({
        workspace: { path: '/workspace', name: 'workspace' },
        module: 'easel.content',
        sourceHashes: {
          'assets.py': 'c'.repeat(64),
          'persona.py': 'd'.repeat(64),
          'templates.py': 'e'.repeat(64)
        },
        value: { kind: 'asset', entry: asset }
      })
    expect(result(entry).value.kind).toBe('asset')
    expect(
      result({
        ...entry,
        origin: 'output',
        assetType: 'script',
        platform: 'xiaohongshu',
        date: '1999-12-31',
        tags: ['摄影']
      }).value.kind
    ).toBe('asset')
  })
})
