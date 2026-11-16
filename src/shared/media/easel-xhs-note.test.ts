import { describe, expect, it } from 'vitest'
import { easelContentWriteSchema } from './easel-content-requests'
import { easelProductionRecordSchema } from './easel-production-records'
import { easelProductionTimeoutMs } from './easel-production-timeouts'

const request = {
  operation: 'xhs.run',
  mode: 'bundle',
  metaPath: 'inputs/meta.json',
  draftPath: 'inputs/draft.md',
  inputPath: 'inputs/cards.html',
  topic: '工作方法',
  style: 'swiss',
  scale: 1
}
describe('original common image note public contract', () => {
  it('accepts prepared photos alone or ordered HTML/photo slots and requires HTML inputs only for HTML slots', () => {
    const { inputPath: _html, style: _style, ...photo } = request
    expect(
      easelContentWriteSchema.safeParse({ ...photo, cardImagePaths: ['a.jpg', 'b.png', 'c.webp'] })
        .success
    ).toBe(true)
    expect(
      easelContentWriteSchema.safeParse({ ...request, cardImagePaths: ['a.jpg', null, 'c.webp'] })
        .success
    ).toBe(true)
    expect(
      easelContentWriteSchema.safeParse({ ...photo, cardImagePaths: ['a.jpg', null, 'c.webp'] })
        .success
    ).toBe(false)
    expect(easelContentWriteSchema.safeParse(photo).success).toBe(false)
    expect(
      easelContentWriteSchema.safeParse({
        ...photo,
        cardImagePaths: ['a.jpg', '../b.png', 'c.webp']
      }).success
    ).toBe(false)
  })
  it('accepts the complete bundle contract and grants a bounded card-render budget', () => {
    expect(easelContentWriteSchema.parse(request)).toEqual(request)
    expect(easelProductionTimeoutMs(request)).toBe(1_200_000)
    expect(
      easelContentWriteSchema.safeParse({
        operation: 'xhs.run',
        mode: 'check',
        metaPath: 'inputs/meta.json',
        draftPath: 'inputs/draft.md'
      }).success
    ).toBe(true)
  })
  it.each([
    { apiKey: 'denied' },
    { outputDirectory: '/outside' },
    { inputPath: '../outside.html' },
    { style: 'generic-template' },
    { scale: 3 }
  ])('rejects %j', (extra) => {
    expect(easelContentWriteSchema.safeParse({ ...request, ...extra }).success).toBe(false)
  })
  it('preserves rejected validation evidence through production history without fake artifacts', () => {
    const value = {
      kind: 'xhs_note',
      mode: 'bundle',
      status: 'rejected',
      textCheck: {
        exitCode: 1,
        diagnostics: 'caption too short',
        draftStats: {
          cjk_chars: 2100,
          en_words: 0,
          num_groups: 0,
          punct: 0,
          total_chars: 2100,
          no_space_chars: 2100,
          social_count: 2100
        }
      },
      audits: [],
      artifacts: [],
      inputHashes: { 'meta.json': 'a'.repeat(64) },
      sourceHashes: { 'validate_meta.py': 'b'.repeat(64), 'normalize_slug.py': 'c'.repeat(64) }
    }
    expect(
      easelProductionRecordSchema.parse({
        id: 'a'.repeat(32),
        operation: 'xhs.run',
        createdAt: '2026-10-08T00:00:00Z',
        title: 'Note',
        value
      }).value
    ).toEqual(value)
  })
})
